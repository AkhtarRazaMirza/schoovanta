'use client';

import { apiFetch } from '../lib/api-client';
import { useCallback, useEffect, useState } from 'react';
import { DashboardSidebar } from '../components/dashboard-sidebar';
import styles from './principal-dashboard.module.css';
import { useTheme } from '../components/theme-provider';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type PrincipalContext = {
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

type ApiEnvelope<T> = { data?: T; meta?: { total?: number }; error?: { message?: string } };
type AcademicSession = {
  id: string;
  name: string;
  status: string;
  startsOn: string;
  endsOn: string;
};
type SchoolClass = { id: string; name: string; isActive: boolean; offeringId: string | null };
type StaffMember = {
  id: string;
  fullName: string;
  employmentStatus: string;
  designation: string | null;
};
type AttendanceSession = {
  id: string;
  className: string;
  sectionLabel: string | null;
  status: 'draft' | 'submitted' | 'reopened';
  summary?: { total: number; present: number; absent: number };
};

type OverviewData = {
  sessionName: string;
  studentCount: number | null;
  staffCount: number | null;
  classCount: number | null;
  attendance: AttendanceSession[] | null;
  feeSummary: {
    totalChargedPaise: number;
    totalCollectedPaise: number;
    outstandingPaise: number;
  } | null;
};

function formatInrCompact(paise: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

function localDate(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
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

async function request<T>(path: string, slug: string): Promise<ApiEnvelope<T>> {
  const response = await apiFetch(`${API_URL}/api/v1/${path}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'x-institution-slug': slug },
  });
  const result = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok) throw new Error(result.error?.message ?? 'Unable to load school overview.');
  return result;
}

export function PrincipalDashboard({
  context,
  onSignOut,
}: {
  context: PrincipalContext;
  onSignOut: () => Promise<void>;
}) {
  const [overview, setOverview] = useState<OverviewData>({
    sessionName: '',
    studentCount: null,
    staffCount: null,
    classCount: null,
    attendance: null,
    feeSummary: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { theme } = useTheme();

  const permissions = context.institution.permissions;
  const canReadStudents = permissions.includes('student.read');
  const canReadStaff = permissions.includes('staff.read');
  const canReadClasses = permissions.includes('class_section.read');
  const canReadAttendance = permissions.includes('attendance.read');
  const canReadFees =
    permissions.includes('fee_ledger.read') || permissions.includes('fee_ledger.read.limited');

  const loadOverview = useCallback(async () => {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) {
      setError('Your school workspace could not be identified. Sign in again to continue.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');
    const next: OverviewData = {
      sessionName: '',
      studentCount: null,
      staffCount: null,
      classCount: null,
      attendance: null,
      feeSummary: null,
    };
    const issues: string[] = [];

    const [sessionsResult, staffResult, attendanceResult] = await Promise.allSettled([
      request<AcademicSession[]>('school/academic-sessions', slug),
      canReadStaff ? request<StaffMember[]>('people/staff', slug) : Promise.resolve(null),
      canReadAttendance
        ? request<AttendanceSession[]>(
            `attendance/sessions?date=${localDate(context.institution.timezone)}`,
            slug,
          )
        : Promise.resolve(null),
    ]);

    let activeSession: AcademicSession | undefined;
    if (sessionsResult.status === 'fulfilled' && sessionsResult.value?.data) {
      const sessions = sessionsResult.value.data;
      activeSession = sessions.find((session) => session.status === 'active') ?? sessions[0];
      next.sessionName = activeSession?.name ?? '';
    } else {
      issues.push('academic session');
    }

    if (staffResult.status === 'fulfilled' && staffResult.value?.data) {
      next.staffCount = staffResult.value.data.filter(
        (member) => member.employmentStatus === 'active',
      ).length;
    } else if (canReadStaff) {
      issues.push('staff');
    }

    if (attendanceResult.status === 'fulfilled' && attendanceResult.value?.data) {
      next.attendance = attendanceResult.value.data;
    } else if (canReadAttendance) {
      issues.push('attendance');
    }

    if (activeSession && canReadStudents) {
      try {
        const studentsResult = await request<unknown[]>(
          `people/students?academicSessionId=${encodeURIComponent(activeSession.id)}&page=1&pageSize=1`,
          slug,
        );
        next.studentCount = studentsResult.meta?.total ?? null;
      } catch {
        issues.push('student enrolment');
      }
    }

    if (activeSession && canReadClasses) {
      try {
        const classesResult = await request<SchoolClass[]>(
          `school/classes?academicSessionId=${encodeURIComponent(activeSession.id)}`,
          slug,
        );
        next.classCount = new Set(
          (classesResult.data ?? [])
            .filter((item) => item.isActive && item.offeringId)
            .map((item) => item.id),
        ).size;
      } catch {
        issues.push('class structure');
      }
    }

    if (activeSession && canReadFees) {
      try {
        const feeResult = await request<{
          totalChargedPaise: number;
          totalCollectedPaise: number;
          outstandingPaise: number;
        }>(`fees/summary?academicSessionId=${encodeURIComponent(activeSession.id)}`, slug);
        next.feeSummary = feeResult.data ?? null;
      } catch {
        issues.push('fee summary');
      }
    }

    setOverview(next);
    setError(
      issues.length
        ? `Some information could not be refreshed (${issues.join(', ')}). Available figures are still shown.`
        : '',
    );
    setLoading(false);
  }, [
    canReadAttendance,
    canReadClasses,
    canReadFees,
    canReadStaff,
    canReadStudents,
    context.institution.timezone,
  ]);

  useEffect(() => {
    void Promise.resolve().then(loadOverview);
  }, [loadOverview]);

  const attendance = overview.attendance ?? [];
  const submittedCount = attendance.filter((item) => item.status === 'submitted').length;
  const draftCount = attendance.filter((item) => item.status === 'draft').length;
  const reopenedCount = attendance.filter((item) => item.status === 'reopened').length;
  const outstandingCount = draftCount + reopenedCount;

  return (
    <main className={`dashboard-page ${styles.shell}`} data-theme={theme}>
      <DashboardSidebar
        user={context.user}
        institution={context.institution}
        activePath="/dashboard"
        onSignOut={onSignOut}
      />

      <section id="workspace-main" className={`dashboard-main ${styles.main}`}>
        <header className={styles.topbar}>
          <div>
            <span className={styles.schoolLabel}>{context.institution.name}</span>
            <h1>Principal overview</h1>
          </div>
          <div className={styles.topbarMeta}>
            {overview.sessionName ? (
              <span className={styles.sessionChip}>{overview.sessionName}</span>
            ) : null}
            <span className={styles.roleChip}>Principal workspace</span>
          </div>
        </header>

        <div className={styles.welcome}>
          <div>
            <p className={styles.eyebrow}>SCHOOL AT A GLANCE</p>
            <h2>Good day, {context.user.fullName.split(/\s+/)[0]}.</h2>
            <p>Here is the latest operational picture of your school.</p>
          </div>
          <div className={styles.dateBlock}>
            <span>Today</span>
            <strong>{formatToday(context.institution.timezone)}</strong>
          </div>
        </div>

        {error ? (
          <div className={styles.noticeError} role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => void loadOverview()} disabled={loading}>
              Retry
            </button>
          </div>
        ) : null}

        <div className={styles.sectionHeading}>
          <div>
            <p className={styles.eyebrow}>SCHOOL SNAPSHOT</p>
            <h3>Core indicators</h3>
          </div>
          <button
            className={styles.refreshButton}
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
          >
            <span aria-hidden="true">↻</span> {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        <div className={styles.metricsGrid}>
          {canReadStudents ? (
            <article className={styles.metricCard}>
              <div className={styles.metricTop}>
                <span className={styles.metricIcon}>♧</span>
                <span>ENROLMENT</span>
              </div>
              <strong className={styles.metricValue}>
                {loading && overview.studentCount === null
                  ? '—'
                  : (overview.studentCount?.toLocaleString('en-IN') ?? '—')}
              </strong>
              <span className={styles.metricCaption}>Students in the current academic session</span>
              <a href="/dashboard/students" className={styles.metricLink}>
                View student records <span aria-hidden="true">↗</span>
              </a>
            </article>
          ) : null}
          {canReadStaff ? (
            <article className={styles.metricCard}>
              <div className={styles.metricTop}>
                <span className={styles.metricIcon}>♙</span>
                <span>PEOPLE</span>
              </div>
              <strong className={styles.metricValue}>
                {loading && overview.staffCount === null
                  ? '—'
                  : (overview.staffCount?.toLocaleString('en-IN') ?? '—')}
              </strong>
              <span className={styles.metricCaption}>Active staff records</span>
              <a href="/dashboard/staff" className={styles.metricLink}>
                View staff directory <span aria-hidden="true">↗</span>
              </a>
            </article>
          ) : null}
          {canReadClasses ? (
            <article className={styles.metricCard}>
              <div className={styles.metricTop}>
                <span className={styles.metricIcon}>▦</span>
                <span>ACADEMICS</span>
              </div>
              <strong className={styles.metricValue}>
                {loading && overview.classCount === null
                  ? '—'
                  : (overview.classCount?.toLocaleString('en-IN') ?? '—')}
              </strong>
              <span className={styles.metricCaption}>Active class offerings this session</span>
              <span className={styles.metricFootnote}>Academic structure</span>
            </article>
          ) : null}
          {canReadAttendance ? (
            <article className={styles.metricCard}>
              <div className={styles.metricTop}>
                <span className={styles.metricIcon}>◷</span>
                <span>ATTENDANCE</span>
              </div>
              <strong className={styles.metricValue}>
                {loading && overview.attendance === null
                  ? '—'
                  : submittedCount.toLocaleString('en-IN')}
              </strong>
              <span className={styles.metricCaption}>Registers submitted today</span>
              <a href="/dashboard/attendance" className={styles.metricLink}>
                Review attendance <span aria-hidden="true">↗</span>
              </a>
            </article>
          ) : null}
          {canReadFees ? (
            <article className={styles.metricCard}>
              <div className={styles.metricTop}>
                <span className={styles.metricIcon}>₹</span>
                <span>FEES (READ-ONLY)</span>
              </div>
              <strong className={styles.metricValue}>
                {loading && overview.feeSummary === null
                  ? '—'
                  : overview.feeSummary
                    ? formatInrCompact(overview.feeSummary.totalCollectedPaise)
                    : '—'}
              </strong>
              <span className={styles.metricCaption}>
                {overview.feeSummary
                  ? `${formatInrCompact(overview.feeSummary.outstandingPaise)} outstanding`
                  : 'School-wide fee collections'}
              </span>
              <a href="/dashboard/fees" className={styles.metricLink}>
                View fee summary <span aria-hidden="true">↗</span>
              </a>
            </article>
          ) : null}
        </div>

        <div className={styles.contentGrid}>
          <section className={styles.panel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.eyebrow}>DAILY OVERSIGHT</p>
                <h3>Attendance registers</h3>
              </div>
              <a href="/dashboard/attendance" className={styles.textLink}>
                Open attendance <span aria-hidden="true">↗</span>
              </a>
            </div>
            {loading && overview.attendance === null ? (
              <div className={styles.loadingRows} aria-label="Loading attendance registers">
                <span />
                <span />
                <span />
              </div>
            ) : attendance.length ? (
              <>
                <div className={styles.attendanceSummary}>
                  <div>
                    <strong>{submittedCount}</strong>
                    <span>Submitted</span>
                  </div>
                  <div>
                    <strong>{draftCount}</strong>
                    <span>Draft</span>
                  </div>
                  <div>
                    <strong>{reopenedCount}</strong>
                    <span>Reopened</span>
                  </div>
                </div>
                <div className={styles.registerList}>
                  {attendance.slice(0, 6).map((item) => (
                    <div className={styles.registerRow} key={item.id}>
                      <span className={styles.registerMark} aria-hidden="true">
                        {item.status === 'submitted' ? '✓' : item.status === 'reopened' ? '!' : '•'}
                      </span>
                      <span className={styles.registerName}>
                        <strong>{item.className}</strong>
                        <small>
                          {item.sectionLabel ? `Section ${item.sectionLabel}` : 'Whole class'}
                        </small>
                      </span>
                      <span
                        className={`${styles.status} ${item.status === 'submitted' ? styles.statusDone : item.status === 'reopened' ? styles.statusReview : styles.statusPending}`}
                      >
                        {item.status}
                      </span>
                    </div>
                  ))}
                </div>
                {attendance.length > 6 ? (
                  <p className={styles.moreNote}>Showing 6 of {attendance.length} registers.</p>
                ) : null}
                {outstandingCount > 0 ? (
                  <p className={styles.attentionNote}>
                    {outstandingCount} register{outstandingCount === 1 ? '' : 's'} still need
                    attention.
                  </p>
                ) : (
                  <p className={styles.goodNote}>All registers created today are submitted.</p>
                )}
              </>
            ) : (
              <div className={styles.emptyState}>
                <span aria-hidden="true">◷</span>
                <strong>No attendance registers yet</strong>
                <p>
                  Registers will appear here as teachers and authorised staff create them for today.
                </p>
              </div>
            )}
          </section>

          <aside className={styles.panel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.eyebrow}>QUICK ACCESS</p>
                <h3>School operations</h3>
              </div>
            </div>
            <nav className={styles.actionList} aria-label="Principal quick access">
              {canReadStudents ? (
                <a href="/dashboard/students">
                  <span className={styles.actionIcon}>♧</span>
                  <span>
                    <strong>Students</strong>
                    <small>Enrolment and student records</small>
                  </span>
                  <span aria-hidden="true">↗</span>
                </a>
              ) : null}
              {canReadStaff ? (
                <a href="/dashboard/staff">
                  <span className={styles.actionIcon}>♙</span>
                  <span>
                    <strong>Staff & teachers</strong>
                    <small>People and teaching assignments</small>
                  </span>
                  <span aria-hidden="true">↗</span>
                </a>
              ) : null}
              {canReadAttendance ? (
                <a href="/dashboard/attendance">
                  <span className={styles.actionIcon}>◷</span>
                  <span>
                    <strong>Daily attendance</strong>
                    <small>Registers and correction oversight</small>
                  </span>
                  <span aria-hidden="true">↗</span>
                </a>
              ) : null}
              {canReadFees ? (
                <a href="/dashboard/fees">
                  <span className={styles.actionIcon}>₹</span>
                  <span>
                    <strong>Fee overview</strong>
                    <small>Read-only totals and payment history</small>
                  </span>
                  <span aria-hidden="true">↗</span>
                </a>
              ) : null}
            </nav>
            <div className={styles.scopeNote}>
              <span aria-hidden="true">✓</span>
              <p>
                <strong>Role-scoped school view</strong>Your overview only requests information
                covered by your school permissions.
              </p>
            </div>
          </aside>
        </div>

        <footer className={styles.footer}>
          <span>Schoovanta</span>
          <span>School operations, made clearer.</span>
        </footer>
      </section>
    </main>
  );
}
