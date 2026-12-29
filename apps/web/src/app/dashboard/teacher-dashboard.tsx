'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api-client';
import { DashboardSidebar } from '../components/dashboard-sidebar';
import { useTheme } from '../components/theme-provider';
import base from './principal-dashboard.module.css';
import styles from './teacher-dashboard.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
type TeacherContext = {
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
type ApiEnvelope<T> = { data?: T; error?: { message?: string } };
type AcademicSession = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: string;
};
type ClassOffering = {
  id: string;
  name: string;
  offeringId: string | null;
  sectionsEnabled: boolean;
  academicSessionId: string;
};
type AttendanceSession = {
  id: string;
  className: string;
  sectionLabel: string | null;
  attendanceDate: string;
  status: 'draft' | 'submitted' | 'reopened' | 'cancelled';
  summary?: {
    total: number;
    present: number;
    absent: number;
    leave?: number;
    excused?: number;
    halfDay?: number;
  };
};
type MonthlyReport = { month: string; summary: Array<{ status: string; count: number }> };

async function request<T>(path: string, slug: string): Promise<T> {
  const response = await apiFetch(`${API_URL}/api/v1/${path}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'x-institution-slug': slug },
  });
  const result = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || result.data === undefined)
    throw new Error(result.error?.message ?? 'Unable to load your teaching workspace.');
  return result.data;
}

function localDate(timeZone: string, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get('year')}-${values.get('month')}-${values.get('day')}`;
}
function formatToday(timeZone: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timeZone || 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

export function TeacherDashboard({
  context,
  onSignOut,
}: {
  context: TeacherContext;
  onSignOut: () => Promise<void>;
}) {
  const { theme } = useTheme();
  const permissions = context.institution.permissions;
  const canMark = permissions.includes('attendance.mark.assigned_class');
  const canReadAttendance = permissions.includes('attendance.read.assigned_class');
  const canReadReport = permissions.includes('report.attendance.read.assigned_class');
  const [session, setSession] = useState<AcademicSession | null>(null);
  const [classes, setClasses] = useState<ClassOffering[]>([]);
  const [registers, setRegisters] = useState<AttendanceSession[]>([]);
  const [monthly, setMonthly] = useState<MonthlyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadOverview = useCallback(
    async (quiet = false) => {
      const slug = sessionStorage.getItem('schoovanta_institution_slug');
      if (!slug) {
        setError('Your school workspace could not be identified. Sign in again to continue.');
        setLoading(false);
        return;
      }
      if (quiet) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const today = localDate(context.institution.timezone);
        const [sessions, todayRegisters] = await Promise.all([
          request<AcademicSession[]>('attendance/academic-sessions', slug),
          canReadAttendance
            ? request<AttendanceSession[]>(`attendance/sessions?date=${today}`, slug)
            : Promise.resolve([]),
        ]);
        const active = sessions.find((item) => item.status === 'active') ?? sessions[0] ?? null;
        setSession(active);
        setRegisters(todayRegisters);
        const [classRows, report] = await Promise.all([
          canMark && active
            ? request<ClassOffering[]>(
                `attendance/available-classes?academicSessionId=${encodeURIComponent(active.id)}&date=${today}`,
                slug,
              )
            : Promise.resolve([]),
          canReadReport && active
            ? request<MonthlyReport>(
                `attendance/reports/monthly?academicSessionId=${encodeURIComponent(active.id)}&month=${today.slice(0, 7)}`,
                slug,
              )
            : Promise.resolve(null),
        ]);
        setClasses(classRows.filter((item) => item.offeringId));
        setMonthly(report);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : 'Unable to load your teaching workspace.',
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [canMark, canReadAttendance, canReadReport, context.institution.timezone],
  );

  useEffect(() => {
    void Promise.resolve().then(() => loadOverview());
  }, [loadOverview]);

  const totals = useMemo(
    () =>
      registers.reduce(
        (sum, item) => ({
          registers: sum.registers + (item.status === 'cancelled' ? 0 : 1),
          submitted: sum.submitted + (item.status === 'submitted' ? 1 : 0),
          present: sum.present + (item.summary?.present ?? 0),
          absent: sum.absent + (item.summary?.absent ?? 0),
          marked: sum.marked + (item.summary?.total ?? 0),
        }),
        { registers: 0, submitted: 0, present: 0, absent: 0, marked: 0 },
      ),
    [registers],
  );

  return (
    <main className={`dashboard-page ${base.shell} ${styles.shell}`} data-theme={theme}>
      <DashboardSidebar
        user={context.user}
        institution={context.institution}
        activePath="/dashboard"
        onSignOut={onSignOut}
      />
      <section id="workspace-main" className={`dashboard-main ${base.main}`}>
        <header className={base.topbar}>
          <div>
            <span className={base.schoolLabel}>{context.institution.name}</span>
            <h1>Teaching overview</h1>
          </div>
          <div className={base.topbarMeta}>
            {session ? <span className={base.sessionChip}>{session.name}</span> : null}
            <span className={base.roleChip}>Teacher workspace</span>
          </div>
        </header>
        <div className={base.welcome}>
          <div>
            <p className={base.eyebrow}>YOUR TEACHING DAY</p>
            <h2>Good day, {context.user.fullName.split(/\s+/)[0]}.</h2>
            <p>Your assigned classes and attendance work, in one place.</p>
          </div>
          <div className={base.dateBlock}>
            <span>Today</span>
            <strong>{formatToday(context.institution.timezone)}</strong>
          </div>
        </div>
        {error ? (
          <div className={base.noticeError} role="alert">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading || refreshing}
            >
              Retry
            </button>
          </div>
        ) : null}

        <div className={styles.sectionHeading}>
          <div>
            <h2>Today&apos;s classes</h2>
            <p>Only classes assigned to your active teaching schedule are shown.</p>
          </div>
          <button
            className={styles.refreshButton}
            type="button"
            onClick={() => void loadOverview(true)}
            disabled={loading || refreshing}
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        {canMark ? (
          <section className={styles.classGrid} aria-busy={loading || refreshing}>
            {loading ? (
              <div className={styles.emptyPanel}>Loading your assigned classes…</div>
            ) : classes.length ? (
              classes.map((item) => (
                <article className={styles.classCard} key={item.offeringId}>
                  <span className={styles.classIcon} aria-hidden="true">
                    ▦
                  </span>
                  <div>
                    <span className={styles.cardLabel}>ASSIGNED CLASS</span>
                    <h3>{item.name}</h3>
                    <p>{item.sectionsEnabled ? 'Section-based class' : 'Class register'}</p>
                  </div>
                  <a href="/dashboard/attendance">
                    Open attendance <span aria-hidden="true">↗</span>
                  </a>
                </article>
              ))
            ) : (
              <div className={styles.emptyPanel}>
                No active class assignments were found for today. If you have recently been assigned
                a class, ask your school administrator to verify its effective dates.
              </div>
            )}
          </section>
        ) : (
          <div className={styles.emptyPanel}>
            Class assignment details are not available under your current permissions.
          </div>
        )}

        {canReadAttendance ? (
          <section className={styles.panel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={base.eyebrow}>ATTENDANCE</p>
                <h2>Today&apos;s registers</h2>
              </div>
              <a href="/dashboard/attendance">
                Open attendance <span aria-hidden="true">↗</span>
              </a>
            </div>
            <div className={styles.statsGrid}>
              <div>
                <strong>{loading ? '—' : totals.registers}</strong>
                <span>Registers</span>
              </div>
              <div>
                <strong>{loading ? '—' : totals.submitted}</strong>
                <span>Submitted</span>
              </div>
              <div>
                <strong>{loading ? '—' : totals.present}</strong>
                <span>Present</span>
              </div>
              <div>
                <strong>{loading ? '—' : totals.absent}</strong>
                <span>Absent</span>
              </div>
            </div>
            {loading ? (
              <p className={styles.muted}>Loading attendance registers…</p>
            ) : registers.length ? (
              <div className={styles.registerList}>
                {registers
                  .filter((row) => row.status !== 'cancelled')
                  .map((row) => (
                    <div className={styles.registerRow} key={row.id}>
                      <div>
                        <strong>
                          {row.className}
                          {row.sectionLabel ? ` · ${row.sectionLabel}` : ''}
                        </strong>
                        <span>{row.summary?.total ?? 0} marked</span>
                      </div>
                      <span
                        className={`${styles.status} ${row.status === 'submitted' ? styles.submitted : styles.pending}`}
                      >
                        {row.status === 'submitted'
                          ? 'Submitted'
                          : row.status === 'reopened'
                            ? 'Reopened'
                            : 'Draft'}
                      </span>
                    </div>
                  ))}
              </div>
            ) : (
              <p className={styles.muted}>
                No attendance registers have been created for your assigned classes today.
              </p>
            )}
          </section>
        ) : null}

        {canReadReport ? (
          <section className={styles.panel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={base.eyebrow}>MONTHLY SNAPSHOT</p>
                <h2>Attendance this month</h2>
              </div>
              <span className={styles.monthLabel}>
                {localDate(context.institution.timezone).slice(0, 7)}
              </span>
            </div>
            {loading ? (
              <p className={styles.muted}>Loading monthly summary…</p>
            ) : monthly?.summary.length ? (
              <div className={styles.monthlyGrid}>
                {monthly.summary.map((row) => (
                  <div key={row.status}>
                    <strong>{row.count}</strong>
                    <span>{row.status.replaceAll('_', ' ')}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className={styles.muted}>No attendance entries are available for this month.</p>
            )}
            <p className={styles.privacyNote}>
              This summary includes only attendance records for your assigned classes.
            </p>
          </section>
        ) : null}

        <footer className={styles.accessNote}>
          <span aria-hidden="true">✓</span>
          <p>
            <strong>Your teaching access is scoped.</strong> Student records, attendance details and
            reports are restricted to your assigned classes and effective assignment dates. This
            overview does not provide school-wide student or staff information.
          </p>
        </footer>
      </section>
    </main>
  );
}
