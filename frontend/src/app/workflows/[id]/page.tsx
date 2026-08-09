'use client';

import React, { useState, useCallback } from 'react';
import { useQuery, useMutation } from 'urql';
import { useAuth } from '@/app/providers';
import { useParams, useRouter } from 'next/navigation';
import { 
  ArrowLeft, BrainCircuit, Database, Globe, Bell, 
  Split, ShieldCheck, Plus, Save, Trash2, 
  Play, Workflow, ChevronUp, ChevronDown, Link2, Copy, Check
} from 'lucide-react';

const GET_WORKFLOW = `
  query GetWorkflowWithSteps($id: uuid!) {
    workflows_by_pk(id: $id) {
      id
      name
      is_active
      steps(order_by: { step_order: asc }) {
        id
        step_order
        type
        config
      }
      triggers(where: { type: { _eq: "webhook" } }) {
        id
        config
      }
    }
  }
`;

const UPDATE_WORKFLOW_NAME = `
  mutation UpdateWorkflowName($id: uuid!, $name: String!) {
    update_workflows_by_pk(pk_columns: { id: $id }, _set: { name: $name }) {
      id
      name
    }
  }
`;

const REORDER_STEP = `
  mutation ReorderStep($id: uuid!, $step_order: Int!) {
    update_workflow_steps_by_pk(pk_columns: { id: $id }, _set: { step_order: $step_order }) {
      id
      step_order
    }
  }
`;

// Map step types to icons and labels
const STEP_META: Record<string, { label: string; icon: React.FC<any>; color: string; desc: string }> = {
  llm_call: { label: 'LLM Call', icon: BrainCircuit, color: 'text-purple-400 bg-purple-400/10', desc: 'Generate text via Groq SDK' },
  http_request: { label: 'HTTP Request', icon: Globe, color: 'text-blue-400 bg-blue-400/10', desc: 'Call external REST APIs' },
  conditional_branch: { label: 'Condition', icon: Split, color: 'text-orange-400 bg-orange-400/10', desc: 'Branch based on logic' },
  db_write: { label: 'DB Write', icon: Database, color: 'text-red-400 bg-red-400/10', desc: 'Execute GraphQL mutations' },
  notify: { label: 'Notification', icon: Bell, color: 'text-yellow-400 bg-yellow-400/10', desc: 'Send Slack/Email/SMS' },
  approval_gate: { label: 'Approval Gate', icon: ShieldCheck, color: 'text-green-400 bg-green-400/10', desc: 'Pause for human review' },
};

const RESTRICTED_STEP_TYPES = ['db_write', 'notify', 'approval_gate'];

export default function WorkflowBuilder() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { currentUser } = useAuth();
  
  const [{ data, fetching, error }, reexecuteQuery] = useQuery({
    query: GET_WORKFLOW,
    variables: { id },
    requestPolicy: 'cache-and-network',
  });

  const [, updateName] = useMutation(UPDATE_WORKFLOW_NAME);
  const [, reorderStep] = useMutation(REORDER_STEP);

  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const isOwner = currentUser.role === 'owner';
  const isViewer = currentUser.role === 'viewer';

  if (fetching && !data) return <div className="p-8"><div className="h-2 bg-bg-elevated rounded-full w-1/4 animate-pulse-slow"></div></div>;
  if (error) return <div className="p-8 text-status-error">Error: {error.message}</div>;
  if (!data?.workflows_by_pk) return <div className="p-8">Workflow not found</div>;

  const workflow = data.workflows_by_pk;
  const steps = workflow?.steps ?? [];

  // Generate webhook URL for this workflow
  const webhookUrl = typeof window !== 'undefined' 
    ? `${window.location.origin.replace(':3000', ':3500')}/v1/webhook-trigger`
    : 'http://localhost:3500/v1/webhook-trigger';

  const handleNameSave = async () => {
    if (nameInput.trim() && nameInput !== workflow.name) {
      await updateName({ id, name: nameInput.trim() });
    }
    setIsEditingName(false);
  };

  const handleMoveStep = async (stepId: string, currentOrder: number, direction: 'up' | 'down') => {
    const targetOrder = direction === 'up' ? currentOrder - 1 : currentOrder + 1;
    const swapStep = steps.find((s: any) => s.step_order === targetOrder);
    if (!swapStep) return;

    // Swap: set current to temp (-1), set target to current, set temp to target
    await reorderStep({ id: stepId, step_order: -1 });
    await reorderStep({ id: swapStep.id, step_order: currentOrder });
    await reorderStep({ id: stepId, step_order: targetOrder });
    reexecuteQuery({ requestPolicy: 'network-only' });
  };

  const handleCopyWebhook = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  return (
    <div className="flex flex-col h-full overflow-hidden animate-fade-in">
      {/* Builder Header */}
      <div className="h-20 border-b border-border-subtle bg-bg-surface flex items-center justify-between px-8 flex-shrink-0 z-10 shadow-md">
        <div className="flex items-center gap-4">
          <button 
            onClick={() => router.push('/')}
            className="w-8 h-8 rounded-full bg-bg-elevated flex items-center justify-center hover:bg-border-strong text-text-subtle hover:text-white transition-colors"
          >
            <ArrowLeft size={16} />
          </button>
          
          <div className="flex flex-col">
            <span className="text-xs font-semibold uppercase tracking-wider text-primary mb-0.5">Workflow Builder</span>
            {isEditingName ? (
              <input
                autoFocus
                className="bg-bg-elevated text-white px-2 py-1 rounded border border-primary focus:outline-none"
                value={nameInput}
                onChange={e => setNameInput(e.target.value)}
                onBlur={handleNameSave}
                onKeyDown={e => e.key === 'Enter' && handleNameSave()}
              />
            ) : (
              <h1 
                className="text-2xl font-bold text-white cursor-pointer hover:text-accent transition-colors"
                onClick={() => {
                  if (!isViewer) {
                    setNameInput(workflow?.name ?? '');
                    setIsEditingName(true);
                  }
                }}
              >
                {workflow?.name ?? 'Untitled Workflow'}
              </h1>
            )}
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          <div className="text-sm font-medium text-text-muted flex items-center gap-2 bg-bg-elevated px-3 py-1.5 rounded-full border border-border-subtle">
            <ShieldCheck size={14} className={isOwner ? 'text-status-success' : 'text-status-warning'} />
            Role: <span className="text-white capitalize">{currentUser.role}</span>
          </div>
          
          {!isViewer && (
            <button 
              onClick={() => alert("Workflow saved successfully!")}
              className="flex items-center gap-2 bg-bg-elevated hover:bg-border-strong text-white px-4 py-2 rounded-lg font-medium transition-colors border border-border-subtle"
            >
              <Save size={16} />
              <span>Save Changes</span>
            </button>
          )}
        </div>
      </div>

      {/* Builder Canvas */}
      <div className="flex-1 overflow-y-auto bg-bg-base p-8 relative">
        <div className="max-w-3xl mx-auto pb-32">

          {/* Webhook URL Panel */}
          {!isViewer && (
            <div className="mb-8 glass-panel rounded-xl p-4 flex items-center justify-between gap-4 animate-fade-in">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-accent/10 flex items-center justify-center flex-shrink-0">
                  <Link2 size={18} className="text-accent" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-text-subtle uppercase tracking-wider mb-0.5">Webhook Trigger URL</div>
                  <code className="text-sm text-text-muted font-mono truncate block max-w-[400px]">{webhookUrl}</code>
                </div>
              </div>
              <button 
                onClick={handleCopyWebhook}
                className="flex items-center gap-1.5 text-sm font-medium bg-bg-elevated hover:bg-border-strong text-text-muted hover:text-white px-3 py-1.5 rounded-lg transition-colors border border-border-subtle flex-shrink-0"
              >
                {copiedWebhook ? <><Check size={14} className="text-status-success" /> Copied!</> : <><Copy size={14} /> Copy</>}
              </button>
            </div>
          )}
          
          {/* Start Node */}
          <div className="w-16 h-16 rounded-full bg-border-strong border-4 border-bg-base flex items-center justify-center mx-auto z-10 relative mb-2 shadow-lg">
            <Play size={20} className="text-white ml-1" />
          </div>
          
          {/* Connecting Line */}
          {steps.length > 0 && (
            <div className="w-1 h-8 bg-border-strong mx-auto" />
          )}

          {/* Steps List */}
          <div className="flex flex-col gap-0 items-center w-full">
            {steps.map((step: any, index: number) => {
              const meta = STEP_META[step?.type];
              const Icon = meta?.icon || Workflow;
              const isFirst = index === 0;
              const isLast = index === steps.length - 1;
              
              return (
                <React.Fragment key={step?.id ?? index}>
                  <div className="w-full glass-panel rounded-xl p-4 flex gap-4 group relative animate-slide-up" style={{ animationDelay: `${index * 0.05}s` }}>
                    
                    {/* Reorder Buttons (replaces drag handle) */}
                    {!isViewer && (
                      <div className="flex flex-col items-center justify-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity absolute -left-10 top-1/2 -translate-y-1/2">
                        <button 
                          disabled={isFirst}
                          onClick={() => handleMoveStep(step.id, step.step_order, 'up')}
                          className={`p-0.5 rounded transition-colors ${isFirst ? 'text-text-subtle/30 cursor-not-allowed' : 'text-text-subtle hover:text-white hover:bg-bg-elevated'}`}
                          title="Move up"
                        >
                          <ChevronUp size={16} />
                        </button>
                        <button 
                          disabled={isLast}
                          onClick={() => handleMoveStep(step.id, step.step_order, 'down')}
                          className={`p-0.5 rounded transition-colors ${isLast ? 'text-text-subtle/30 cursor-not-allowed' : 'text-text-subtle hover:text-white hover:bg-bg-elevated'}`}
                          title="Move down"
                        >
                          <ChevronDown size={16} />
                        </button>
                      </div>
                    )}
                    
                    {/* Icon */}
                    <div className={`w-12 h-12 rounded-lg ${meta?.color || 'bg-bg-elevated'} flex items-center justify-center flex-shrink-0 border border-white/5`}>
                      <Icon size={24} />
                    </div>
                    
                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-start mb-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono text-text-muted bg-bg-elevated px-1.5 py-0.5 rounded border border-border-subtle">
                            Step {step?.step_order ?? '?'}
                          </span>
                          <h3 className="font-semibold text-white">{meta?.label || step?.type || 'Unknown'}</h3>
                        </div>
                        
                        {!isViewer && (
                          <button 
                            onClick={() => alert("Deleting steps is disabled in this demo.")}
                            className="text-text-subtle hover:text-status-error opacity-0 group-hover:opacity-100 transition-all p-1"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                      
                      <div className="text-sm text-text-muted bg-bg-base p-2.5 rounded-lg border border-border-subtle mt-2 font-mono whitespace-pre-wrap max-h-32 overflow-hidden text-ellipsis">
                        {JSON.stringify(step?.config ?? {}, null, 2)}
                      </div>
                    </div>
                  </div>
                  
                  {/* Connecting Line */}
                  <div className="w-1 h-8 bg-border-strong my-0" />
                </React.Fragment>
              );
            })}

            {/* Add Node Button */}
            {!isViewer && (
              <div className="relative z-20">
                <button 
                  onClick={() => setShowAddMenu(!showAddMenu)}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all duration-300 shadow-xl border-4 border-bg-base relative z-10 ${showAddMenu ? 'bg-status-error rotate-45' : 'bg-primary hover:bg-primary-hover hover:scale-110'}`}
                >
                  <Plus size={24} className="text-white" />
                </button>
                
                {/* Step Type Menu */}
                {showAddMenu && (
                  <div className="absolute bottom-16 left-1/2 -translate-x-1/2 w-64 glass-panel rounded-xl shadow-2xl p-2 animate-slide-up origin-bottom flex flex-col gap-1 border border-primary/20">
                    <div className="px-3 py-2 text-xs font-semibold text-text-subtle uppercase tracking-wider border-b border-border-subtle/50 mb-1">
                      Add New Step
                    </div>
                    
                    {Object.entries(STEP_META).map(([type, meta]) => {
                      const requiresOwner = RESTRICTED_STEP_TYPES.includes(type);
                      const isDisabled = requiresOwner && !isOwner;
                      const TypeIcon = meta.icon;
                      
                      return (
                        <button
                          key={type}
                          disabled={isDisabled}
                          className={`flex items-start gap-3 w-full p-2.5 rounded-lg text-left transition-colors ${isDisabled ? 'opacity-50 cursor-not-allowed bg-bg-base/50' : 'hover:bg-bg-elevated hover:text-white group'}`}
                          title={isDisabled ? 'Only Owners can create this step type (Layer 2 Security)' : ''}
                        >
                          <div className={`w-8 h-8 rounded-md flex items-center justify-center flex-shrink-0 ${meta.color} ${isDisabled ? 'grayscale opacity-50' : ''}`}>
                            <TypeIcon size={16} />
                          </div>
                          <div className="flex flex-col">
                            <span className={`text-sm font-medium ${isDisabled ? 'text-text-muted' : 'text-text-main group-hover:text-white'}`}>
                              {meta.label}
                            </span>
                            <span className="text-[10px] text-text-subtle leading-tight mt-0.5">
                              {meta.desc}
                            </span>
                          </div>
                          {isDisabled && (
                            <ShieldCheck size={14} className="text-status-warning absolute right-4 top-1/2 -translate-y-1/2 opacity-70" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            
          </div>
        </div>
      </div>
    </div>
  );
}
