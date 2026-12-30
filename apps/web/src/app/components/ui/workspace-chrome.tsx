'use client';

import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

type WorkspaceHeaderProps = {
  institutionName: string;
  title: string;
  subtitle?: string;
  sessionName?: string | null;
  roleLabel?: string | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  actions?: ReactNode;
};

export function WorkspaceHeader({
  institutionName,
  title,
  subtitle,
  sessionName,
  roleLabel,
  onRefresh,
  refreshing = false,
  actions,
}: WorkspaceHeaderProps) {
  return (
    <header className="dashboard-topbar sv-topbar">
      <div className="sv-topbar-title">
        <span className="topbar-label">{institutionName}</span>
        <h1>{title}</h1>
        {subtitle ? <p className="sv-topbar-subtitle">{subtitle}</p> : null}
      </div>
      <div className="topbar-meta sv-topbar-meta">
        {sessionName ? <span className="session-chip">{sessionName}</span> : null}
        {roleLabel ? <span className="role-chip">{roleLabel}</span> : null}
        {onRefresh ? (
          <button
            type="button"
            className="sv-refresh-btn"
            onClick={onRefresh}
            disabled={refreshing}
          >
            <RefreshCw
              size={14}
              strokeWidth={1.9}
              className={refreshing ? 'sv-spin' : undefined}
              aria-hidden="true"
            />
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        ) : null}
        {actions}
      </div>
    </header>
  );
}

export function WorkspaceFooter({ note = 'School operations, made clearer.' }: { note?: string }) {
  return (
    <footer className="sv-workspace-footer">
      <span>Schoovanta</span>
      <span>{note}</span>
    </footer>
  );
}
