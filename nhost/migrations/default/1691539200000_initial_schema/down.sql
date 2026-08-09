-- ============================================================================
-- ROLLBACK: Initial Schema for AI Workflow Automation Engine
-- Drops all objects created by up.sql in reverse dependency order.
-- ============================================================================

-- Drop the aggregation view
DROP VIEW IF EXISTS public.org_monthly_usage;

-- Drop tables in reverse dependency order
DROP TABLE IF EXISTS public.notifications;
DROP TABLE IF EXISTS public.step_runs;
DROP TABLE IF EXISTS public.workflow_runs;
DROP TABLE IF EXISTS public.workflow_triggers;
DROP TABLE IF EXISTS public.workflow_steps;
DROP TABLE IF EXISTS public.workflows;
DROP TABLE IF EXISTS public.org_members;
DROP TABLE IF EXISTS public.organizations;

-- Drop the utility function
DROP FUNCTION IF EXISTS public.set_updated_at();
