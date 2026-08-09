'use client';

import React, { useEffect } from 'react';
import { useQuery } from 'urql';
import { useAuth } from '@/app/providers';

const ORG_QUOTA_QUERY = `
  query GetOrgQuota($org_id: uuid!) {
    organizations_by_pk(id: $org_id) {
      id
      name
      quota_used
      quota_limit
    }
  }
`;

export function QuotaBar() {
  const { orgId } = useAuth();
  
  const [{ data, fetching, error }, reexecuteQuery] = useQuery({
    query: ORG_QUOTA_QUERY,
    variables: { org_id: orgId },
    requestPolicy: 'cache-and-network',
  });

  useEffect(() => {
    const interval = setInterval(() => {
      reexecuteQuery({ requestPolicy: 'network-only' });
    }, 5000);
    return () => clearInterval(interval);
  }, [reexecuteQuery]);

  if (fetching && !data) {
    return <div className="h-2 bg-bg-elevated rounded-full w-full animate-pulse-slow"></div>;
  }

  if (error || !data?.organizations_by_pk) {
    return <div className="text-xs text-status-error">Failed to load quota</div>;
  }

  const { quota_used, quota_limit } = data.organizations_by_pk;
  const percentage = Math.min(100, Math.max(0, (quota_used / quota_limit) * 100));
  
  // Determine color based on usage threshold
  let barColorClass = 'bg-primary';
  let textColorClass = 'text-text-muted';
  
  if (percentage >= 90) {
    barColorClass = 'bg-status-error shadow-[0_0_10px_rgba(239,68,68,0.5)]';
    textColorClass = 'text-status-error font-medium';
  } else if (percentage >= 75) {
    barColorClass = 'bg-status-warning shadow-[0_0_10px_rgba(245,158,11,0.3)]';
    textColorClass = 'text-status-warning';
  }

  return (
    <div className="flex flex-col gap-1.5 w-full animate-fade-in group">
      <div className="flex items-center justify-between text-xs">
        <span className="text-text-subtle font-medium group-hover:text-text-muted transition-colors">
          Monthly Workflow Runs
        </span>
        <span className={`${textColorClass} tabular-nums transition-colors`}>
          {quota_used} / {quota_limit}
        </span>
      </div>
      <div className="h-1.5 w-full bg-bg-elevated rounded-full overflow-hidden border border-border-subtle/50">
        <div 
          className={`h-full ${barColorClass} transition-all duration-1000 ease-out`}
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  );
}
