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

type ApiEnvelope<T> = { data?: T; error?: { message?: string } };
type OverviewData = {
  academicSession: { id: string; name: string; startsOn: string; endsOn: string } | null;
  students: { total: number };
  staff: { active: number };
  academics: { classes: number };
  attendance: {
    roster: number;
    present: number;
    absent: number;
    leave: number;
    excused: number;
    unmarked: number;
    registers: { total: number; submitted: number; draft: number; reopened: number };
  };
  fees: { totalChargedPaise: number; totalCollectedPaise: number; outstandingPaise: number } | null;
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    actorName: string | null;
    createdAt: string;
  }>;
  sections: { total: number } | null;
  attendanceTrend: Array<{
    date: string;
    present: number;
    absent: number;
    leave: number;
    excused: number;
    halfDay: number;
  }> | null;
  todayRegisters: Array<{
    id: string;
    className: string;
    sectionLabel: string | null;
    status: 'draft' | 'submitted' | 'reopened';
  }> | null;
  classDistribution: Array<{ className: string; students: number }> | null;
};

function formatInrCompact(paise: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100);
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

function activityText(action: string) {
  const labels: Record<string, string> = {
    'student.admit': 'Student admission recorded',
    'student.update': 'Student record updated',
    'student.promote': 'Student promoted',
    'student.withdraw': 'Student withdrawal recorded',
    'staff.create': 'Staff member added',
    'staff.update': 'Staff record updated',
    'staff.archive': 'Staff member archived',
    'people.staff.invited': 'Staff invitation sent',
    'fees.charge.created': 'Fee charge created',
    'fees.payment.recorded': 'Fee payment recorded',
    'attendance.session.submit': 'Attendance register submitted',
    'attendance.session.reopen': 'Attendance register reopened',
  };
  return labels[action] ?? 'School activity recorded';
}

function relativeLabel(value: string) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Recently';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function PrincipalDashboard({
  context,
  onSignOut,
}: {
  context: PrincipalContext;
  onSignOut: () => Promise<void>;
}) {
  const [overview, setOverview] = useState<OverviewData | null>(null);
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
    try {
      const result = await request<OverviewData>('dashboard/principal', slug);
      if (!result.data) throw new Error('The Principal overview returned no data.');
      setOverview(result.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load school overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadOverview);
  }, [loadOverview]);

  const attendance = overview?.todayRegisters ?? [];
  const submittedCount = overview?.attendance.registers.submitted ?? 0;
  const draftCount = overview?.attendance.registers.draft ?? 0;
  const reopenedCount = overview?.attendance.registers.reopened ?? 0;
  const outstandingCount = draftCount + reopenedCount;
  const trend = overview?.attendanceTrend ?? [];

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
            {overview?.academicSession ? (
              <span className={styles.sessionChip}>{overview.academicSession.name}</span>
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
                {loading && !overview
                  ? '—'
                  : (overview?.students.total.toLocaleString('en-IN') ?? '—')}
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
                {loading && !overview
                  ? '—'
                  : (overview?.staff.active.toLocaleString('en-IN') ?? '—')}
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
                {loading && !overview
                  ? '—'
                  : (overview?.academics.classes.toLocaleString('en-IN') ?? '—')}
              </strong>
              <span className={styles.metricCaption}>Active class offerings this session</span>
              <span className={styles.metricFootnote}>Academic structure</span>
            </article>
          ) : null}
          {canReadClasses ? (
            <article className={styles.metricCard}>
              <div className={styles.metricTop}>
                <span className={styles.metricIcon}>▤</span>
                <span>SECTIONS</span>
              </div>
              <strong className={styles.metricValue}>
                {loading && !overview
                  ? '—'
                  : (overview?.sections?.total.toLocaleString('en-IN') ?? '—')}
              </strong>
              <span className={styles.metricCaption}>Configured sections this session</span>
              <a href="/dashboard/academics" className={styles.metricLink}>
                View academic structure <span aria-hidden="true">↗</span>
              </a>
            </article>
          ) : null}
          {canReadAttendance ? (
            <article className={styles.metricCard}>
              <div className={styles.metricTop}>
                <span className={styles.metricIcon}>◷</span>
                <span>ATTENDANCE</span>
              </div>
              <strong className={styles.metricValue}>
                {loading && !overview ? '—' : submittedCount.toLocaleString('en-IN')}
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
                {loading && !overview
                  ? '—'
                  : overview?.fees
                    ? formatInrCompact(overview.fees.totalCollectedPaise)
                    : '—'}
              </strong>
              <span className={styles.metricCaption}>
                {overview?.fees
                  ? `${formatInrCompact(overview.fees.outstandingPaise)} outstanding`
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
            {loading && !overview ? (
              <div className={styles.loadingRows} aria-label="Loading attendance registers">
                <span />
                <span />
                <span />
              </div>
            ) : attendance.length || (overview?.attendance.roster ?? 0) > 0 ? (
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
                {overview ? (
                  <div className={styles.attendanceHealth}>
                    <div>
                      <span>Present</span>
                      <strong>{overview.attendance.present.toLocaleString('en-IN')}</strong>
                    </div>
                    <div>
                      <span>Absent</span>
                      <strong>{overview.attendance.absent.toLocaleString('en-IN')}</strong>
                    </div>
                    <div>
                      <span>Unmarked</span>
                      <strong>{overview.attendance.unmarked.toLocaleString('en-IN')}</strong>
                    </div>
                    <div>
                      <span>Roster</span>
                      <strong>{overview.attendance.roster.toLocaleString('en-IN')}</strong>
                    </div>
                  </div>
                ) : null}
                <div className={styles.registerList}>
                  {attendance.length === 0 ? (
                    <p className={styles.compactEmpty}>
                      No class registers have been created today.
                    </p>
                  ) : null}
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
                {(overview?.attendance.registers.total ?? 0) > 6 ? (
                  <p className={styles.moreNote}>
                    Showing 6 of {overview?.attendance.registers.total} registers.
                  </p>
                ) : null}
                {(overview?.attendance.registers.total ?? 0) === 0 ? (
                  <p className={styles.attentionNote}>
                    No attendance registers have been created today.{' '}
                    {overview?.attendance.unmarked ?? 0} students remain unmarked.
                  </p>
                ) : outstandingCount > 0 ? (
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

        <div className={styles.monitoringGrid}>
          {canReadAttendance ? (
            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={styles.eyebrow}>ATTENDANCE TREND</p>
                  <h3>Last 7 days</h3>
                </div>
                <span className={styles.panelMeta}>School-wide totals</span>
              </div>
              {trend.length ? (
                <div className={styles.trendList}>
                  {trend.map((day) => {
                    const total = day.present + day.absent + day.leave + day.excused + day.halfDay;
                    const rate = total
                      ? Math.round(((day.present + day.halfDay * 0.5) / total) * 100)
                      : 0;
                    return (
                      <div className={styles.trendRow} key={day.date}>
                        <span>
                          {new Intl.DateTimeFormat('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            timeZone: 'UTC',
                          }).format(new Date(day.date + 'T00:00:00Z'))}
                        </span>
                        <div
                          className={styles.trendTrack}
                          role="img"
                          aria-label={`${rate}% present across ${total} marked students`}
                        >
                          <span
                            style={{
                              width: `${rate}%`,
                            }}
                          />
                        </div>
                        <strong>{rate}%</strong>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.compactEmpty}>
                  Attendance trends will appear when registers are submitted.
                </div>
              )}
              <p className={styles.panelFootnote}>
                Bars show the present rate among marked students. Unmarked students are excluded
                from this percentage.
              </p>
            </section>
          ) : null}
          {canReadStudents && canReadClasses ? (
            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={styles.eyebrow}>CLASS DISTRIBUTION</p>
                  <h3>Enrolment by class</h3>
                </div>
                <a href="/dashboard/students" className={styles.textLink}>
                  Student records ↗
                </a>
              </div>
              {overview?.classDistribution?.length ? (
                <div className={styles.distributionList}>
                  {overview.classDistribution.map((item) => (
                    <div className={styles.distributionRow} key={item.className}>
                      <span>{item.className}</span>
                      <strong>{item.students.toLocaleString('en-IN')}</strong>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.compactEmpty}>
                  Class enrolment figures are not available yet.
                </div>
              )}
              <p className={styles.panelFootnote}>
                Top five classes by active enrolment. No student-level details are shown.
              </p>
            </section>
          ) : null}
          {context.institution.permissions.includes('audit.read') ? (
            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={styles.eyebrow}>SCHOOL ACTIVITY</p>
                  <h3>Recent updates</h3>
                </div>
              </div>
              {overview?.recentActivity.length ? (
                <div className={styles.activityList}>
                  {overview.recentActivity.slice(0, 5).map((item) => (
                    <div className={styles.activityRow} key={item.id}>
                      <span className={styles.activityDot} aria-hidden="true" />
                      <div>
                        <strong>{activityText(item.action)}</strong>
                        <small>
                          {item.actorName ? `By ${item.actorName} · ` : ''}
                          {relativeLabel(item.createdAt)}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.compactEmpty}>New school activity will appear here.</div>
              )}
              <p className={styles.panelFootnote}>
                Latest five school events permitted by your audit access.
              </p>
            </section>
          ) : null}
        </div>

        <footer className={styles.footer}>
          <span>Schoovanta</span>
          <span>School operations, made clearer.</span>
        </footer>
      </section>
    </main>
  );
}
