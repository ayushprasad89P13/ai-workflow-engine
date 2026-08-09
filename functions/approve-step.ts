import type { Request, Response } from 'express';
import type {
  HasuraActionPayload,
  ApproveStepInput,
  ApproveStepOutput,
} from './_utils/types';
import {
  extractUserId,
  verifyOrgRole,
  getErrorStatusCode,
  ValidationError,
  NotFoundError,
} from './_utils/auth';
import {
  getStepRunForApproval,
  getWorkflowWithSteps,
  updateStepRunApproval,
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
    const payload = req.body as HasuraActionPayload<ApproveStepInput>;
    const { step_run_id } = payload.input;
    const sessionVars = payload.session_variables;

    const userId = extractUserId(sessionVars);
    const stepRun = await getStepRunForApproval(step_run_id);

    if (!stepRun) {
      throw new NotFoundError(`Step run ${step_run_id} not found.`);
    }

    if (stepRun.status !== 'paused') {
      throw new ValidationError(
        `Step run ${step_run_id} is in '${stepRun.status}' state, not 'paused'. Only paused approval_gate steps can be approved.`
      );
    }

    if (stepRun.step?.type !== 'approval_gate') {
      throw new ValidationError(
        `Step run ${step_run_id} is of type '${stepRun.step?.type}', not 'approval_gate'. Only approval_gate steps can be approved via this action.`
      );
    }

    if (stepRun.workflow_run?.status !== 'paused') {
      throw new ValidationError(
        `The parent workflow run is in '${stepRun.workflow_run?.status}' state, not 'paused'. Cannot approve a step whose run is not paused.`
      );
    }

    const orgId = stepRun.workflow_run.org_id;
    const approverRole = await verifyOrgRole(userId, orgId, ['owner', 'editor']);

    const approvedAt = new Date().toISOString();
    await updateStepRunApproval(step_run_id, userId, approvedAt);

    const workflowId = stepRun.workflow_run.workflow_id;
    const nextStepOrder = (stepRun.step?.step_order ?? 0) + 1;
    const workflow = await getWorkflowWithSteps(workflowId);

    if (!workflow || !workflow.steps || workflow.steps.length === 0) {
      throw new ValidationError(
        `Workflow ${workflowId} not found or has no steps. Cannot resume.`
      );
    }

    let resumed = false;
    let resultMessage = `Step approved by ${approverRole} (${userId}).`;

    const remainingSteps = workflow.steps.filter(
      (s) => s.step_order >= nextStepOrder
    );

    if (remainingSteps.length > 0) {
      const executionResult = await executeWorkflow({
        workflowRunId: stepRun.workflow_run_id,
        workflowId,
        orgId,
        startStepOrder: nextStepOrder,
        steps: workflow.steps,
      });

      resumed = true;
      resultMessage += ` Workflow resumed from step ${nextStepOrder}. ` + executionResult.message;
    } else {
      const { updateWorkflowRunStatus, incrementOrgQuota } = await import('./_utils/graphql-client');
      await updateWorkflowRunStatus(
        stepRun.workflow_run_id,
        'completed',
        new Date().toISOString()
      );
      await incrementOrgQuota(orgId);

      resumed = true;
      resultMessage += ' Workflow completed (no remaining steps).';
    }

    const response: ApproveStepOutput = {
      success: true,
      message: resultMessage,
      resumed,
    };

    res.status(200).json(response);
  } catch (error) {
    const statusCode = getErrorStatusCode(error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    res.status(statusCode).json({ message });
  }
}
