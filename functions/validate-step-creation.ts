// =============================================================================
// HASURA ACTION: validateStepCreation (Layer 2 Security)
//
// Pre-insert validation webhook enforcing Layer 2 restrictions:
// Only 'owner' accounts can create steps of type:
//   - db_write   (can execute arbitrary mutations)
//   - notify     (sends external notifications)
//   - approval_gate (controls workflow execution flow)
//
// And only 'owner' accounts can create webhook triggers.
//
// This is called by the frontend BEFORE inserting a restricted step type.
// It provides defense-in-depth beyond Hasura's Layer 1 RLS permissions.
//
// Endpoint: POST /v1/validate-step-creation
// Called by: Hasura Action (validateStepCreation)
// =============================================================================

import type { Request, Response } from 'express';
import type {
  HasuraActionPayload,
  ValidateStepCreationInput,
  ValidateStepCreationOutput,
  StepType,
} from './_utils/types';
import { OWNER_ONLY_STEP_TYPES, OWNER_ONLY_TRIGGER_TYPES } from './_utils/types';
import {
  extractUserId,
  getErrorStatusCode,
} from './_utils/auth';
import {
  getOrgMemberRole,
  getWorkflowOrgId,
} from './_utils/graphql-client';

export default async function handler(
  req: Request,
  res: Response
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ message: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const payload = req.body as HasuraActionPayload<ValidateStepCreationInput>;
    const { workflow_id, step_type, user_id: inputUserId } = payload.input;
    const sessionVars = payload.session_variables;

    // ------------------------------------------------------------------
    // 1. EXTRACT AND VALIDATE USER IDENTITY
    //    Use session user_id (from JWT) as the authoritative source.
    //    The input user_id is for reference only.
    // ------------------------------------------------------------------
    const userId = extractUserId(sessionVars);

    // ------------------------------------------------------------------
    // 2. CHECK IF THE STEP TYPE REQUIRES OWNER ROLE
    // ------------------------------------------------------------------
    const isRestricted = OWNER_ONLY_STEP_TYPES.includes(step_type as StepType);

    if (!isRestricted) {
      // Non-restricted step types are allowed for any editor/owner
      // (Layer 1 already ensures they're at least editor via RLS)
      const response: ValidateStepCreationOutput = {
        allowed: true,
        reason: null,
      };
      res.status(200).json(response);
      return;
    }

    // ------------------------------------------------------------------
    // 3. RESTRICTED TYPE — VERIFY OWNER ROLE
    // ------------------------------------------------------------------

    // Get the workflow's org_id
    const workflow = await getWorkflowOrgId(workflow_id);

    if (!workflow) {
      const response: ValidateStepCreationOutput = {
        allowed: false,
        reason: `Workflow ${workflow_id} not found.`,
      };
      res.status(200).json(response);
      return;
    }

    // Check the user's role in this org
    const membership = await getOrgMemberRole(workflow.org_id, userId);

    if (!membership) {
      const response: ValidateStepCreationOutput = {
        allowed: false,
        reason: `User is not a member of the workflow's organization.`,
      };
      res.status(200).json(response);
      return;
    }

    if (membership.role !== 'owner') {

      const response: ValidateStepCreationOutput = {
        allowed: false,
        reason:
          `Step type '${step_type}' requires 'owner' role. ` +
          `Your current role is '${membership.role}'. ` +
          `Contact an organization owner to create this step type.`,
      };
      res.status(200).json(response);
      return;
    }

    // ------------------------------------------------------------------
    // 4. OWNER CONFIRMED — ALLOW
    // ------------------------------------------------------------------

    const response: ValidateStepCreationOutput = {
      allowed: true,
      reason: null,
    };
    res.status(200).json(response);
  } catch (error) {
    const statusCode = getErrorStatusCode(error);
    const message =
      error instanceof Error ? error.message : 'Internal server error';

    console.error(`[validateStepCreation] Error (${statusCode}):`, message);

    // For validation webhooks, always return 200 with allowed=false on errors
    // to avoid blocking the Hasura console
    res.status(200).json({
      allowed: false,
      reason: `Validation error: ${message}`,
    } as ValidateStepCreationOutput);
  }
}
