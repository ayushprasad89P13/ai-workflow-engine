// =============================================================================
// HASURA ACTION: triggerWorkflowRun
//
// Entry point for workflow execution. This handler:
// 1. Authenticates the caller (Layer 2: verifies owner/editor in org)
// 2. Validates the workflow exists and is active
// 3. Checks org quota (Layer 2: quota enforcement)
// 4. Creates a new workflow_run record
// 5. Delegates to the shared execution engine
//
// Endpoint: POST /v1/trigger-workflow-run
// Called by: Hasura Action (triggerWorkflowRun)
// =============================================================================

import type { Request, Response } from 'express';
import type {
  HasuraActionPayload,
  TriggerWorkflowRunInput,
  TriggerWorkflowRunOutput,
} from './_utils/types';
import { extractUserId, verifyOrgRole, getErrorStatusCode } from './_utils/auth';
import {
  getWorkflowWithSteps,
  getOrgQuota,
  createWorkflowRun,
} from './_utils/graphql-client';
import { executeWorkflow } from './_utils/execution';

export default async function handler(
  req: Request,
  res: Response
): Promise<void> {
  // --- Method Check ---
  if (req.method !== 'POST') {
    res.status(405).json({ message: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const payload = req.body as HasuraActionPayload<TriggerWorkflowRunInput>;
    const { workflow_id, start_step_order } = payload.input;
    const sessionVars = payload.session_variables;

    // ------------------------------------------------------------------
    // 1. AUTHENTICATION CHECK (Layer 2)
    // ------------------------------------------------------------------
    const userId = extractUserId(sessionVars);

    // ------------------------------------------------------------------
    // 2. FETCH WORKFLOW WITH STEPS
    // ------------------------------------------------------------------
    const workflow = await getWorkflowWithSteps(workflow_id);

    if (!workflow) {
      res.status(404).json({
        message: `Workflow ${workflow_id} not found.`,
      });
      return;
    }

    if (!workflow.is_active) {
      res.status(400).json({
        message: `Workflow '${workflow.name}' is deactivated. Activate it before running.`,
      });
      return;
    }

    if (!workflow.steps || workflow.steps.length === 0) {
      res.status(400).json({
        message: `Workflow '${workflow.name}' has no steps defined.`,
      });
      return;
    }

    // ------------------------------------------------------------------
    // 3. AUTHORIZATION CHECK (Layer 2)
    //    Verify caller is 'owner' or 'editor' in the workflow's org
    // ------------------------------------------------------------------
    await verifyOrgRole(userId, workflow.org_id, ['owner', 'editor']);

    // ------------------------------------------------------------------
    // 4. QUOTA CHECK (Layer 2)
    //    Verify org hasn't exceeded its run quota
    // ------------------------------------------------------------------
    const quota = await getOrgQuota(workflow.org_id);

    if (!quota) {
      res.status(500).json({
        message: `Organization ${workflow.org_id} not found.`,
      });
      return;
    }

    if (quota.quota_used >= quota.quota_limit) {
      res.status(429).json({
        message:
          `Organization '${quota.name}' has reached its workflow run quota ` +
          `(${quota.quota_used}/${quota.quota_limit}). ` +
          `Contact an admin to increase the limit.`,
      });
      return;
    }

    // ------------------------------------------------------------------
    // 5. CREATE WORKFLOW RUN RECORD
    // ------------------------------------------------------------------
    const effectiveStartStep = start_step_order ?? 1;


    const workflowRunId = await createWorkflowRun(
      workflow_id,
      workflow.org_id,
      'running'
    );

    // ------------------------------------------------------------------
    // 6. EXECUTE WORKFLOW (Sequential Loop)
    // ------------------------------------------------------------------
    const result = await executeWorkflow({
      workflowRunId,
      workflowId: workflow_id,
      orgId: workflow.org_id,
      startStepOrder: effectiveStartStep,
      steps: workflow.steps,
      initialInput: {}, // External triggers can pass input via webhook
    });

    // ------------------------------------------------------------------
    // 7. RETURN RESULT
    // ------------------------------------------------------------------
    const response: TriggerWorkflowRunOutput = {
      workflow_run_id: workflowRunId,
      status: result.status,
      message: result.message,
    };

    

    res.status(200).json(response);
  } catch (error) {
    const statusCode = getErrorStatusCode(error);
    const message =
      error instanceof Error ? error.message : 'Internal server error';

    console.error(`[triggerWorkflowRun] Error (${statusCode}):`, message);

    res.status(statusCode).json({ message });
  }
}
