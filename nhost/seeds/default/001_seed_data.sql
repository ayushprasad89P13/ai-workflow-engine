-- ============================================================================
-- SEED DATA: Development environment test data
-- ============================================================================
-- NOTE: user_id UUIDs below are placeholders. After creating users via Nhost Auth,
-- replace these with the actual auth.users.id values.
--
-- Default test users (create these via Nhost Auth UI or API):
--   User A (owner@test.com)  → will be owner of "Acme Corp"
--   User B (editor@test.com) → will be editor of "Acme Corp"
--   User C (viewer@test.com) → will be viewer of "Acme Corp", owner of "Beta Labs"
-- ============================================================================

-- Placeholder user IDs (replace after user creation)
DO $$
DECLARE
  user_a UUID := '00000000-0000-0000-0000-000000000001';
  user_b UUID := '00000000-0000-0000-0000-000000000002';
  user_c UUID := '00000000-0000-0000-0000-000000000003';
  org_acme UUID;
  org_beta UUID;
  wf_onboarding UUID;
  wf_report UUID;
  step1 UUID;
  step2 UUID;
  step3 UUID;
  step4 UUID;
  step5 UUID;
  step6 UUID;
BEGIN

  -- ----- Organizations -----
  INSERT INTO public.organizations (id, name, quota_limit, quota_used)
  VALUES
    (gen_random_uuid(), 'Acme Corp', 100, 3),
    (gen_random_uuid(), 'Beta Labs', 50, 0)
  RETURNING id INTO org_acme;

  SELECT id INTO org_acme FROM public.organizations WHERE name = 'Acme Corp';
  SELECT id INTO org_beta FROM public.organizations WHERE name = 'Beta Labs';

  -- ----- Org Members -----
  INSERT INTO public.org_members (org_id, user_id, role) VALUES
    (org_acme, user_a, 'owner'),
    (org_acme, user_b, 'editor'),
    (org_acme, user_c, 'viewer'),
    (org_beta, user_c, 'owner');

  -- ----- Workflow 1: Customer Onboarding (Acme Corp) -----
  INSERT INTO public.workflows (id, org_id, name, is_active)
  VALUES (gen_random_uuid(), org_acme, 'Customer Onboarding Pipeline', true)
  RETURNING id INTO wf_onboarding;

  -- Steps for Onboarding workflow
  INSERT INTO public.workflow_steps (id, workflow_id, step_order, type, config) VALUES
    (gen_random_uuid(), wf_onboarding, 1, 'llm_call', jsonb_build_object(
      'prompt', 'Generate a personalized welcome email for the new customer. Customer name: {{input.customer_name}}, Plan: {{input.plan}}',
      'model', 'llama-3.1-8b-instant',
      'temperature', 0.7
    )),
    (gen_random_uuid(), wf_onboarding, 2, 'conditional_branch', jsonb_build_object(
      'condition', '{{steps.1.output.includes("enterprise")}}',
      'true_branch', 'continue',
      'false_branch', 'skip_next'
    )),
    (gen_random_uuid(), wf_onboarding, 3, 'approval_gate', jsonb_build_object(
      'required_role', 'owner',
      'description', 'Approve enterprise-tier onboarding package'
    )),
    (gen_random_uuid(), wf_onboarding, 4, 'http_request', jsonb_build_object(
      'method', 'POST',
      'url', 'https://httpbin.org/post',
      'headers', '{"Content-Type": "application/json"}',
      'body', '{"action": "provision_account", "customer": "{{input.customer_name}}"}'
    )),
    (gen_random_uuid(), wf_onboarding, 5, 'db_write', jsonb_build_object(
      'mutation', 'insert_audit_log_one',
      'variables', '{"event": "customer_onboarded", "details": "{{steps.4.output}}"}'
    )),
    (gen_random_uuid(), wf_onboarding, 6, 'notify', jsonb_build_object(
      'channel', 'slack',
      'target', '#onboarding',
      'message', 'New customer onboarded: {{input.customer_name}} on {{input.plan}} plan'
    ));

  -- Trigger for Onboarding workflow
  INSERT INTO public.workflow_triggers (workflow_id, type, config) VALUES
    (wf_onboarding, 'manual', '{}'::jsonb),
    (wf_onboarding, 'webhook', jsonb_build_object(
      'secret', 'whsec_test_secret_12345',
      'description', 'Triggered by CRM webhook on new customer signup'
    ));

  -- ----- Workflow 2: Weekly Report (Acme Corp) -----
  INSERT INTO public.workflows (id, org_id, name, is_active)
  VALUES (gen_random_uuid(), org_acme, 'Weekly Performance Report', true)
  RETURNING id INTO wf_report;

  INSERT INTO public.workflow_steps (id, workflow_id, step_order, type, config) VALUES
    (gen_random_uuid(), wf_report, 1, 'http_request', jsonb_build_object(
      'method', 'GET',
      'url', 'https://httpbin.org/get?metrics=weekly',
      'headers', '{}'
    )),
    (gen_random_uuid(), wf_report, 2, 'llm_call', jsonb_build_object(
      'prompt', 'Summarize the following weekly metrics into a concise executive report: {{steps.1.output}}',
      'model', 'llama-3.1-8b-instant',
      'temperature', 0.5
    )),
    (gen_random_uuid(), wf_report, 3, 'notify', jsonb_build_object(
      'channel', 'email',
      'target', 'leadership@acme.com',
      'message', '{{steps.2.output}}'
    ));

  INSERT INTO public.workflow_triggers (workflow_id, type, config) VALUES
    (wf_report, 'scheduled', jsonb_build_object(
      'cron', '0 9 * * 1',
      'timezone', 'America/New_York',
      'description', 'Every Monday at 9 AM ET'
    ));

  RAISE NOTICE 'Seed data inserted successfully.';
  RAISE NOTICE 'Org Acme Corp ID: %', org_acme;
  RAISE NOTICE 'Org Beta Labs ID: %', org_beta;
  RAISE NOTICE 'Workflow Onboarding ID: %', wf_onboarding;
  RAISE NOTICE 'Workflow Report ID: %', wf_report;

END $$;
