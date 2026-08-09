// =============================================================================
// EXECUTION ENGINE — Core Sequential Workflow Runner
//
// This module contains the heart of the workflow engine: the sequential step
// execution loop, template variable resolution, and individual step executors.
//
// KEY DESIGN DECISIONS:
// - Shared function: imported by both triggerWorkflowRun and approveStep handlers
// - No sleep/polling: approval_gate pauses by terminating execution (return)
// - Context reconstruction: on resume, rebuilds context from completed step_runs
// - Each step type has its own executor with specific error handling
// =============================================================================

import {
  getCompletedStepRuns,
  updateWorkflowRunStatus,
  createStepRun,
  updateStepRun,
  incrementOrgQuota,
  insertNotification,
  executeAdminQuery,
} from './graphql-client';
import { callLlm, type LlmCallConfig } from './llm';
import type {
  ExecutionContext,
  ExecutionParams,
  ExecutionResult,
  WorkflowStep,
} from './types';

// Re-export for convenience
export type { ExecutionParams, ExecutionResult };

// ---------------------------------------------------------------------------
// Main Execution Loop
// ---------------------------------------------------------------------------

/**
 * Execute a workflow sequentially from a given step order.
 *
 * This function is the core state machine. It:
 * 1. Reconstructs context if resuming from a paused state
 * 2. Iterates through steps in order
 * 3. Executes each step based on its type
 * 4. Handles conditional branching (skip logic)
 * 5. Pauses gracefully at approval_gate steps (no sleep/loop)
 * 6. On completion, marks run done and increments quota
 *
 * @param params - Execution parameters including run ID, steps, and start position
 * @returns Execution result with final status and message
 */
export async function executeWorkflow(
  params: ExecutionParams
): Promise<ExecutionResult> {
  const {
    workflowRunId,
    workflowId,
    orgId,
    startStepOrder,
    steps,
    initialInput,
  } = params;

  

  // --- Build Execution Context ---
  const context: ExecutionContext = {
    input: initialInput || {},
    stepOutputs: {},
  };

  // If resuming (start > 1), reconstruct context from completed step_runs
  if (startStepOrder > 1) {
    
    try {
      const completedRuns = await getCompletedStepRuns(workflowRunId);
      for (const run of completedRuns) {
        if (run.step?.step_order != null) {
          context.stepOutputs[run.step.step_order] = run.output;
        }
      }
      
    } catch (err) {
      console.error(`[Engine] Failed to reconstruct context:`, err);
      // Continue anyway — steps may not reference prior outputs
    }
  }

  // --- Update run status to 'running' ---
  await updateWorkflowRunStatus(workflowRunId, 'running');

  // --- Filter to steps that need execution ---
  const stepsToExecute = steps.filter((s) => s.step_order >= startStepOrder);

  if (stepsToExecute.length === 0) {
    // Edge case: no steps to execute (e.g., start_step_order beyond last step)
    await updateWorkflowRunStatus(
      workflowRunId,
      'completed',
      new Date().toISOString()
    );
    await incrementOrgQuota(orgId);
    return {
      status: 'completed',
      message: 'Workflow completed (no remaining steps to execute).',
    };
  }

  // --- Sequential Execution ---
  let skipNextCount = 0;

  for (const step of stepsToExecute) {
    // Handle skip from conditional_branch
    if (skipNextCount > 0) {
      const skipRunId = await createStepRun(
        workflowRunId,
        step.id,
        'skipped',
        { reason: 'Skipped by conditional branch' }
      );
      context.stepOutputs[step.step_order] = { skipped: true };
      skipNextCount--;
      continue;
    }

    // Create step_run record in 'pending' state
    const stepInput = {
      prior_outputs: context.stepOutputs,
      trigger_input: context.input,
    };
    const stepRunId = await createStepRun(
      workflowRunId,
      step.id,
      'pending',
      stepInput
    );

    // Transition to 'running'
    await updateStepRun(stepRunId, 'running');

    

    try {
      let output: unknown;

      switch (step.type) {
        case 'llm_call':
          output = await executeLlmCall(step.config, context);
          break;

        case 'http_request':
          output = await executeHttpRequest(step.config, context);
          break;

        case 'conditional_branch': {
          const branchResult = evaluateConditionalBranch(step.config, context);
          output = branchResult;
          if (branchResult.action === 'skip_next') {
            skipNextCount = branchResult.skip_count || 1;
          }
          break;
        }

        case 'db_write':
          output = await executeDbWrite(step.config, context);
          break;

        case 'notify':
          output = await executeNotify(step.config, context, workflowRunId);
          break;

        case 'approval_gate':
          // ---------------------------------------------------------------
          // APPROVAL GATE — The State Machine Pause Point
          //
          // Per spec: "Set statuses to 'paused', save context to
          // step_runs.output, and return HTTP 200 to gracefully exit."
          //
          // NO sleep loops. NO polling. The function terminates here.
          // Execution resumes when approveStep is called, which invokes
          // executeWorkflow with start_step_order = this step + 1.
          // ---------------------------------------------------------------

          // Save full execution context so it can be reconstructed on resume
          await updateStepRun(
            stepRunId,
            'paused',
            {
              gate_description:
                step.config.description || 'Awaiting approval',
              required_role: step.config.required_role || 'owner',
              context_snapshot: {
                input: context.input,
                stepOutputs: context.stepOutputs,
              },
            },
            null,
            0
          );

          // Pause the overall workflow run
          await updateWorkflowRunStatus(workflowRunId, 'paused');

          // GRACEFUL EXIT — return 200 to the caller
          return {
            status: 'paused',
            message:
              `Workflow paused at approval gate (step ${step.step_order}). ` +
              `${step.config.description || 'Awaiting approval from an owner or editor.'}`,
            pausedAtStep: step.step_order,
          };

        default:
          throw new Error(`Unknown step type: '${step.type}'`);
      }

      // Record successful output
      context.stepOutputs[step.step_order] = output;
      await updateStepRun(stepRunId, 'completed', output, null, 1);

      
    } catch (error) {
      // --- Step Failure ---
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      console.error(
        `[Engine] Step ${step.step_order} (${step.type}) FAILED:`,
        errorMessage
      );

      // Mark step as failed with error details
      await updateStepRun(stepRunId, 'failed', null, errorMessage, 1);

      // Mark the overall run as failed
      await updateWorkflowRunStatus(
        workflowRunId,
        'failed',
        new Date().toISOString()
      );

      return {
        status: 'failed',
        message:
          `Workflow failed at step ${step.step_order} (${step.type}): ${errorMessage}`,
      };
    }
  }

  // --- All Steps Completed ---
  

  await updateWorkflowRunStatus(
    workflowRunId,
    'completed',
    new Date().toISOString()
  );
  await incrementOrgQuota(orgId);

  return {
    status: 'completed',
    message: `Workflow completed successfully. ${stepsToExecute.length} steps executed.`,
  };
}

// ---------------------------------------------------------------------------
// Step Executors
// ---------------------------------------------------------------------------

/**
 * LLM_CALL: Call the Groq API with the configured prompt.
 * Template variables in the prompt are resolved before sending.
 * Retries are handled internally by the llm module.
 */
async function executeLlmCall(
  config: Record<string, any>,
  context: ExecutionContext
): Promise<any> {
  const resolvedPrompt = resolveTemplate(config.prompt || '', context);


  const llmConfig: LlmCallConfig = {
    prompt: resolvedPrompt,
    model: config.model,
    temperature: config.temperature,
    system_prompt: config.system_prompt
      ? resolveTemplate(config.system_prompt, context)
      : undefined,
    max_tokens: config.max_tokens,
  };

  const result = await callLlm(resolvedPrompt, llmConfig);

  return {
    content: result.content,
    model: result.model,
    attempts: result.attempts,
    usage: result.usage,
  };
}

/**
 * HTTP_REQUEST: Perform an outgoing HTTP request using fetch().
 * URL, headers, and body support template variable resolution.
 */
async function executeHttpRequest(
  config: Record<string, any>,
  context: ExecutionContext
): Promise<any> {
  const method = (config.method || 'GET').toUpperCase();
  const url = resolveTemplate(config.url || '', context);

  // Parse headers: may be a JSON string or object
  let headers: Record<string, string> = {};
  if (config.headers) {
    if (typeof config.headers === 'string') {
      try {
        headers = JSON.parse(resolveTemplate(config.headers, context));
      } catch {
        headers = {};
      }
    } else if (typeof config.headers === 'object') {
      headers = config.headers;
    }
  }

  // Resolve body template variables
  let body: string | undefined;
  if (config.body && method !== 'GET') {
    body = resolveTemplate(
      typeof config.body === 'string'
        ? config.body
        : JSON.stringify(config.body),
      context
    );
  }

  

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);

  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const responseText = await response.text();
    let responseData: unknown;

    try {
      responseData = JSON.parse(responseText);
    } catch {
      responseData = responseText;
    }

    

    return {
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries((response.headers as any).entries()),
      data: responseData,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    throw new Error(
      `HTTP request to ${url} failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

/**
 * CONDITIONAL_BRANCH: Evaluate a condition against prior step outputs.
 * Returns the branch taken and determines if subsequent steps should be skipped.
 *
 * Supports two condition formats:
 * 1. Structured: { field, operator, value }
 * 2. Template string: resolves and checks truthiness
 */
function evaluateConditionalBranch(
  config: Record<string, any>,
  context: ExecutionContext
): { condition_result: boolean; branch_taken: string; action: string; skip_count: number } {
  const conditionConfig = config.condition;
  let result: boolean;

  if (typeof conditionConfig === 'object' && conditionConfig !== null && conditionConfig.field) {
    // --- Structured condition ---
    const fieldValue = resolveFieldPath(conditionConfig.field, context);
    const compareValue = conditionConfig.value;

    switch (conditionConfig.operator) {
      case 'contains':
        result = String(fieldValue).toLowerCase().includes(String(compareValue).toLowerCase());
        break;
      case 'equals':
        result = String(fieldValue) === String(compareValue);
        break;
      case 'not_equals':
        result = String(fieldValue) !== String(compareValue);
        break;
      case 'greater_than':
        result = Number(fieldValue) > Number(compareValue);
        break;
      case 'less_than':
        result = Number(fieldValue) < Number(compareValue);
        break;
      case 'not_empty':
        result = fieldValue != null && String(fieldValue).length > 0;
        break;
      default:
        result = !!fieldValue;
    }
  } else if (typeof conditionConfig === 'string') {
    // --- Template string condition ---
    const resolved = resolveTemplate(conditionConfig, context);

    // Check for .includes() pattern: "someValue".includes("substring")
    // Safe evaluation without eval()
    const includesMatch = resolved.match(
      /^(.+?)\.includes\(\s*["'](.+?)["']\s*\)$/
    );
    if (includesMatch) {
      result = includesMatch[1].toLowerCase().includes(includesMatch[2].toLowerCase());
    } else {
      // Truthy/falsy check
      result =
        resolved !== '' &&
        resolved !== 'false' &&
        resolved !== 'null' &&
        resolved !== 'undefined' &&
        resolved !== '0';
    }
  } else {
    result = !!conditionConfig;
  }

  const trueBranch = config.true_branch || 'continue';
  const falseBranch = config.false_branch || 'continue';
  const branchTaken = result ? trueBranch : falseBranch;

  // Determine skip behavior
  let action = 'continue';
  let skipCount = 0;
  if (branchTaken === 'skip_next') {
    action = 'skip_next';
    skipCount = 1;
  } else if (branchTaken.startsWith('skip_')) {
    action = 'skip_next';
    const count = parseInt(branchTaken.replace('skip_', ''), 10);
    skipCount = isNaN(count) ? 1 : count;
  }

  

  return {
    condition_result: result,
    branch_taken: branchTaken,
    action,
    skip_count: skipCount,
  };
}

/**
 * DB_WRITE: Execute a GraphQL mutation via the admin client.
 * If a full `query` is provided in config, executes it directly.
 * Otherwise, logs the intended operation and returns the resolved variables.
 */
async function executeDbWrite(
  config: Record<string, any>,
  context: ExecutionContext
): Promise<any> {
  // Resolve template variables in the mutation variables
  let resolvedVars: Record<string, any> = {};

  if (config.variables) {
    const varsString = resolveTemplate(
      typeof config.variables === 'string'
        ? config.variables
        : JSON.stringify(config.variables),
      context
    );
    try {
      resolvedVars = JSON.parse(varsString);
    } catch {
      resolvedVars = { raw: varsString };
    }
  }

  

  // If a full GraphQL query is provided, execute it
  if (config.query) {
    const resolvedQuery = resolveTemplate(config.query, context);
    try {
      const result = await executeAdminQuery(resolvedQuery, resolvedVars);
      return {
        executed: true,
        mutation: config.mutation || 'custom',
        result,
      };
    } catch (error) {
      throw new Error(
        `db_write mutation failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  // Without a full query, log the operation intent and return resolved variables
  // This is a safe default — the actual mutation would need a properly formed GQL query
  

  return {
    executed: false,
    mutation: config.mutation,
    variables: resolvedVars,
    note: 'Operation logged. Provide a full "query" field in config for actual execution.',
  };
}

/**
 * NOTIFY: Insert a notification row into the notifications table.
 * This triggers the Hasura Event Trigger (notification_dispatch)
 * which invokes the notification-handler serverless function.
 */
async function executeNotify(
  config: Record<string, any>,
  context: ExecutionContext,
  workflowRunId: string
): Promise<any> {
  const payload: Record<string, any> = {
    channel: config.channel || 'log',
    target: config.target
      ? resolveTemplate(config.target, context)
      : 'default',
    message: config.message
      ? resolveTemplate(config.message, context)
      : 'Notification from workflow engine',
    timestamp: new Date().toISOString(),
  };

  

  const notificationId = await insertNotification(workflowRunId, payload);

  return {
    notification_id: notificationId,
    channel: payload.channel,
    target: payload.target,
    dispatched: true,
  };
}

// ---------------------------------------------------------------------------
// Template Resolution Engine
// ---------------------------------------------------------------------------

/**
 * Resolve template variables in a string.
 *
 * Supported patterns:
 *   {{input.fieldName}}         → context.input.fieldName
 *   {{steps.N.output}}          → context.stepOutputs[N] (full output)
 *   {{steps.N.output.field}}    → context.stepOutputs[N].field
 *   {{steps.N.output.nested.x}} → context.stepOutputs[N].nested.x
 *
 * Objects are serialized to JSON strings. Null/undefined resolve to empty string.
 */
export function resolveTemplate(
  template: string,
  context: ExecutionContext
): string {
  return template.replace(/\{\{(.+?)\}\}/g, (match, path: string) => {
    const value = resolveFieldPath(path.trim(), context);

    if (value === null || value === undefined) {
      return '';
    }

    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  });
}

/**
 * Resolve a dot-separated field path against the execution context.
 *
 * @param path - e.g., "input.customer_name" or "steps.1.output.content"
 * @param context - The current execution context
 * @returns The resolved value, or undefined if path doesn't exist
 */
function resolveFieldPath(
  path: string,
  context: ExecutionContext
): unknown {
  const parts = path.split('.');
  let value: unknown;

  if (parts[0] === 'input') {
    // {{input.field}} → context.input.field
    value = context.input;
    parts.shift(); // consume 'input'
  } else if (parts[0] === 'steps') {
    // {{steps.N.output...}} → context.stepOutputs[N]...
    const stepOrder = parseInt(parts[1], 10);
    if (isNaN(stepOrder)) {
      return undefined;
    }
    value = context.stepOutputs[stepOrder];
    parts.shift(); // consume 'steps'
    parts.shift(); // consume step number

    // If next part is 'output', consume it (stepOutputs already contains the output)
    const nextPart: string | undefined = parts[0];
    if (nextPart === 'output') {
      parts.shift();
    }
  } else {
    return undefined;
  }

  // Navigate remaining path segments
  for (const part of parts) {
    if (value === null || value === undefined) {
      return undefined;
    }
    if (typeof value === 'object') {
      value = (value as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }

  return value;
}
