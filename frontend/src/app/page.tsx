'use client';

import React from 'react';
import { useQuery } from 'urql';
import { useAuth } from '@/app/providers';
import Link from 'next/link';
import { Workflow, Play, Plus, Activity, Clock, Settings2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

const GET_WORKFLOWS = `
  query GetWorkflows($org_id: uuid!) {
    workflows(
      where: { org_id: { _eq: $org_id } },
      order_by: { updated_at: desc }
    ) {
      id
      name
      is_active
      updated_at
      workflow_runs_aggregate {
        aggregate {
          count
        }
      }
      workflow_runs(
        order_by: { created_at: desc },
        limit: 1
      ) {
        status
        created_at
        id
      }
    }
  }
`;

export default function Home() {
  const { orgId, currentUser } = useAuth();
  const [{ data, fetching, error }] = useQuery({
    query: GET_WORKFLOWS,
    variables: { org_id: orgId },
  });

  const isViewer = currentUser.role === 'viewer';

  return (
    <div className="p-8 max-w-7xl mx-auto animate-fade-in">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white mb-2">Workflows</h1>
          <p className="text-text-muted">Manage and monitor your automated AI pipelines.</p>
        </div>
        
        {!isViewer && (
          <button 
            onClick={() => alert("Creating a new workflow is not implemented in this demo.")}
            className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white px-4 py-2.5 rounded-lg font-medium transition-colors shadow-lg shadow-primary/20"
          >
            <Plus size={18} />
            <span>New Workflow</span>
          </button>
        )}
      </div>

      {fetching ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-48 glass-panel rounded-xl animate-pulse-slow bg-bg-surface" />
          ))}
        </div>
      ) : error ? (
        <div className="p-6 glass-panel rounded-xl border-status-error/30 bg-status-error-bg text-status-error">
          <h3 className="font-semibold mb-2">Failed to load workflows</h3>
          <p className="text-sm opacity-90">{error.message}</p>
        </div>
      ) : !data?.workflows || data.workflows.length === 0 ? (
        <div className="text-center py-20 glass-panel rounded-xl border-dashed">
          <Workflow size={48} className="mx-auto text-text-subtle mb-4" />
          <h3 className="text-xl font-medium text-white mb-2">No workflows found</h3>
          <p className="text-text-muted max-w-sm mx-auto">
            Get started by creating your first AI automation workflow.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {(data?.workflows ?? []).map((wf: any, index: number) => {
            const lastRun = wf.workflow_runs?.[0];
            const runCount = wf.workflow_runs_aggregate?.aggregate?.count || 0;
            
            return (
              <div 
                key={wf.id} 
                className="glass-panel rounded-xl p-6 group hover:border-border-strong transition-all duration-300 hover:shadow-2xl animate-slide-up"
                style={{ animationDelay: `${index * 0.1}s` }}
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-bg-elevated flex items-center justify-center text-accent">
                      <Settings2 size={20} />
                    </div>
                    <div>
                      <h3 className="font-semibold text-lg text-white group-hover:text-accent transition-colors truncate max-w-[180px]">
                        {wf.name}
                      </h3>
                      <div className="flex items-center gap-2 text-xs text-text-subtle mt-1">
                        <div className={`w-2 h-2 rounded-full ${wf.is_active ? 'bg-status-success' : 'bg-text-subtle'}`} />
                        {wf.is_active ? 'Active' : 'Draft'}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4 py-4 border-y border-border-subtle/50 mb-4">
                  <div className="flex flex-col">
                    <span className="text-xs text-text-subtle uppercase tracking-wider mb-1">Total Runs</span>
                    <span className="font-medium text-white">{runCount}</span>
                  </div>
                  <div className="w-px h-8 bg-border-subtle/50" />
                  <div className="flex flex-col">
                    <span className="text-xs text-text-subtle uppercase tracking-wider mb-1">Last Run</span>
                    <span className="flex items-center gap-1.5 text-sm">
                      {lastRun ? (
                        <>
                          <StatusIndicator status={lastRun.status} />
                          <span className="text-text-muted text-xs truncate max-w-[90px]">
                            {formatDistanceToNow(new Date(lastRun.created_at), { addSuffix: true })}
                          </span>
                        </>
                      ) : (
                        <span className="text-text-muted text-xs">Never</span>
                      )}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Link 
                    href={`/workflows/${wf.id}`}
                    className="text-sm font-medium text-text-muted hover:text-white transition-colors flex items-center gap-1"
                  >
                    Edit Workflow
                  </Link>
                  
                  {!isViewer && (
                    <button 
                      onClick={() => alert("Webhook trigger URL copied! Send a POST request to this URL to trigger the workflow.")}
                      className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center hover:bg-primary hover:text-white transition-all"
                    >
                      <Play size={14} className="ml-0.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatusIndicator({ status }: { status: string }) {
  const colors: Record<string, string> = {
    pending: 'bg-text-subtle',
    running: 'bg-status-info animate-pulse',
    paused: 'bg-status-warning',
    completed: 'bg-status-success',
    failed: 'bg-status-error',
  };
  return <div className={`w-2 h-2 rounded-full ${colors[status] || 'bg-text-subtle'}`} title={status} />;
}
