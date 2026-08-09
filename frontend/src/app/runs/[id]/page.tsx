'use client';

import React, { useState } from 'react';
import { useSubscription, useMutation } from 'urql';
import { useAuth } from '@/app/providers';
import { useParams, useRouter } from 'next/navigation';
import { 
  ArrowLeft, CheckCircle2, CircleDashed, Loader2, PauseCircle, 
  XCircle, Play, ShieldCheck, TerminalSquare
} from 'lucide-react';
import { format } from 'date-fns';

const RUN_SUBSCRIPTION = `
  subscription MonitorRun($id: uuid!) {
    workflow_runs_by_pk(id: $id) {
      id
      status
      created_at
      finished_at
      workflow {
        name
      }
      step_runs(order_by: { step: { step_order: asc } }) {
        id
        status
        input
        output
        error
        attempt_count
        approved_by
        approved_at
        step {
          step_order
          type
        }
      }
    }
  }
`;

const APPROVE_STEP_MUTATION = `
  mutation ApproveStep($step_run_id: String!) {
    approveStep(step_run_id: $step_run_id) {
      success
      message
      resumed
    }
  }
`;

// Helper component for status icons
const StatusIcon = ({ status }: { status: string }) => {
  switch (status) {
    case 'completed': return <CheckCircle2 className="text-status-success" size={24} />;
    case 'failed': return <XCircle className="text-status-error" size={24} />;
    case 'running': return <Loader2 className="text-status-info animate-spin" size={24} />;
    case 'paused': return <PauseCircle className="text-status-warning animate-pulse" size={24} />;
    case 'pending':
    case 'skipped':
    default: return <CircleDashed className="text-text-subtle" size={24} />;
  }
};

export default function LiveExecutionDashboard() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { currentUser } = useAuth();
  
  const [{ data, fetching, error }] = useSubscription({
    query: RUN_SUBSCRIPTION,
    variables: { id },
  });

  const [, executeApprove] = useMutation(APPROVE_STEP_MUTATION);
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());

  const isViewer = currentUser.role === 'viewer';

  if (fetching && !data) {
    return <div className="p-8 flex items-center justify-center h-full"><Loader2 className="animate-spin text-primary" size={32} /></div>;
  }
  
  if (error) {
    return <div className="p-8 text-status-error">Error: {error.message}</div>;
  }
  
  if (!data?.workflow_runs_by_pk) {
    return <div className="p-8">Run not found</div>;
  }

  const run = data.workflow_runs_by_pk;
  const stepRuns = run.step_runs || [];

  const handleApprove = async (stepRunId: string) => {
    if (isViewer) return; // Enforced via UI but extra check
    setApprovingIds(prev => new Set(prev).add(stepRunId));
    try {
      const result = await executeApprove({ step_run_id: stepRunId });
      if (result.error) {
        alert(`Approval failed: ${result.error.message}`);
      }
    } catch (e) {
      alert('An error occurred during approval');
    } finally {
      setApprovingIds(prev => {
        const next = new Set(prev);
        next.delete(stepRunId);
        return next;
      });
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden animate-fade-in bg-bg-base">
      
      {/* Header */}
      <div className="h-20 border-b border-border-subtle bg-bg-surface flex items-center justify-between px-8 flex-shrink-0 z-10 shadow-md">
        <div className="flex items-center gap-4">
          <button 
            onClick={() => router.push('/')}
            className="w-8 h-8 rounded-full bg-bg-elevated flex items-center justify-center hover:bg-border-strong text-text-subtle hover:text-white transition-colors"
          >
            <ArrowLeft size={16} />
          </button>
          
          <div className="flex flex-col">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">Live Execution</span>
              <div className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-widest ${
                run.status === 'completed' ? 'bg-status-success-bg text-status-success' :
                run.status === 'failed' ? 'bg-status-error-bg text-status-error' :
                run.status === 'paused' ? 'bg-status-warning-bg text-status-warning' :
                'bg-status-info-bg text-status-info'
              }`}>
                {run.status}
              </div>
            </div>
            <h1 className="text-xl font-bold text-white">
              {run.workflow?.name} <span className="text-text-muted font-normal text-sm ml-2 font-mono">#{id.substring(0,8)}</span>
            </h1>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-8 relative">
        <div className="max-w-4xl mx-auto pb-32">
          
          {stepRuns.length === 0 ? (
             <div className="text-center text-text-muted mt-10">No steps executed yet...</div>
          ) : (
            <div className="flex flex-col gap-6">
              {stepRuns.map((stepRun: any, idx: number) => {
                const isPausedGate = stepRun.status === 'paused' && stepRun.step?.type === 'approval_gate';
                
                return (
                  <div key={stepRun.id} className={`glass-panel rounded-xl overflow-hidden animate-slide-up border-l-4 ${
                    stepRun.status === 'completed' ? 'border-status-success' :
                    stepRun.status === 'failed' ? 'border-status-error' :
                    stepRun.status === 'paused' ? 'border-status-warning shadow-[0_0_20px_rgba(245,158,11,0.2)]' :
                    stepRun.status === 'running' ? 'border-status-info' :
                    'border-border-strong'
                  }`}>
                    
                    <div className="p-5 flex items-start gap-4">
                      <div className="mt-1">
                        <StatusIcon status={stepRun.status} />
                      </div>
                      
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-1">
                          <h3 className="font-semibold text-lg text-white">
                            Step {stepRun.step?.step_order}: <span className="uppercase text-sm tracking-wider text-primary">{stepRun.step?.type}</span>
                          </h3>
                          <span className="text-xs font-mono text-text-muted bg-bg-elevated px-2 py-1 rounded">
                            Attempt {stepRun.attempt_count}
                          </span>
                        </div>
                        
                        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                          {/* Input Section */}
                          <div className="bg-bg-base border border-border-subtle rounded-lg p-3">
                            <div className="flex items-center gap-1.5 text-xs text-text-subtle font-semibold uppercase mb-2">
                              <TerminalSquare size={14} /> Input
                            </div>
                            <pre className="text-xs text-text-muted font-mono whitespace-pre-wrap overflow-x-auto max-h-40 scrollbar-hide">
                              {JSON.stringify(stepRun.input, null, 2) || 'null'}
                            </pre>
                          </div>
                          
                          {/* Output/Error Section */}
                          <div className={`bg-bg-base border rounded-lg p-3 ${stepRun.error ? 'border-status-error/50 bg-status-error-bg/30' : 'border-border-subtle'}`}>
                            <div className="flex items-center gap-1.5 text-xs text-text-subtle font-semibold uppercase mb-2">
                              {stepRun.error ? <XCircle size={14} className="text-status-error" /> : <CheckCircle2 size={14} />} 
                              {stepRun.error ? 'Error' : 'Output'}
                            </div>
                            <pre className={`text-xs font-mono whitespace-pre-wrap overflow-x-auto max-h-40 scrollbar-hide ${stepRun.error ? 'text-status-error' : 'text-text-muted'}`}>
                              {stepRun.error ? stepRun.error : JSON.stringify(stepRun.output, null, 2) || (stepRun.status === 'running' ? 'Waiting for output...' : 'null')}
                            </pre>
                          </div>
                        </div>

                        {/* Approval Module (Appears seamlessly when paused) */}
                        {isPausedGate && (
                          <div className="mt-6 bg-status-warning-bg/30 border border-status-warning/40 rounded-lg p-5 flex items-center justify-between animate-fade-in">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-full bg-status-warning/20 flex items-center justify-center text-status-warning">
                                <ShieldCheck size={20} />
                              </div>
                              <div>
                                <h4 className="font-semibold text-status-warning text-lg mb-0.5">Approval Required</h4>
                                <p className="text-sm text-text-muted">An Owner or Editor must approve this step before the workflow can resume.</p>
                              </div>
                            </div>
                            
                            {/* Role-Based UI: Hide approve button from viewers */}
                            {!isViewer ? (
                              <button 
                                onClick={() => handleApprove(stepRun.id)}
                                disabled={approvingIds.has(stepRun.id)}
                                className="flex items-center gap-2 bg-status-warning hover:bg-yellow-500 text-black px-6 py-2.5 rounded-lg font-bold transition-all shadow-lg shadow-status-warning/20 disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {approvingIds.has(stepRun.id) ? (
                                  <><Loader2 size={18} className="animate-spin" /> Approving...</>
                                ) : (
                                  <><CheckCircle2 size={18} /> Approve Step</>
                                )}
                              </button>
                            ) : (
                              <div className="text-sm font-medium text-status-warning/80 bg-status-warning/10 px-4 py-2 rounded-lg border border-status-warning/20">
                                Viewers cannot approve steps.
                              </div>
                            )}
                          </div>
                        )}
                        
                        {/* Show who approved it */}
                        {stepRun.approved_by && (
                          <div className="mt-3 text-xs text-text-subtle flex items-center gap-1.5">
                            <ShieldCheck size={14} className="text-status-success" />
                            Approved by <span className="text-white font-mono">{stepRun.approved_by?.substring(0,8) ?? 'unknown'}</span>{stepRun.approved_at ? ` at ${format(new Date(stepRun.approved_at), 'HH:mm:ss')}` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
