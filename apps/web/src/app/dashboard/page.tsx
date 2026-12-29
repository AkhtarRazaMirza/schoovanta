'use client';

import { apiFetch } from '../lib/api-client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../components/dashboard-sidebar';
import { WorkspaceLoading } from '../components/workspace-loading';
import { PrincipalDashboard } from './principal-dashboard';
import { SchoolOwnerDashboard } from './school-owner-dashboard';
import { SchoolAdministratorDashboard } from './school-administrator-dashboard';
import { AccountantDashboard } from './accountant-dashboard';
import { TeacherDashboard } from './teacher-dashboard';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type CurrentContext = {
  data?: {
    user: { id: string; email: string; fullName: string };
    institution: {
      id: string;
      name: string;
      slug: string;
      status?: 'onboarding_pending' | 'active' | 'restricted' | 'suspended' | 'archived';
      timezone: string;
      currency?: string;
      roles: string[];
      permissions: string[];
    };
  };
  error?: { message?: string };
};

type OnboardingState = {
  institution: {
    id: string;
    name: string;
    slug: string;
    status: string;
    timezone: string;
    locale: string;
    currency: string;
  };
  mySeatStatus: 'pending' | 'active' | 'vacated' | null;
  seats: Array<{ seatNumber: number; status: 'pending' | 'active' | 'vacated' }>;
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
  const [onboarding, setOnboarding] = useState<OnboardingState>();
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
      if (result.data.institution.status === 'onboarding_pending') {
        const obRes = await apiFetch(`${API_URL}/api/v1/institutions/current/onboarding`, {
          credentials: 'include',
          headers: { 'x-institution-slug': result.data.institution.slug },
          cache: 'no-store',
        });
        if (obRes.ok) {
          const obBody = (await obRes.json()) as { data?: OnboardingState };
          if (obBody.data) {
            setOnboarding(obBody.data);
          }
        }
      } else {
        setAcademicSessionName(
          await getActiveAcademicSessionName(
            result.data.institution.slug,
            result.data.institution.permissions,
          ),
        );
      }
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
        if (!response.ok || !result.data || !result.data.institution) {
          sessionStorage.removeItem('schoovanta_institution_slug');
          router.replace('/login');
          return;
        }
        setContext(result.data);
        if (result.data.institution.status === 'onboarding_pending') {
          const obRes = await apiFetch(`${API_URL}/api/v1/institutions/current/onboarding`, {
            credentials: 'include',
            headers: { 'x-institution-slug': slug },
            cache: 'no-store',
          });
          if (obRes.ok && active) {
            const obBody = (await obRes.json()) as { data?: OnboardingState };
            if (obBody.data) {
              setOnboarding(obBody.data);
            }
          }
        } else {
          const activeSessionName = await getActiveAcademicSessionName(
            slug,
            result.data.institution.permissions,
          );
          if (active) setAcademicSessionName(activeSessionName);
        }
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

  if (context.institution.status === 'onboarding_pending') {
    const activeSeats = onboarding?.seats.filter((seat) => seat.status === 'active').length ?? 0;
    const totalSeats = onboarding?.seats.length ?? 2;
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
              <span className="topbar-label">
                {onboarding?.institution.name ?? context.institution.name}
              </span>
              <h1>Institution Onboarding</h1>
            </div>
            <div className="topbar-meta">
              <span className="role-chip">
                {onboarding
                  ? activeSeats + '/' + totalSeats + ' owner seats accepted'
                  : 'Owner-seat status unavailable'}
              </span>
            </div>
          </header>
          <div className="welcome-block">
            <p className="eyebrow">Onboarding in progress</p>
            <h2>Your school workspace is waiting for both owner invitations to be accepted.</h2>
            <p>
              Onboarding details are read-only at this stage. Both distinct School Owners must
              accept their invitations before operational school modules activate.
            </p>
          </div>
          <div className="workspace-notice" aria-label="Read-only institution profile">
            <div style={{ display: 'grid', gap: '12px', width: '100%' }}>
              <p>
                <strong>Institution profile (read-only)</strong>
              </p>
              <p>
                <strong>Institution name:</strong>{' '}
                {onboarding?.institution.name ?? context.institution.name}
              </p>
              <p>
                <strong>Timezone:</strong>{' '}
                {onboarding?.institution.timezone ?? context.institution.timezone}
              </p>
              <p>
                <strong>Locale:</strong> {onboarding?.institution.locale ?? 'Not available'}
              </p>
              <p>
                <strong>Currency:</strong> {onboarding?.institution.currency ?? 'Not available'}
              </p>
              <p>
                <strong>Your owner seat:</strong> {onboarding?.mySeatStatus ?? 'Status unavailable'}
              </p>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (context.institution.roles.includes('school_owner')) {
    return <SchoolOwnerDashboard context={context} onSignOut={signOut} />;
  }

  if (context.institution.roles.includes('principal')) {
    return <PrincipalDashboard context={context} onSignOut={signOut} />;
  }

  if (context.institution.roles.includes('school_administrator')) {
    return <SchoolAdministratorDashboard context={context} onSignOut={signOut} />;
  }

  if (context.institution.roles.includes('accountant')) {
    return <AccountantDashboard context={context} onSignOut={signOut} />;
  }

  if (context.institution.roles.includes('teacher')) {
    return <TeacherDashboard context={context} onSignOut={signOut} />;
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
            [
              'fee_plan.read',
              'fee_ledger.read',
              'fee_ledger.read.limited',
              'fee_charge.post',
              'payment.record',
            ].includes(permission),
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
