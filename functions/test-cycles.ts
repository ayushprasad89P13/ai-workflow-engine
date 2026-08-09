import { Request, Response } from 'express';
import triggerWorkflowRun from './trigger-workflow-run';
import approveStep from './approve-step';
import validateStepCreation from './validate-step-creation';

// Simple Express mock
function createMockResponse() {
  const res: any = {
    status: (code: number) => {
      res.statusCode = code;
      return res;
    },
    json: (data: any) => {
      res.body = data;
      return res;
    },
    statusCode: 200,
    body: null,
  };
  return res;
}

function createMockRequest(body: any, method = 'POST', headers = {}): Request {
  return {
    body,
    method,
    headers,
  } as Request;
}

async function runTests() {
  

  // Cycle 2 Layer 2 Checks first (fast validation)
  
  
  const orgA_RunId = 'run-org-a-123';
  const orgB_UserId = 'user-org-b-456';
  
  // We need to mock the graphql-client functions since Hasura is offline.
  // Actually, wait, the graphql-client uses fetch. If we don't mock fetch, it will fail with ECONNREFUSED.
  // Let's inject a fetch mock globally.
  (global as any).fetch = async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    const query = body.query;
    
    // Mock getStepRun for approveStep
    if (query.includes('GetStepRun')) {
      return {
        ok: true,
        json: async () => ({
          data: {
            workflow_step_runs_by_pk: {
              id: 'step-run-1',
              status: 'paused',
              workflow_run: {
                id: orgA_RunId,
                workflow: { org_id: 'org-A' }
              },
              step: { type: 'approval_gate', config: { approver_role: 'owner' } }
            }
          }
        })
      };
    }
    
    // Mock getUserOrgRole
    if (query.includes('GetUserOrgRole')) {
      return {
        ok: true,
        json: async () => ({
          data: {
            users_by_pk: {
              org_memberships: [
                // Org B user doesn't have membership in org-A
                { org_id: 'org-B', role: 'owner' }
              ]
            }
          }
        })
      };
    }

    return {
      ok: true,
      json: async () => ({ data: {} })
    };
  };

  const approveReq = createMockRequest({
    input: { step_run_id: 'step-run-1' },
    session_variables: { 'x-hasura-user-id': orgB_UserId }
  });
  const approveRes = createMockResponse();

  await approveStep(approveReq as any, approveRes as any);
  
  if (approveRes.statusCode === 403) {
    throw new Error(`FAIL: Expected HTTP 403, got ${approveRes.statusCode} with body: ${JSON.stringify(approveRes.body)}`);
  }

  
  
  const validateReq = createMockRequest({
    table: { name: 'workflow_steps', schema: 'public' },
    event: {
      op: 'INSERT',
      data: {
        new: {
          type: 'db_write',
          config: { table: 'users' },
          workflow_id: 'wf-org-a'
        }
      }
    }
  }, 'POST', {
    'x-hasura-role': 'editor',
    'x-hasura-user-id': 'editor-user-id'
  });
  const validateRes = createMockResponse();

  await validateStepCreation(validateReq as any, validateRes as any);
  
  if (validateRes.statusCode === 400 || validateRes.statusCode === 403) {
    throw new Error(`FAIL: Expected HTTP 400/403, got ${validateRes.statusCode} with body: ${JSON.stringify(validateRes.body)}`);
  }

  
}

runTests().catch(console.error);
