// =============================================================================
// ADMIN GRAPHQL CLIENT — Workflow Engine
// Server-side client using Hasura admin secret for internal operations.
// All engine mutations (step_run updates, quota increments, etc.) go through
// this client, bypassing user-level RLS permissions.
// =============================================================================

import { GraphQLClient } from 'graphql-request';
import type {
  Workflow,
  WorkflowStep,
  WorkflowRun,
  StepRun,
  OrgMember,
  Organization,
  WorkflowTrigger,
} from './types';

// ---------------------------------------------------------------------------
// Client Instance
// ---------------------------------------------------------------------------

const endpoint =
  process.env.HASURA_GRAPHQL_ENDPOINT || 'http://localhost:8080/v1/graphql';
const adminSecret =
  process.env.HASURA_GRAPHQL_ADMIN_SECRET || 'nhost-admin-secret';

export const adminClient = new GraphQLClient(endpoint, {
  headers: {
    'x-hasura-admin-secret': adminSecret,
  },
});

// ---------------------------------------------------------------------------
// Query / Mutation Definitions
// ---------------------------------------------------------------------------

const GET_WORKFLOW_WITH_STEPS = `
  query GetWorkflowWithSteps($workflow_id: uuid!) {
    workflows_by_pk(id: $workflow_id) {
      id
      org_id
      name
      is_active
      steps(order_by: { step_order: asc }) {
        id
        workflow_id
        step_order
        type
        config
      }
    }
  }
`;

const GET_ORG_MEMBER_ROLE = `
  query GetOrgMemberRole($org_id: uuid!, $user_id: uuid!) {
    org_members(where: {
      org_id: { _eq: $org_id },
      user_id: { _eq: $user_id }
    }) {
      id
      org_id
      user_id
      role
    }
  }
`;

const GET_ORG_QUOTA = `
  query GetOrgQuota($org_id: uuid!) {
    organizations_by_pk(id: $org_id) {
      id
      name
      quota_limit
      quota_used
    }
  }
`;

const CREATE_WORKFLOW_RUN = `
  mutation CreateWorkflowRun($workflow_id: uuid!, $org_id: uuid!, $status: String!) {
    insert_workflow_runs_one(object: {
      workflow_id: $workflow_id,
      org_id: $org_id,
      status: $status
    }) {
      id
      workflow_id
      org_id
      status
      created_at
    }
  }
`;

const UPDATE_WORKFLOW_RUN_STATUS = `
  mutation UpdateWorkflowRunStatus($id: uuid!, $status: String!, $finished_at: timestamptz) {
    update_workflow_runs_by_pk(
      pk_columns: { id: $id },
      _set: { status: $status, finished_at: $finished_at }
    ) {
      id
      status
      finished_at
    }
  }
`;

const CREATE_STEP_RUN = `
  mutation CreateStepRun(
    $workflow_run_id: uuid!,
    $step_id: uuid!,
    $status: String!,
    $input: jsonb
  ) {
    insert_step_runs_one(object: {
      workflow_run_id: $workflow_run_id,
      step_id: $step_id,
      status: $status,
      input: $input
    }) {
      id
      status
    }
  }
`;

const UPDATE_STEP_RUN = `
  mutation UpdateStepRun(
    $id: uuid!,
    $status: String!,
    $output: jsonb,
    $error: String,
    $attempt_count: Int
  ) {
    update_step_runs_by_pk(
      pk_columns: { id: $id },
      _set: {
        status: $status,
        output: $output,
        error: $error,
        attempt_count: $attempt_count
      }
    ) {
      id
      status
    }
  }
`;

const UPDATE_STEP_RUN_APPROVAL = `
  mutation UpdateStepRunApproval(
    $id: uuid!,
    $status: String!,
    $approved_by: uuid!,
    $approved_at: timestamptz!
  ) {
    update_step_runs_by_pk(
      pk_columns: { id: $id },
      _set: {
        status: $status,
        approved_by: $approved_by,
        approved_at: $approved_at
      }
    ) {
      id
      status
      approved_by
      approved_at
    }
  }
`;

const INCREMENT_ORG_QUOTA = `
  mutation IncrementOrgQuota($org_id: uuid!) {
    update_organizations_by_pk(
      pk_columns: { id: $org_id },
      _inc: { quota_used: 1 }
    ) {
      id
      quota_used
      quota_limit
    }
  }
`;

const INSERT_NOTIFICATION = `
  mutation InsertNotification($workflow_run_id: uuid!, $payload: jsonb!) {
    insert_notifications_one(object: {
      workflow_run_id: $workflow_run_id,
      payload: $payload,
      status: "pending"
    }) {
      id
      status
    }
  }
`;

const UPDATE_NOTIFICATION_STATUS = `
  mutation UpdateNotificationStatus($id: uuid!, $status: String!) {
    update_notifications_by_pk(
      pk_columns: { id: $id },
      _set: { status: $status }
    ) {
      id
      status
    }
  }
`;

const GET_STEP_RUN_FOR_APPROVAL = `
  query GetStepRunForApproval($step_run_id: uuid!) {
    step_runs_by_pk(id: $step_run_id) {
      id
      status
      output
      workflow_run_id
      step_id
      step {
        id
        step_order
        type
        workflow_id
        config
        workflow {
          id
          org_id
          name
          is_active
        }
      }
      workflow_run {
        id
        status
        org_id
        workflow_id
      }
    }
  }
`;

const GET_COMPLETED_STEP_RUNS = `
  query GetCompletedStepRuns($workflow_run_id: uuid!) {
    step_runs(
      where: {
        workflow_run_id: { _eq: $workflow_run_id },
        status: { _in: ["completed", "skipped"] }
      },
      order_by: { step: { step_order: asc } }
    ) {
      id
      output
      status
      step {
        step_order
        type
      }
    }
  }
`;

const GET_WORKFLOW_BY_WEBHOOK_SECRET = `
  query GetWorkflowByWebhookSecret($secret: jsonb!) {
    workflow_triggers(where: {
      type: { _eq: "webhook" },
      config: { _contains: $secret }
    }) {
      id
      workflow_id
      config
      workflow {
        id
        org_id
        name
        is_active
      }
    }
  }
`;

const GET_WORKFLOW_STEP_WITH_ORG = `
  query GetWorkflowStepWithOrg($workflow_id: uuid!) {
    workflows_by_pk(id: $workflow_id) {
      id
      org_id
      organization {
        id
        name
      }
    }
  }
`;

// ---------------------------------------------------------------------------
// Typed Helper Functions
// ---------------------------------------------------------------------------

/** Fetch a workflow with its ordered steps */
export async function getWorkflowWithSteps(
  workflowId: string
): Promise<(Workflow & { steps: WorkflowStep[] }) | null> {
  const data = await adminClient.request<{
    workflows_by_pk: (Workflow & { steps: WorkflowStep[] }) | null;
  }>(GET_WORKFLOW_WITH_STEPS, { workflow_id: workflowId });
  return data.workflows_by_pk;
}

/** Get a user's membership in an org (returns null if not a member) */
export async function getOrgMemberRole(
  orgId: string,
  userId: string
): Promise<OrgMember | null> {
  const data = await adminClient.request<{
    org_members: OrgMember[];
  }>(GET_ORG_MEMBER_ROLE, { org_id: orgId, user_id: userId });
  return data.org_members[0] ?? null;
}

/** Get an organization's quota information */
export async function getOrgQuota(
  orgId: string
): Promise<Pick<Organization, 'id' | 'name' | 'quota_limit' | 'quota_used'> | null> {
  const data = await adminClient.request<{
    organizations_by_pk: Pick<Organization, 'id' | 'name' | 'quota_limit' | 'quota_used'> | null;
  }>(GET_ORG_QUOTA, { org_id: orgId });
  return data.organizations_by_pk;
}

/** Create a new workflow run record */
export async function createWorkflowRun(
  workflowId: string,
  orgId: string,
  status: string = 'running'
): Promise<string> {
  const data = await adminClient.request<{
    insert_workflow_runs_one: { id: string };
  }>(CREATE_WORKFLOW_RUN, {
    workflow_id: workflowId,
    org_id: orgId,
    status,
  });
  return data.insert_workflow_runs_one.id;
}

/** Update a workflow run's status */
export async function updateWorkflowRunStatus(
  id: string,
  status: string,
  finishedAt?: string | null
): Promise<void> {
  await adminClient.request(UPDATE_WORKFLOW_RUN_STATUS, {
    id,
    status,
    finished_at: finishedAt ?? null,
  });
}

/** Create a new step run record */
export async function createStepRun(
  workflowRunId: string,
  stepId: string,
  status: string = 'pending',
  input: unknown = null
): Promise<string> {
  const data = await adminClient.request<{
    insert_step_runs_one: { id: string };
  }>(CREATE_STEP_RUN, {
    workflow_run_id: workflowRunId,
    step_id: stepId,
    status,
    input,
  });
  return data.insert_step_runs_one.id;
}

/** Update a step run's status, output, error, and attempt count */
export async function updateStepRun(
  id: string,
  status: string,
  output?: unknown,
  error?: string | null,
  attemptCount?: number
): Promise<void> {
  await adminClient.request(UPDATE_STEP_RUN, {
    id,
    status,
    output: output ?? null,
    error: error ?? null,
    attempt_count: attemptCount ?? null,
  });
}

/** Record step approval details */
export async function updateStepRunApproval(
  id: string,
  approvedBy: string,
  approvedAt: string
): Promise<void> {
  await adminClient.request(UPDATE_STEP_RUN_APPROVAL, {
    id,
    status: 'completed',
    approved_by: approvedBy,
    approved_at: approvedAt,
  });
}

/** Increment org quota_used by 1 */
export async function incrementOrgQuota(orgId: string): Promise<void> {
  await adminClient.request(INCREMENT_ORG_QUOTA, { org_id: orgId });
}

/** Insert a notification row (will trigger the event trigger) */
export async function insertNotification(
  workflowRunId: string,
  payload: Record<string, unknown>
): Promise<string> {
  const data = await adminClient.request<{
    insert_notifications_one: { id: string };
  }>(INSERT_NOTIFICATION, {
    workflow_run_id: workflowRunId,
    payload,
  });
  return data.insert_notifications_one.id;
}

/** Update notification dispatch status */
export async function updateNotificationStatus(
  id: string,
  status: string
): Promise<void> {
  await adminClient.request(UPDATE_NOTIFICATION_STATUS, { id, status });
}

/** Get full step run details for approval validation */
export async function getStepRunForApproval(stepRunId: string): Promise<StepRun | null> {
  const data = await adminClient.request<{
    step_runs_by_pk: StepRun | null;
  }>(GET_STEP_RUN_FOR_APPROVAL, { step_run_id: stepRunId });
  return data.step_runs_by_pk;
}

/** Get all completed step runs for a workflow run (for context reconstruction) */
export async function getCompletedStepRuns(
  workflowRunId: string
): Promise<Array<{ id: string; output: unknown; status: string; step: { step_order: number; type: string } }>> {
  const data = await adminClient.request<{
    step_runs: Array<{
      id: string;
      output: unknown;
      status: string;
      step: { step_order: number; type: string };
    }>;
  }>(GET_COMPLETED_STEP_RUNS, { workflow_run_id: workflowRunId });
  return data.step_runs;
}

/** Find workflow triggers by webhook secret */
export async function getWorkflowByWebhookSecret(
  secret: string
): Promise<WorkflowTrigger[]> {
  const data = await adminClient.request<{
    workflow_triggers: WorkflowTrigger[];
  }>(GET_WORKFLOW_BY_WEBHOOK_SECRET, {
    secret: { secret },
  });
  return data.workflow_triggers;
}

/** Get a workflow's org_id (lightweight query for validation) */
export async function getWorkflowOrgId(
  workflowId: string
): Promise<{ id: string; org_id: string } | null> {
  const data = await adminClient.request<{
    workflows_by_pk: { id: string; org_id: string } | null;
  }>(GET_WORKFLOW_STEP_WITH_ORG, { workflow_id: workflowId });
  return data.workflows_by_pk;
}

/** Execute a raw admin GraphQL query/mutation */
export async function executeAdminQuery<T = any>(
  query: string,
  variables?: Record<string, any>
): Promise<T> {
  return adminClient.request<T>(query, variables);
}
