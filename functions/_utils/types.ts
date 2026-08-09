// =============================================================================
// SHARED TYPES — Workflow Engine
// Strict TypeScript interfaces for database entities, Hasura payloads, and
// execution engine internals.
// =============================================================================

// ---------------------------------------------------------------------------
// Database Entity Types
// ---------------------------------------------------------------------------

export interface Organization {
  id: string;
  name: string;
  quota_limit: number;
  quota_used: number;
  created_at: string;
  updated_at: string;
}

export interface OrgMember {
  id: string;
  org_id: string;
  user_id: string;
  role: OrgRole;
  created_at: string;
  updated_at: string;
}

export type OrgRole = 'owner' | 'editor' | 'viewer';

export interface Workflow {
  id: string;
  org_id: string;
  name: string;
  is_active: boolean;
  steps?: WorkflowStep[];
  created_at: string;
  updated_at: string;
}

export interface WorkflowStep {
  id: string;
  workflow_id: string;
  step_order: number;
  type: StepType;
  config: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export type StepType =
  | 'llm_call'
  | 'http_request'
  | 'db_write'
  | 'notify'
  | 'conditional_branch'
  | 'approval_gate';

/** Step types that require 'owner' role (Layer 2 enforcement) */
export const OWNER_ONLY_STEP_TYPES: StepType[] = ['db_write', 'notify', 'approval_gate'];

/** Trigger types that require 'owner' role */
export const OWNER_ONLY_TRIGGER_TYPES: string[] = ['webhook'];

export interface WorkflowTrigger {
  id: string;
  workflow_id: string;
  type: 'manual' | 'webhook' | 'scheduled' | 'database_event';
  config: Record<string, unknown>;
  workflow?: Workflow;
}

export interface WorkflowRun {
  id: string;
  workflow_id: string;
  org_id: string;
  status: RunStatus;
  created_at: string;
  finished_at: string | null;
}

export type RunStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed';

export interface StepRun {
  id: string;
  workflow_run_id: string;
  step_id: string;
  status: StepRunStatus;
  input: unknown;
  output: unknown;
  error: string | null;
  attempt_count: number;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  // Populated via relationships
  step?: WorkflowStep & { workflow?: Workflow };
  workflow_run?: WorkflowRun;
}

export type StepRunStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'skipped';

export interface Notification {
  id: string;
  workflow_run_id: string;
  payload: Record<string, unknown>;
  status: string;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Hasura Action Payload Types
// ---------------------------------------------------------------------------

/** Standard Hasura Action request body shape */
export interface HasuraActionPayload<TInput = Record<string, unknown>> {
  action: {
    name: string;
  };
  input: TInput;
  session_variables: HasuraSessionVars;
  request_query?: string;
}

export interface HasuraSessionVars {
  'x-hasura-user-id': string;
  'x-hasura-role': string;
  [key: string]: string;
}

// --- triggerWorkflowRun ---
export interface TriggerWorkflowRunInput {
  workflow_id: string;
  start_step_order?: number;
}

export interface TriggerWorkflowRunOutput {
  workflow_run_id: string;
  status: string;
  message: string;
}

// --- approveStep ---
export interface ApproveStepInput {
  step_run_id: string;
}

export interface ApproveStepOutput {
  success: boolean;
  message: string;
  resumed: boolean;
}

// --- validateStepCreation ---
export interface ValidateStepCreationInput {
  workflow_id: string;
  step_type: string;
  user_id: string;
}

export interface ValidateStepCreationOutput {
  allowed: boolean;
  reason: string | null;
}

// ---------------------------------------------------------------------------
// Hasura Event Trigger Payload Type
// ---------------------------------------------------------------------------

export interface HasuraEventPayload<TRow = Record<string, unknown>> {
  event: {
    session_variables: Record<string, string>;
    op: 'INSERT' | 'UPDATE' | 'DELETE' | 'MANUAL';
    data: {
      old: TRow | null;
      new: TRow | null;
    };
  };
  created_at: string;
  id: string;
  delivery_info: {
    max_retries: number;
    current_retry: number;
  };
  trigger: {
    name: string;
  };
  table: {
    schema: string;
    name: string;
  };
}

// ---------------------------------------------------------------------------
// Execution Engine Types
// ---------------------------------------------------------------------------

/** Tracks accumulated state during workflow execution */
export interface ExecutionContext {
  /** Initial input from the trigger payload */
  input: Record<string, unknown>;
  /** Outputs keyed by step_order (e.g., { 1: "llm response", 2: {...} }) */
  stepOutputs: Record<number, unknown>;
}

export interface ExecutionParams {
  workflowRunId: string;
  workflowId: string;
  orgId: string;
  startStepOrder: number;
  steps: WorkflowStep[];
  initialInput?: Record<string, unknown>;
}

export interface ExecutionResult {
  status: 'completed' | 'paused' | 'failed';
  message: string;
  pausedAtStep?: number;
}
