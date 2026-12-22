'use client';

import { apiFetch } from '../lib/api-client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../components/dashboard-sidebar';
import { WorkspaceLoading } from '../components/workspace-loading';
import { PrincipalDashboard } from './principal-dashboard';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type CurrentContext = {
  data?: {
    user: { id: string; email: string; fullName: string };
    institution: {
      id: string;
      name: string;
      slug: string;
      timezone: string;
      roles: string[];
      permissions: string[];
    };
  };
  error?: { message?: string };
};

async function getActiveAcademicSessionName(slug: string, permissions: string[]) {
  if (!permissions.includes('academic_session.read')) return '';
  try {
    const response = await apiFetch(`${API_URL}/api/v1/school/academic-sessions`, {
      credentials: 'include',
      headers: { 'x-institution-slug': slug },
      cache: 'no-store',
    });
    if (!response.ok) return '';
    const result = (await response.json()) as { data?: Array<{ name: string; status: string }> };
    const sessions = result.data ?? [];
    return (sessions.find((session) => session.status === 'active') ?? sessions[0])?.name ?? '';
  } catch {
    return '';
  }
}

export default function DashboardPage() {
  const router = useRouter();
  const [context, setContext] = useState<CurrentContext['data']>();
  const [academicSessionName, setAcademicSessionName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadContext() {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/auth/me`, {
        credentials: 'include',
        headers: slug ? { 'x-institution-slug': slug } : undefined,
        cache: 'no-store',
      });
      const result = (await response.json()) as CurrentContext;
      if (!response.ok || !result.data || !result.data.institution) {
        sessionStorage.removeItem('schoovanta_institution_slug');
        router.replace('/login');
        return;
      }
      sessionStorage.setItem('schoovanta_institution_slug', result.data.institution.slug);
      setContext(result.data);
      setAcademicSessionName(
        await getActiveAcademicSessionName(
          result.data.institution.slug,
          result.data.institution.permissions,
        ),
      );
    } catch {
      setError('Unable to connect to the school workspace. Please retry.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) {
      router.replace('/login');
      return () => {
        active = false;
      };
    }
    void apiFetch(`${API_URL}/api/v1/auth/me`, {
      credentials: 'include',
      headers: { 'x-institution-slug': slug },
      cache: 'no-store',
    })
      .then(async (response) => {
        const result = (await response.json()) as CurrentContext;
        if (!active) return;
        if (!response.ok || !result.data) {
          sessionStorage.removeItem('schoovanta_institution_slug');
          router.replace('/login');
          return;
        }
        setContext(result.data);
        const activeSessionName = await getActiveAcademicSessionName(
          slug,
          result.data.institution.permissions,
        );
        if (active) setAcademicSessionName(activeSessionName);
      })
      .catch(() => {
        if (active) setError('Unable to connect to the school workspace. Please retry.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  async function signOut() {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    try {
      await apiFetch(`${API_URL}/api/v1/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: slug ? { 'x-institution-slug': slug } : {},
      });
    } finally {
      sessionStorage.removeItem('schoovanta_institution_slug');
      router.replace('/login');
    }
  }

  if (loading) return <WorkspaceLoading label="Opening your school workspace" />;
  if (error)
    return (
      <main className="dashboard-loading">
        <p>{error}</p>
        <button
          className="secondary-button"
          onClick={() => {
            setLoading(true);
            setError('');
            void loadContext();
          }}
        >
          Retry
        </button>
      </main>
    );
  if (!context) return null;
  if (context.institution.roles.includes('principal')) {
    return <PrincipalDashboard context={context} onSignOut={signOut} />;
  }

  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={context.user}
        institution={context.institution}
        activePath="/dashboard"
        onSignOut={signOut}
      />

      <section id="workspace-main" className="dashboard-main overview-main">
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{context.institution.name}</span>
            <h1>Overview</h1>
          </div>
          <div className="topbar-meta">
            {academicSessionName ? (
              <span className="session-chip">{academicSessionName}</span>
            ) : null}
            <span className="role-chip">
              {context.institution.roles.join(' · ').replaceAll('_', ' ')}
            </span>
          </div>
        </header>
        <div className="welcome-block">
          <p className="eyebrow">Your workspace is ready</p>
          <h2>Welcome, {context.user.fullName.split(' ')[0]}.</h2>
          <p>
            Your school essentials are together in one workspace. The modules available here reflect
            your assigned permissions.
          </p>
        </div>
        <div className="dashboard-grid">
          {context.institution.permissions.some((permission) =>
            ['student.read'].includes(permission),
          ) ? (
            <a className="overview-card" href="/dashboard/students">
              <span className="card-icon">♧</span>
              <p>STUDENT RECORDS</p>
              <h3>Students</h3>
              <span className="card-status">
                Manage student records <span aria-hidden="true">↗</span>
              </span>
            </a>
          ) : null}
          {context.institution.permissions.some((permission) =>
            ['staff.read', 'teacher_assignment.read', 'teacher_assignment.manage'].includes(
              permission,
            ),
          ) ? (
            <a className="overview-card" href="/dashboard/staff">
              <span className="card-icon">♙</span>
              <p>PEOPLE &amp; TEACHING</p>
              <h3>Staff</h3>
              <span className="card-status">
                Manage staff and assignments <span aria-hidden="true">↗</span>
              </span>
            </a>
          ) : null}
          {context.institution.permissions.some((permission) =>
            ['fee_plan.read'].includes(permission),
          ) ? (
            <a className="overview-card" href="/dashboard/fees">
              <span className="card-icon">₹</span>
              <p>FEE MANAGEMENT</p>
              <h3>Fees</h3>
              <span className="card-status">
                Manage plans and payments <span aria-hidden="true">↗</span>
              </span>
            </a>
          ) : null}
          {context.institution.permissions.some((permission) =>
            [
              'attendance.read',
              'attendance.read.limited',
              'attendance.read.assigned_class',
            ].includes(permission),
          ) ? (
            <a className="overview-card" href="/dashboard/attendance">
              <span className="card-icon">◷</span>
              <p>DAILY ATTENDANCE</p>
              <h3>Attendance</h3>
              <span className="card-status">
                Open class registers <span aria-hidden="true">↗</span>
              </span>
            </a>
          ) : null}
        </div>
        <section className="workspace-notice">
          <div>
            <span className="notice-mark">✓</span>
            <div>
              <h3>Secure foundation connected</h3>
              <p>
                Your account, active school membership, role permissions, and session have been
                verified by the server.
              </p>
            </div>
          </div>
          <span className="secure-label">Protected session</span>
        </section>
      </section>
    </main>
  );
}
