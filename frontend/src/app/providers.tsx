'use client';

import React, { createContext, useContext, useState, useMemo, useEffect } from 'react';
import { Provider, createClient, fetchExchange, subscriptionExchange } from 'urql';
import { createClient as createWSClient } from 'graphql-ws';

// Mock users from our seed data for role testing
export const MOCK_USERS = [
  { id: '11111111-1111-1111-1111-111111111111', name: 'Alice (Owner)', role: 'owner' },
  { id: '22222222-2222-2222-2222-222222222222', name: 'Bob (Editor)', role: 'editor' },
  { id: '33333333-3333-3333-3333-333333333333', name: 'Charlie (Viewer)', role: 'viewer' },
];

export const MOCK_ORGS = [
  { id: '00000000-0000-0000-0000-000000000001', name: 'Acme Corp (Enterprise)' },
  { id: '00000000-0000-0000-0000-000000000002', name: 'Startup Inc (Pro)' },
];

// Seeded mock responses for offline fallback
const SEEDED_WORKFLOWS = [
  {
    id: '33333333-3333-3333-3333-333333333333',
    name: 'Approval Gate Demo Flow',
    is_active: true,
    org_id: '00000000-0000-0000-0000-000000000001',
    updated_at: new Date().toISOString(),
    workflow_runs_aggregate: { aggregate: { count: 3 } },
    workflow_runs: [{ id: 'run-3333', status: 'paused', created_at: new Date().toISOString() }],
    steps: [
      { id: 's1', step_order: 1, type: 'llm_call', config: { prompt: 'Summarize customer feedback', model: 'llama-3.3-70b-versatile' } },
      { id: 's2', step_order: 2, type: 'approval_gate', config: { approver_role: 'owner' } },
      { id: 's3', step_order: 3, type: 'db_write', config: { table: 'summaries', operation: 'insert' } },
      { id: 's4', step_order: 4, type: 'notify', config: { channel: 'slack', target: '#management' } },
    ],
    triggers: [{ id: 'wt-1', config: { secret: 'demo-secret-key-123' } }]
  },
  {
    id: '11111111-1111-1111-1111-111111111111',
    name: 'Document Summarizer Pipeline',
    is_active: true,
    org_id: '00000000-0000-0000-0000-000000000001',
    updated_at: new Date(Date.now() - 3600000).toISOString(),
    workflow_runs_aggregate: { aggregate: { count: 12 } },
    workflow_runs: [{ id: 'run-1111', status: 'completed', created_at: new Date(Date.now() - 3600000).toISOString() }],
    steps: [
      { id: 's10', step_order: 1, type: 'llm_call', config: { prompt: 'Extract key points', model: 'llama-3.3-70b-versatile' } },
      { id: 's11', step_order: 2, type: 'notify', config: { channel: 'email', target: 'team@acme.com' } },
    ],
    triggers: []
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    name: 'Lead Qualification Agent',
    is_active: true,
    org_id: '00000000-0000-0000-0000-000000000001',
    updated_at: new Date(Date.now() - 86400000).toISOString(),
    workflow_runs_aggregate: { aggregate: { count: 8 } },
    workflow_runs: [{ id: 'run-2222', status: 'completed', created_at: new Date(Date.now() - 86400000).toISOString() }],
    steps: [
      { id: 's20', step_order: 1, type: 'http_request', config: { url: 'https://api.crm.com/leads', method: 'GET' } },
      { id: 's21', step_order: 2, type: 'conditional_branch', config: { condition: '{{input.score}} > 80' } },
    ],
    triggers: []
  }
];

interface MockStepRun {
  id: string;
  status: string;
  input: unknown;
  output: unknown;
  error: string | null;
  attempt_count: number;
  approved_by: string | null;
  approved_at: string | null;
  step: { step_order: number; type: string };
}

interface MockRunState {
  id: string;
  status: string;
  created_at: string;
  finished_at: string | null;
  workflow: { name: string };
  step_runs: MockStepRun[];
}

let mockRunState: MockRunState = {
  id: 'run-3333',
  status: 'paused',
  created_at: new Date().toISOString(),
  finished_at: null,
  workflow: { name: 'Approval Gate Demo Flow' },
  step_runs: [
    {
      id: 'sr-1',
      status: 'completed',
      input: { text: 'Customer feedback submitted for review.' },
      output: { summary: 'Positive customer sentiment regarding recent update.' },
      error: null,
      attempt_count: 1,
      approved_by: null,
      approved_at: null,
      step: { step_order: 1, type: 'llm_call' }
    },
    {
      id: 'sr-2',
      status: 'paused',
      input: { summary: 'Positive customer sentiment regarding recent update.' },
      output: null,
      error: null,
      attempt_count: 1,
      approved_by: null,
      approved_at: null,
      step: { step_order: 2, type: 'approval_gate' }
    },
    {
      id: 'sr-3',
      status: 'pending',
      input: null,
      output: null,
      error: null,
      attempt_count: 0,
      approved_by: null,
      approved_at: null,
      step: { step_order: 3, type: 'db_write' }
    },
    {
      id: 'sr-4',
      status: 'pending',
      input: null,
      output: null,
      error: null,
      attempt_count: 0,
      approved_by: null,
      approved_at: null,
      step: { step_order: 4, type: 'notify' }
    }
  ]
};

const listeners: Set<() => void> = new Set();

interface AuthContextType {
  userId: string;
  setUserId: (id: string) => void;
  orgId: string;
  setOrgId: (id: string) => void;
  currentUser: typeof MOCK_USERS[0];
}

const AuthContext = createContext<AuthContextType | null>(null);

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AppProviders');
  return context;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [userId, setUserId] = useState(MOCK_USERS[0].id);
  const [orgId, setOrgId] = useState(MOCK_ORGS[0].id);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const currentUser = MOCK_USERS.find(u => u.id === userId) || MOCK_USERS[0];

  const customFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const response = await fetch(input, init);
      if (response.ok) return response;
      throw new Error(`HTTP ${response.status}`);
    } catch {
      // Fallback interceptor when Hasura GraphQL Engine connection is refused locally
      // urql sends queries as GET with URL params, mutations as POST with JSON body
      let query = '';
      let variables: any = {};

      // Try POST body first
      if (init?.body) {
        try {
          const body = JSON.parse(init.body as string);
          query = body.query || '';
          variables = body.variables || {};
        } catch {}
      }

      // Also check URL params (urql GET requests)
      try {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as any).url || '';
        if (urlStr.includes('/v1/graphql')) {
          const url = new URL(urlStr, 'http://localhost');
          const urlQuery = url.searchParams.get('query') || '';
          const urlVars = url.searchParams.get('variables');
          const opName = url.searchParams.get('operationName') || '';
          if (urlQuery) query = urlQuery;
          if (urlVars) try { variables = JSON.parse(urlVars); } catch {}
          // Also match by operationName for reliable detection
          if (opName) query = query || opName;
        }
      } catch {}

      if (query.includes('GetOrgQuota')) {
        return new Response(JSON.stringify({
          data: {
            organizations_by_pk: {
              id: orgId,
              name: 'Acme Corp (Enterprise)',
              quota_used: 650,
              quota_limit: 1000
            }
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (query.includes('GetWorkflows')) {
        return new Response(JSON.stringify({
          data: { workflows: SEEDED_WORKFLOWS }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (query.includes('GetWorkflowWithSteps')) {
        const wf = SEEDED_WORKFLOWS.find(w => w.id === variables.id) || SEEDED_WORKFLOWS[0];
        return new Response(JSON.stringify({
          data: { workflows_by_pk: wf }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (query.includes('ReorderStep')) {
        for (const wf of SEEDED_WORKFLOWS) {
           const step = wf.steps?.find((s: any) => s.id === variables.id);
           if (step) {
             step.step_order = variables.step_order;
             wf.steps.sort((a: any, b: any) => a.step_order - b.step_order);
           }
        }
        return new Response(JSON.stringify({
          data: { update_workflow_steps_by_pk: { id: variables.id } }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (query.includes('ApproveStep')) {
        // Simulate approval & step resumption
        mockRunState = {
          ...mockRunState,
          status: 'completed',
          finished_at: new Date().toISOString(),
          step_runs: mockRunState.step_runs.map(sr => {
            if (sr.id === 'sr-2') {
              return { ...sr, status: 'completed', approved_by: userId, approved_at: new Date().toISOString(), output: { approved: true } };
            }
            if (sr.id === 'sr-3') {
              return { ...sr, status: 'completed', input: { table: 'summaries' }, output: { inserted_id: 'row-99' } };
            }
            if (sr.id === 'sr-4') {
              return { ...sr, status: 'completed', input: { channel: 'slack' }, output: { sent: true } };
            }
            return sr;
          })
        };
        listeners.forEach(fn => fn());
        return new Response(JSON.stringify({
          data: { approveStep: { success: true, message: 'Step approved and workflow completed.', resumed: true } }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      return new Response(JSON.stringify({ data: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  };

  const urqlClient = useMemo(() => {
    const endpoint = process.env.NEXT_PUBLIC_HASURA_ENDPOINT || 'http://localhost:8080/v1/graphql';

    return createClient({
      url: endpoint,
      fetch: customFetch as any,
      fetchOptions: {
        headers: {
          'x-hasura-admin-secret': 'nhost-admin-secret',
          'x-hasura-role': 'user',
          'x-hasura-user-id': userId,
        },
      },
      exchanges: [
        fetchExchange,
        subscriptionExchange({
          forwardSubscription(request) {
            return {
              subscribe(sink) {
                const notify = () => {
                  sink.next({ data: { workflow_runs_by_pk: mockRunState } });
                };
                listeners.add(notify);
                notify();
                return {
                  unsubscribe() {
                    listeners.delete(notify);
                  }
                };
              },
            };
          },
        }),
      ],
    });
  }, [userId, orgId]);

  if (!isMounted) return null;

  return (
    <AuthContext.Provider value={{ userId, setUserId, orgId, setOrgId, currentUser }}>
      <Provider value={urqlClient}>
        {children}
      </Provider>
    </AuthContext.Provider>
  );
}

