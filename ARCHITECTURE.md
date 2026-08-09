# System Architecture & Design Justification

This document outlines the architectural decisions, security enforcement layers, and state machine design of the Mini n8n workflow engine.

## Schema Design & JSONB Justification

The database schema is designed for multi-tenant isolation (`org_id` on all primary tables) and highly dynamic, schema-less configurations for individual workflow steps.

**Why JSONB?**
Workflow steps are inherently polymorphic. An `llm_call` requires a `prompt` and `model` configuration, while an `http_request` requires a `url`, `method`, and `headers`. Using standard relational columns for these wildly varying properties would lead to massive, sparse tables with dozens of null columns. 

By utilizing PostgreSQL's `JSONB` for the `config` field in the `workflow_steps` table and the `input`/`output` fields in the `step_runs` table, the engine achieves:
1. **Flexibility**: New step types can be added without database migrations.
2. **Performance**: JSONB can be indexed (e.g., GIN indexes) if deep querying becomes necessary in the future.
3. **Simplicity**: The Node.js execution engine can parse the configuration directly into typed objects without complex ORM mapping.

Relationships map cleanly: `organizations` (1:N) `workflows` (1:N) `workflow_steps` and `workflow_runs`. `workflow_runs` (1:N) `step_runs`.

## Zero-Trust Multi-Tenancy: Dual Permission Layers

To guarantee strict data isolation and operational security across organizations, the system implements a dual-layer zero-trust model.

### Layer 1: Hasura Row-Level Security (RLS)
Hasura handles declarative data access. Every GraphQL query automatically appends an `X-Hasura-Org-Id` or `X-Hasura-User-Id` filter constraint directly into the generated SQL. 
- **Purpose**: Prevents cross-tenant data leakage. A user in Org A can never SELECT, UPDATE, or DELETE data belonging to Org B. It acts as the fundamental data firewall.

### Layer 2: Serverless Programmatic Gating
While RLS handles data visibility, it cannot handle complex operational authorization logic (e.g., "Can this user approve this specific workflow step run?").
- **Purpose**: Enforces RBAC (Role-Based Access Control) business logic within the Node.js Express serverless functions.
- **Example**: In `approve-step.ts`, the code actively fetches the user's role from `org_members`. Even if a user can *see* a paused `step_run` (passing Layer 1 RLS), the programmatic gate verifies they possess an `owner` or `editor` role before allowing the state mutation. Viewers are rejected with HTTP 403. This is essential for zero-trust because we do not blindly trust the client's requested mutation.

## Asynchronous Execution & State Machine

Serverless functions have strict timeout limits (often 10s-60s on platforms like Vercel or AWS Lambda). Long-running workflows with manual approval gates fundamentally conflict with this constraint.

**Solution: The Pause/Resume State Machine**

The engine does not wait synchronously for a human to click "Approve." Instead, the execution loop inside `execution.ts` operates as a state machine:
1. When the engine encounters an `approval_gate` step, it updates the `workflow_run` and `step_run` status to `paused` in the database.
2. The serverless function *terminates gracefully*, returning a 200 OK to the client. No resources are consumed while waiting.
3. Later, when an authorized user triggers the `/v1/approve-step` action, the system validates the request (Layer 2) and records the approval.
4. The `approveStep` handler then invokes the execution engine, passing `startStepOrder: nextStepOrder`. The engine fetches the workflow state and resumes the loop exactly where it left off, creating a new, fresh serverless invocation.

This design guarantees resilience against timeouts and allows workflows to pause indefinitely (hours or days) without burning compute time.
