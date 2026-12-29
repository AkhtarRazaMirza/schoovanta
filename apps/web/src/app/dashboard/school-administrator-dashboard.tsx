'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api-client';
import { DashboardSidebar } from '../components/dashboard-sidebar';
import styles from './school-administrator-dashboard.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type AdministratorContext = {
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
type Overview = {
  generatedAt: string;
  academicSession: { id: string; name: string; startsOn: string; endsOn: string } | null;
  students: { total: number } | null;
  staff: { active: number } | null;
  academics: { classes: number; sections: number | null } | null;
  attendance: {
    roster: number;
    present: number;
    absent: number;
    leave: number;
    excused: number;
    unmarked: number;
    registers: { total: number; submitted: number; draft: number; reopened: number };
  } | null;
  fees: { activePlans: number; access: 'plan_only' | 'limited_ledger' } | null;
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    actorName: string | null;
    createdAt: string;
  }> | null;
};

function formatDate(timeZone: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timeZone || 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}
function formatTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timeZone || 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}
function activityLabel(action: string) {
  const labels: Record<string, string> = {
    'student.admit': 'Student admitted',
    'student.update': 'Student record updated',
    'student.promote': 'Student promoted',
    'student.withdraw': 'Student withdrawn',
    'student.transfer.approved': 'Student transfer approved',
    'staff.create': 'Staff member added',
    'staff.update': 'Staff record updated',
    'staff.archive': 'Staff member archived',
    'people.staff.invited': 'Staff invitation sent',
    'people.staff.invitation_revoked': 'Staff invitation revoked',
    'attendance.session.submit': 'Attendance register submitted',
    'attendance.session.reopen': 'Attendance register reopened',
    'attendance.session.cancelled': 'Attendance register cancelled',
    'fees.charge.created': 'Fee charge created',
    'fees.payment.recorded': 'Fee payment recorded',
    'academic_session.created': 'Academic session created',
    'academic_session.updated': 'Academic session updated',
    'class.created': 'Class created',
    'class.updated': 'Class updated',
  };
  return labels[action] ?? action.replaceAll('.', ' ').replaceAll('_', ' ');
}

export function SchoolAdministratorDashboard({
  context,
  onSignOut,
}: {
  context: AdministratorContext;
  onSignOut: () => void;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const permissions = context.institution.permissions;
  const can = (permission: string) => permissions.includes(permission);
  const loadOverview = useCallback(
    async (quiet = false) => {
      if (quiet) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const response = await apiFetch(
          `${API_URL}/api/v1/school-administrator/dashboard/overview`,
          {
            credentials: 'include',
            headers: { 'x-institution-slug': context.institution.slug },
            cache: 'no-store',
          },
        );
        const body = (await response.json()) as { data?: Overview; error?: { message?: string } };
        if (!response.ok || !body.data)
          throw new Error(body.error?.message ?? 'Overview data could not be loaded.');
        setOverview(body.data);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to load the school overview.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [context.institution.slug],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadOverview(), 0);
    return () => window.clearTimeout(timer);
  }, [loadOverview]);

  const attendanceRate = useMemo(() => {
    if (!overview?.attendance || overview.attendance.roster === 0) return 0;
    return Math.round((overview.attendance.present / overview.attendance.roster) * 100);
  }, [overview]);

  const metrics = [
    can('student.read') && overview?.students
      ? {
          label: 'Enrolled students',
          value: overview.students.total.toLocaleString('en-IN'),
          detail: 'Active in this academic session',
          icon: '♧',
          href: '/dashboard/students',
          tone: 'blue',
        }
      : null,
    can('staff.read') && overview?.staff
      ? {
          label: 'Active staff',
          value: overview.staff.active.toLocaleString('en-IN'),
          detail: 'Currently on the school roster',
          icon: '♙',
          href: '/dashboard/staff',
          tone: 'violet',
        }
      : null,
    can('class_section.read') && overview?.academics
      ? {
          label: 'Classes & sections',
          value: overview.academics.classes.toLocaleString('en-IN'),
          detail:
            overview.academics.sections === null
              ? 'Sections not available'
              : `${overview.academics.sections} active section groups`,
          icon: '▦',
          href: '/dashboard/academics',
          tone: 'amber',
        }
      : null,
    can('fee_plan.read') && overview?.fees
      ? {
          label: 'Active fee plans',
          value: overview.fees.activePlans.toLocaleString('en-IN'),
          detail:
            overview.fees.access === 'limited_ledger'
              ? 'Plan overview · limited ledger access'
              : 'Plan overview only',
          icon: '₹',
          href: '/dashboard/fees',
          tone: 'green',
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <main className={`dashboard-page ${styles.page}`}>
      <DashboardSidebar
        user={context.user}
        institution={context.institution}
        activePath="/dashboard"
        onSignOut={onSignOut}
      />
      <section id="workspace-main" className={`dashboard-main overview-main ${styles.main}`}>
        <header className={styles.header}>
          <div>
            <span className={styles.kicker}>{context.institution.name}</span>
            <h1>Administration overview</h1>
            <p>{formatDate(context.institution.timezone)}</p>
          </div>
          <div className={styles.headerActions}>
            {overview?.academicSession ? (
              <span className={styles.session}>{overview.academicSession.name}</span>
            ) : null}
            <span className={styles.role}>School administrator</span>
            <button
              type="button"
              className={styles.refresh}
              onClick={() => void loadOverview(true)}
              disabled={refreshing}
            >
              <span aria-hidden="true">↻</span> {refreshing ? 'Refreshing' : 'Refresh'}
            </button>
          </div>
        </header>

        <div className={styles.intro}>
          <div>
            <p className={styles.eyebrow}>SCHOOL OPERATIONS</p>
            <h2>
              Good{' '}
              {new Date().getHours() < 12
                ? 'morning'
                : new Date().getHours() < 17
                  ? 'afternoon'
                  : 'evening'}
              , {context.user.fullName.split(' ')[0]}.
            </h2>
            <p>
              A clear view of the areas you’re authorised to oversee. Figures are scoped to this
              school.
            </p>
          </div>
          <div className={styles.liveMark}>
            <span /> Live workspace data
          </div>
        </div>

        {error ? (
          <div className={styles.error} role="alert">
            <span>{error}</span>
            <button onClick={() => void loadOverview()}>Try again</button>
          </div>
        ) : null}
        {loading ? (
          <div className={styles.loading}>
            <span className={styles.spinner} /> Gathering your school overview…
          </div>
        ) : null}

        {!loading && overview ? (
          <>
            <section className={styles.metrics} aria-label="School metrics">
              {metrics.map((metric) => (
                <a
                  className={`${styles.metric} ${styles[metric.tone]}`}
                  href={metric.href}
                  key={metric.label}
                >
                  <div className={styles.metricTop}>
                    <span className={styles.metricIcon}>{metric.icon}</span>
                    <span className={styles.metricArrow}>↗</span>
                  </div>
                  <span className={styles.metricLabel}>{metric.label}</span>
                  <strong>{metric.value}</strong>
                  <span className={styles.metricDetail}>{metric.detail}</span>
                </a>
              ))}
            </section>

            <div className={styles.contentGrid}>
              {can('attendance.read.limited') && overview.attendance ? (
                <section className={styles.panel}>
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.panelEyebrow}>TODAY’S PULSE</p>
                      <h3>Attendance monitoring</h3>
                    </div>
                    <a href="/dashboard/attendance">
                      Open attendance <span>↗</span>
                    </a>
                  </div>
                  <div className={styles.attendanceHero}>
                    <div>
                      <strong>{attendanceRate}%</strong>
                      <span>Present today</span>
                    </div>
                    <div
                      className={styles.attendanceTrack}
                      role="img"
                      aria-label={`${attendanceRate}% of the active roster marked present`}
                    >
                      <span style={{ width: `${Math.min(100, attendanceRate)}%` }} />
                    </div>
                    <p>
                      {overview.attendance.present.toLocaleString('en-IN')} of{' '}
                      {overview.attendance.roster.toLocaleString('en-IN')} students marked present
                    </p>
                  </div>
                  <div className={styles.attendanceStats}>
                    <div>
                      <span className={styles.dotPresent} /> <span>Present</span>
                      <strong>{overview.attendance.present}</strong>
                    </div>
                    <div>
                      <span className={styles.dotAbsent} /> <span>Absent</span>
                      <strong>{overview.attendance.absent}</strong>
                    </div>
                    <div>
                      <span className={styles.dotLeave} /> <span>Leave / excused</span>
                      <strong>{overview.attendance.leave + overview.attendance.excused}</strong>
                    </div>
                    <div>
                      <span className={styles.dotPending} /> <span>Unmarked</span>
                      <strong>{overview.attendance.unmarked}</strong>
                    </div>
                  </div>
                  <div className={styles.registerFooter}>
                    <span>Registers submitted</span>
                    <strong>
                      {overview.attendance.registers.submitted}{' '}
                      <small>/ {overview.attendance.registers.total}</small>
                    </strong>
                    <span className={styles.registerPending}>
                      {overview.attendance.registers.draft} pending
                    </span>
                  </div>
                </section>
              ) : null}

              {can('audit.read') && overview.recentActivity ? (
                <section className={styles.panel}>
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.panelEyebrow}>SCHOOL RECORD</p>
                      <h3>Recent activity</h3>
                    </div>
                    <span className={styles.activityCount}>
                      {overview.recentActivity.length} updates
                    </span>
                  </div>
                  {overview.recentActivity.length ? (
                    <ol className={styles.activityList}>
                      {overview.recentActivity.map((item) => (
                        <li key={item.id}>
                          <span className={styles.activityDot} />
                          <div>
                            <strong>{activityLabel(item.action)}</strong>
                            <span>
                              {item.actorName ?? 'School workspace'} ·{' '}
                              {item.resourceType.replaceAll('_', ' ')}
                            </span>
                          </div>
                          <time dateTime={item.createdAt}>
                            {formatTime(item.createdAt, context.institution.timezone)}
                          </time>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <div className={styles.empty}>
                      No recent school activity has been recorded yet.
                    </div>
                  )}
                </section>
              ) : null}
            </div>

            <footer className={styles.footer}>
              <span>
                Data refreshed {formatTime(overview.generatedAt, context.institution.timezone)}
              </span>
              <span>Only metrics allowed by your role permissions are shown.</span>
            </footer>
          </>
        ) : null}
      </section>
    </main>
  );
}
