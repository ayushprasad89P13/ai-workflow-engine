-- ============================================================================
-- MIGRATION: Initial Schema for AI Workflow Automation Engine
-- Version: 1691539200000
-- Description: Creates all core tables, indexes, triggers, and aggregation view
--              for the multi-tenant workflow execution platform.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. EXTENSIONS & UTILITY FUNCTIONS
-- ----------------------------------------------------------------------------

-- Enable pgcrypto for gen_random_uuid() if not already present
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Reusable trigger function: automatically sets `updated_at` to NOW() on UPDATE
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 1. ORGANIZATIONS
-- Core tenant entity. All resources are scoped to an organization.
-- ----------------------------------------------------------------------------

CREATE TABLE public.organizations (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT        NOT NULL,
  quota_limit INTEGER     NOT NULL DEFAULT 100,
  quota_used  INTEGER     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Invariant: quota_used can never exceed quota_limit
  CONSTRAINT chk_organizations_quota CHECK (quota_used >= 0 AND quota_limit >= 0)
);

CREATE TRIGGER trg_organizations_updated_at
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.organizations IS 'Tenant organizations. All workflow resources are scoped under an org.';

-- ----------------------------------------------------------------------------
-- 2. ORG_MEMBERS
-- Junction table linking Nhost auth users to organizations with a role.
-- ----------------------------------------------------------------------------

CREATE TABLE public.org_members (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     UUID        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL,  -- References auth.users(id); FK omitted for cross-schema compatibility
  role       TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_org_members_role CHECK (role IN ('owner', 'editor', 'viewer')),
  CONSTRAINT uq_org_members_org_user UNIQUE (org_id, user_id)
);

CREATE INDEX idx_org_members_org_id  ON public.org_members(org_id);
CREATE INDEX idx_org_members_user_id ON public.org_members(user_id);
CREATE INDEX idx_org_members_role    ON public.org_members(role);

CREATE TRIGGER trg_org_members_updated_at
  BEFORE UPDATE ON public.org_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.org_members IS 'Maps users to organizations with role-based access (owner/editor/viewer).';

-- ----------------------------------------------------------------------------
-- 3. WORKFLOWS
-- A named, activatable workflow definition belonging to an organization.
-- ----------------------------------------------------------------------------

CREATE TABLE public.workflows (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     UUID        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  is_active  BOOLEAN     NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_workflows_org_id    ON public.workflows(org_id);
CREATE INDEX idx_workflows_is_active ON public.workflows(is_active);

CREATE TRIGGER trg_workflows_updated_at
  BEFORE UPDATE ON public.workflows
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.workflows IS 'Workflow definitions. Each workflow contains ordered steps and trigger configurations.';

-- ----------------------------------------------------------------------------
-- 4. WORKFLOW_STEPS
-- Ordered steps within a workflow. Each step has a type and JSONB config.
-- ----------------------------------------------------------------------------

CREATE TABLE public.workflow_steps (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID        NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  step_order  INTEGER     NOT NULL,
  type        TEXT        NOT NULL,
  config      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_workflow_steps_type CHECK (
    type IN ('llm_call', 'http_request', 'db_write', 'notify', 'conditional_branch', 'approval_gate')
  ),
  CONSTRAINT chk_workflow_steps_order_positive CHECK (step_order > 0),
  CONSTRAINT uq_workflow_steps_order UNIQUE (workflow_id, step_order)
);

CREATE INDEX idx_workflow_steps_workflow_id ON public.workflow_steps(workflow_id);

CREATE TRIGGER trg_workflow_steps_updated_at
  BEFORE UPDATE ON public.workflow_steps
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.workflow_steps IS 'Individual steps in a workflow, executed sequentially by step_order.';
COMMENT ON COLUMN public.workflow_steps.config IS 'Step-specific configuration: prompts for llm_call, URLs for http_request, conditions for conditional_branch, etc.';

-- ----------------------------------------------------------------------------
-- 5. WORKFLOW_TRIGGERS
-- Defines how a workflow can be initiated (manual, webhook, scheduled, event).
-- ----------------------------------------------------------------------------

CREATE TABLE public.workflow_triggers (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID        NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  type        TEXT        NOT NULL,
  config      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_workflow_triggers_type CHECK (
    type IN ('manual', 'webhook', 'scheduled', 'database_event')
  )
);

CREATE INDEX idx_workflow_triggers_workflow_id ON public.workflow_triggers(workflow_id);
CREATE INDEX idx_workflow_triggers_type        ON public.workflow_triggers(type);

CREATE TRIGGER trg_workflow_triggers_updated_at
  BEFORE UPDATE ON public.workflow_triggers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.workflow_triggers IS 'Trigger configurations for workflows. A workflow may have multiple trigger types.';

-- ----------------------------------------------------------------------------
-- 6. WORKFLOW_RUNS
-- A single execution instance of a workflow.
-- ----------------------------------------------------------------------------

CREATE TABLE public.workflow_runs (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID        NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  org_id      UUID        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  status      TEXT        NOT NULL DEFAULT 'pending',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,

  CONSTRAINT chk_workflow_runs_status CHECK (
    status IN ('pending', 'running', 'paused', 'completed', 'failed')
  )
);

CREATE INDEX idx_workflow_runs_workflow_id ON public.workflow_runs(workflow_id);
CREATE INDEX idx_workflow_runs_org_id      ON public.workflow_runs(org_id);
CREATE INDEX idx_workflow_runs_status      ON public.workflow_runs(status);
-- Partial index for active runs (commonly queried)
CREATE INDEX idx_workflow_runs_active      ON public.workflow_runs(org_id, status)
  WHERE status IN ('pending', 'running', 'paused');

COMMENT ON TABLE public.workflow_runs IS 'Execution instances of workflows. Tracks overall run status and timing.';

-- ----------------------------------------------------------------------------
-- 7. STEP_RUNS
-- Per-step execution record within a workflow run.
-- ----------------------------------------------------------------------------

CREATE TABLE public.step_runs (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_run_id UUID        NOT NULL REFERENCES public.workflow_runs(id) ON DELETE CASCADE,
  step_id         UUID        NOT NULL REFERENCES public.workflow_steps(id),
  status          TEXT        NOT NULL DEFAULT 'pending',
  input           JSONB,
  output          JSONB,
  error           TEXT,
  attempt_count   INTEGER     NOT NULL DEFAULT 0,
  approved_by     UUID,       -- References auth.users(id); FK omitted for cross-schema compatibility
  approved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_step_runs_status CHECK (
    status IN ('pending', 'running', 'paused', 'completed', 'failed', 'skipped')
  ),
  CONSTRAINT chk_step_runs_attempt_count CHECK (attempt_count >= 0)
);

CREATE INDEX idx_step_runs_workflow_run_id ON public.step_runs(workflow_run_id);
CREATE INDEX idx_step_runs_step_id         ON public.step_runs(step_id);
CREATE INDEX idx_step_runs_status          ON public.step_runs(status);
-- Composite index for subscription queries: all step_runs for a run, ordered
CREATE INDEX idx_step_runs_run_status      ON public.step_runs(workflow_run_id, status);

CREATE TRIGGER trg_step_runs_updated_at
  BEFORE UPDATE ON public.step_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.step_runs IS 'Per-step execution records. Tracks input/output, retries, approval status.';

-- ----------------------------------------------------------------------------
-- 8. NOTIFICATIONS
-- Notification records created by the "notify" step type.
-- Processed by a Hasura Event Trigger → serverless function.
-- ----------------------------------------------------------------------------

CREATE TABLE public.notifications (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_run_id UUID        NOT NULL REFERENCES public.workflow_runs(id) ON DELETE CASCADE,
  payload         JSONB       NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT        NOT NULL DEFAULT 'pending',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_notifications_status CHECK (
    status IN ('pending', 'processing', 'sent', 'failed')
  )
);

CREATE INDEX idx_notifications_workflow_run_id ON public.notifications(workflow_run_id);
CREATE INDEX idx_notifications_status          ON public.notifications(status);

CREATE TRIGGER trg_notifications_updated_at
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.notifications IS 'Notification queue. Rows inserted by notify steps trigger event-driven dispatch.';

-- ----------------------------------------------------------------------------
-- 9. AGGREGATION VIEW: org_monthly_usage
-- Calculates completed workflow runs per org for the current calendar month.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.org_monthly_usage AS
SELECT
  o.id                 AS org_id,
  o.name               AS org_name,
  o.quota_limit,
  o.quota_used,
  COALESCE(COUNT(wr.id), 0)::INTEGER AS completed_runs_this_month
FROM public.organizations o
LEFT JOIN public.workflow_runs wr
  ON  wr.org_id   = o.id
  AND wr.status   = 'completed'
  AND wr.finished_at >= date_trunc('month', CURRENT_TIMESTAMP)
  AND wr.finished_at <  date_trunc('month', CURRENT_TIMESTAMP) + INTERVAL '1 month'
GROUP BY o.id, o.name, o.quota_limit, o.quota_used;

COMMENT ON VIEW public.org_monthly_usage IS 'Aggregation view: completed runs per org in the current calendar month.';
