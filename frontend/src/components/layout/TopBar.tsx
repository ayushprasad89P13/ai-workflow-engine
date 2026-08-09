'use client';

import React from 'react';
import { useAuth, MOCK_USERS } from '@/app/providers';
import { QuotaBar } from './QuotaBar';
import { Settings, Workflow } from 'lucide-react';
import Link from 'next/link';

export function TopBar() {
  const { userId, setUserId, currentUser } = useAuth();

  return (
    <header className="h-16 flex-shrink-0 border-b border-border-subtle bg-bg-surface/80 backdrop-blur-md flex items-center justify-between px-6 sticky top-0 z-50">
      
      {/* Brand / Logo */}
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-accent flex items-center justify-center shadow-lg shadow-primary/20">
          <Workflow size={18} className="text-white" />
        </div>
        <Link href="/" className="font-semibold text-lg tracking-tight text-text-main hover:text-white transition-colors">
          AgentFlow <span className="text-primary font-bold">OS</span>
        </Link>
      </div>

      {/* Center - Quota Bar */}
      <div className="flex-1 max-w-md mx-8 hidden md:block">
        <QuotaBar />
      </div>

      {/* Right - Role Switcher (Mock Auth) */}
      <div className="flex items-center gap-4">
        
        <div className="flex flex-col items-end mr-2">
          <span className="text-xs text-text-muted font-medium uppercase tracking-wider">Simulating Role</span>
          <select 
            className="text-sm bg-transparent font-medium text-text-main border-none outline-none cursor-pointer focus:ring-0 text-right appearance-none hover:text-accent transition-colors"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
          >
            {MOCK_USERS.map((user) => (
              <option key={user.id} value={user.id} className="bg-bg-elevated">
                {user.name}
              </option>
            ))}
          </select>
        </div>
        
        <div className="w-9 h-9 rounded-full bg-bg-elevated border border-border-subtle flex items-center justify-center cursor-pointer hover:border-accent hover:text-accent transition-all duration-200 group">
          <Settings size={18} className="text-text-subtle group-hover:text-accent group-hover:rotate-45 transition-all duration-300" />
        </div>
        
        <div className="w-9 h-9 rounded-full bg-gradient-to-r from-purple-500 to-indigo-500 flex items-center justify-center text-white font-bold text-sm shadow-md cursor-pointer border-2 border-transparent hover:border-white transition-all">
          {currentUser.name.charAt(0)}
        </div>
      </div>
      
    </header>
  );
}
