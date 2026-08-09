// =============================================================================
// WEBHOOK TRIGGER — Public Endpoint (No JWT Required)
//
// Accepts incoming webhook calls to automatically trigger workflow runs.
// Authentication is via a secret key in the request header, which is validated
// against the workflow_triggers.config.secret stored in the database.
//
// Security model:
// - No JWT required (public endpoint)
// - Authentication via x-webhook-secret header
// - The secret is matched against JSONB config in workflow_triggers
// - Only triggers workflows that are active and have a webhook trigger
//
// Endpoint: POST /v1/webhook-trigger
// =============================================================================

import type { Request, Response } from 'express';
import {
  getWorkflowByWebhookSecret,
  getWorkflowWithSteps,
  getOrgQuota,
  createWorkflowRun,
} from './_utils/graphql-client';
import { executeWorkflow } from './_utils/execution';

export default async function handler(
  req: Request,
  res: Response
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ message: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    // ------------------------------------------------------------------
    // 1. EXTRACT AND VALIDATE WEBHOOK SECRET
    // ------------------------------------------------------------------
    const webhookSecret =
      req.headers['x-webhook-secret'] as string | undefined;

    if (!webhookSecret) {
      res.status(401).json({
        message:
          'Missing x-webhook-secret header. Include your webhook secret to authenticate.',
      });
      return;
    }

    // ------------------------------------------------------------------
    // 2. FIND MATCHING WORKFLOW TRIGGER
    //    Query workflow_triggers where config JSONB contains the secret
    // ------------------------------------------------------------------
    const triggers = await getWorkflowByWebhookSecret(webhookSecret);

    if (triggers.length === 0) {
      console.warn(
        `[webhook-trigger] No matching trigger found for provided secret`
      );
      res.status(401).json({
        message: 'Invalid webhook secret. No matching workflow trigger found.',
      });
      return;
    }

    // Use the first matching trigger
    const trigger = triggers[0];
    const workflow = trigger.workflow;

    if (!workflow) {
      res.status(404).json({
        message: 'Workflow associated with this trigger was not found.',
      });
      return;
    }

    if (!workflow.is_active) {
      res.status(400).json({
        message: `Workflow '${workflow.name}' is deactivated. Cannot trigger via webhook.`,
      });
      return;
    }

    // ------------------------------------------------------------------
    // 3. FETCH FULL WORKFLOW WITH STEPS
    // ------------------------------------------------------------------
    const fullWorkflow = await getWorkflowWithSteps(workflow.id);

    if (!fullWorkflow || !fullWorkflow.steps || fullWorkflow.steps.length === 0) {
      res.status(400).json({
        message: `Workflow '${workflow.name}' has no steps defined.`,
      });
      return;
    }

    // ------------------------------------------------------------------
    // 4. QUOTA CHECK
    // ------------------------------------------------------------------
    const quota = await getOrgQuota(workflow.org_id);

    if (quota && quota.quota_used >= quota.quota_limit) {
      res.status(429).json({
        message:
          `Organization has reached its workflow run quota ` +
          `(${quota.quota_used}/${quota.quota_limit}).`,
      });
      return;
    }

    // ------------------------------------------------------------------
    // 5. EXTRACT INPUT FROM REQUEST BODY
    //    The webhook caller can pass arbitrary JSON as workflow input
    // ------------------------------------------------------------------
    const webhookInput = req.body || {};


    // ------------------------------------------------------------------
    // 6. CREATE RUN AND EXECUTE
    // ------------------------------------------------------------------
    const workflowRunId = await createWorkflowRun(
      workflow.id,
      workflow.org_id,
      'running'
    );

    const result = await executeWorkflow({
      workflowRunId,
      workflowId: workflow.id,
      orgId: workflow.org_id,
      startStepOrder: 1,
      steps: fullWorkflow.steps,
      initialInput: webhookInput,
    });

    

    // ------------------------------------------------------------------
    // 7. RETURN RESULT
    // ------------------------------------------------------------------
    res.status(200).json({
      workflow_run_id: workflowRunId,
      workflow_id: workflow.id,
      workflow_name: workflow.name,
      status: result.status,
      message: result.message,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Internal server error';

    console.error(`[webhook-trigger] Error:`, message);
    res.status(500).json({ message });
  }
}
