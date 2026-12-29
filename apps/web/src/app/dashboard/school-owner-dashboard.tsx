'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api-client';
import { DashboardSidebar } from '../components/dashboard-sidebar';
import { useTheme } from '../components/theme-provider';
import base from './principal-dashboard.module.css';
import styles from './school-owner-dashboard.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type OwnerContext = {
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

type Activity = {
  id: string;
  action: string;
  resourceType: string;
  actorName: string | null;
  createdAt: string;
};

type Summary = {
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
  fees: {
    totalChargedPaise: number;
    totalCollectedPaise: number;
    outstandingPaise: number;
  } | null;
  recentActivity: Activity[];
};

type ApiEnvelope<T> = { data?: T; error?: { message?: string } };

function inr(paise: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

function todayLabel(timeZone: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timeZone || 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

function activityLabel(action: string) {
  const labels: Record<string, string> = {
    'student.admit': 'Student admitted',
    'student.update': 'Student record updated',
    'student.promote': 'Student promoted',
    'student.withdraw': 'Student withdrawn',
    'student.transfer.approved': 'Student section transfer approved',
    'staff.create': 'Staff record created',
    'staff.update': 'Staff record updated',
    'staff.archive': 'Staff member archived',
    'people.staff.invited': 'Staff invitation sent',
    'people.staff.invitation_revoked': 'Staff invitation revoked',
    'fees.charge.created': 'Student fee charge created',
    'fees.payment.recorded': 'Fee payment recorded',
    'attendance.session.submit': 'Attendance register submitted',
    'attendance.session.reopen': 'Attendance register reopened',
    'attendance.session.cancelled': 'Attendance register cancelled',
  };
  return labels[action] ?? 'School activity';
}

function relativeTime(value: string) {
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

export function SchoolOwnerDashboard({
  context,
  onSignOut,
}: {
  context: OwnerContext;
  onSignOut: () => Promise<void>;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { theme } = useTheme();

  const loadSummary = useCallback(async () => {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) {
      setError('Your school workspace could not be identified. Sign in again to continue.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/dashboard/school-owner`, {
        credentials: 'include',
        cache: 'no-store',
        headers: { 'x-institution-slug': slug },
      });
      const result = (await response.json()) as ApiEnvelope<Summary>;
      if (!response.ok || !result.data) {
        throw new Error(result.error?.message ?? 'Unable to load your school overview.');
      }
      setSummary(result.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load your school overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadSummary);
  }, [loadSummary]);

  const attendance = summary?.attendance;
  const fees = summary?.fees;
  const collectionPercent =
    fees && fees.totalChargedPaise > 0
      ? Math.min(100, Math.round((fees.totalCollectedPaise / fees.totalChargedPaise) * 100))
      : 0;
  const activity = summary?.recentActivity ?? [];

  return (
    <main className={`dashboard-page ${base.shell} ${styles.ownerShell}`} data-theme={theme}>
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
            <h1>School overview</h1>
          </div>
          <div className={base.topbarMeta}>
            {summary?.academicSession ? (
              <span className={base.sessionChip}>{summary.academicSession.name}</span>
            ) : null}
            <span className={base.roleChip}>School Owner</span>
          </div>
        </header>

        <div className={base.welcome}>
          <div>
            <p className={base.eyebrow}>YOUR SCHOOL, AT A GLANCE</p>
            <h2>Good day, {context.user.fullName.split(/\s+/)[0]}.</h2>
            <p>A clear picture of today’s attendance, school operations and fee position.</p>
          </div>
          <div className={base.dateBlock}>
            <span>Today</span>
            <strong>{todayLabel(context.institution.timezone)}</strong>
          </div>
        </div>

        {error ? (
          <div className={base.noticeError} role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => void loadSummary()} disabled={loading}>
              Retry
            </button>
          </div>
        ) : null}

        <div className={base.sectionHeading}>
          <div>
            <p className={base.eyebrow}>SCHOOL SNAPSHOT</p>
            <h3>Key numbers</h3>
          </div>
          <button
            className={base.refreshButton}
            type="button"
            onClick={() => void loadSummary()}
            disabled={loading}
          >
            <span aria-hidden="true">↻</span> {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        <div className={base.metricsGrid}>
          <article className={base.metricCard}>
            <div className={base.metricTop}>
              <span className={base.metricIcon}>♧</span>
              <span>ENROLLED STUDENTS</span>
            </div>
            <strong className={base.metricValue}>
              {summary ? summary.students.total.toLocaleString('en-IN') : '—'}
            </strong>
            <span className={base.metricCaption}>Active enrolments in the current session</span>
            <a href="/dashboard/students" className={base.metricLink}>
              Open student directory <span aria-hidden="true">↗</span>
            </a>
          </article>
          <article className={base.metricCard}>
            <div className={base.metricTop}>
              <span className={base.metricIcon}>✓</span>
              <span>PRESENT TODAY</span>
            </div>
            <strong className={base.metricValue}>
              {summary ? attendance!.present.toLocaleString('en-IN') : '—'}
            </strong>
            <span className={base.metricCaption}>
              {summary
                ? `${attendance!.unmarked.toLocaleString('en-IN')} still unmarked`
                : 'Attendance records for today'}
            </span>
            <a href="/dashboard/attendance" className={base.metricLink}>
              Review attendance <span aria-hidden="true">↗</span>
            </a>
          </article>
          <article className={base.metricCard}>
            <div className={base.metricTop}>
              <span className={base.metricIcon}>!</span>
              <span>ABSENT TODAY</span>
            </div>
            <strong className={base.metricValue}>
              {summary ? attendance!.absent.toLocaleString('en-IN') : '—'}
            </strong>
            <span className={base.metricCaption}>
              {summary
                ? `${attendance!.leave + attendance!.excused} leave / excused`
                : 'Confirmed absent records'}
            </span>
            <a href="/dashboard/attendance" className={base.metricLink}>
              View class registers <span aria-hidden="true">↗</span>
            </a>
          </article>
          <article className={base.metricCard}>
            <div className={base.metricTop}>
              <span className={base.metricIcon}>♙</span>
              <span>ACTIVE STAFF</span>
            </div>
            <strong className={base.metricValue}>
              {summary ? summary.staff.active.toLocaleString('en-IN') : '—'}
            </strong>
            <span className={base.metricCaption}>Active staff records in your school</span>
            <a href="/dashboard/staff" className={base.metricLink}>
              Open staff directory <span aria-hidden="true">↗</span>
            </a>
          </article>
        </div>

        <div className={styles.overviewGrid}>
          <section className={base.panel}>
            <div className={base.panelHeading}>
              <div>
                <p className={base.eyebrow}>FEE POSITION</p>
                <h3>School fee summary</h3>
              </div>
              <a href="/dashboard/fees" className={base.textLink}>
                Fee records ↗
              </a>
            </div>
            {fees ? (
              <>
                <div className={styles.feeTotalLabel}>Total fees charged</div>
                <strong className={styles.feeTotal}>{inr(fees.totalChargedPaise)}</strong>
                <div className={styles.progressMeta}>
                  <span>Collection progress</span>
                  <strong>{collectionPercent}%</strong>
                </div>
                <div
                  className={styles.progressTrack}
                  role="progressbar"
                  aria-label="Fee collection progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={collectionPercent}
                >
                  <span style={{ width: `${collectionPercent}%` }} />
                </div>
                <div className={styles.feeBreakdown}>
                  <div>
                    <span className={styles.legendDot} />
                    <span>Collected</span>
                    <strong>{inr(fees.totalCollectedPaise)}</strong>
                  </div>
                  <div>
                    <span className={styles.legendDotMuted} />
                    <span>Outstanding</span>
                    <strong>{inr(fees.outstandingPaise)}</strong>
                  </div>
                </div>
                <p className={styles.panelFootnote}>
                  Based on fee charges and posted school-confirmed payments for{' '}
                  {summary?.academicSession?.name ?? 'the active session'}.
                </p>
              </>
            ) : (
              <div className={base.emptyState}>
                <strong>Fee summary unavailable</strong>
                <p>There is no active academic session or fee summary to show yet.</p>
              </div>
            )}
          </section>

          <section className={base.panel}>
            <div className={base.panelHeading}>
              <div>
                <p className={base.eyebrow}>TODAY’S REGISTER</p>
                <h3>Attendance at a glance</h3>
              </div>
              <a href="/dashboard/attendance" className={base.textLink}>
                Open registers ↗
              </a>
            </div>
            {attendance ? (
              <>
                <div className={styles.attendanceNumbers}>
                  <div>
                    <strong>{attendance.present.toLocaleString('en-IN')}</strong>
                    <span>Present</span>
                  </div>
                  <div>
                    <strong>{attendance.absent.toLocaleString('en-IN')}</strong>
                    <span>Absent</span>
                  </div>
                  <div>
                    <strong>{attendance.unmarked.toLocaleString('en-IN')}</strong>
                    <span>Not marked</span>
                  </div>
                </div>
                <div className={styles.attendanceTrack} aria-label="Attendance record distribution">
                  <span
                    className={styles.presentBar}
                    style={{
                      width: `${attendance.roster ? (attendance.present / attendance.roster) * 100 : 0}%`,
                    }}
                  />
                  <span
                    className={styles.absentBar}
                    style={{
                      width: `${attendance.roster ? (attendance.absent / attendance.roster) * 100 : 0}%`,
                    }}
                  />
                  <span
                    className={styles.leaveBar}
                    style={{
                      width: `${attendance.roster ? ((attendance.leave + attendance.excused) / attendance.roster) * 100 : 0}%`,
                    }}
                  />
                  <span
                    className={styles.unmarkedBar}
                    style={{
                      width: `${attendance.roster ? (attendance.unmarked / attendance.roster) * 100 : 0}%`,
                    }}
                  />
                </div>
                <div className={styles.registerMeta}>
                  <span>{attendance.registers.submitted} submitted</span>
                  <span>
                    {attendance.registers.draft + attendance.registers.reopened} need attention
                  </span>
                  <span>{attendance.roster.toLocaleString('en-IN')} on today’s roster</span>
                </div>
                <p className={styles.panelFootnote}>
                  Students without an attendance record remain “not marked”; they are not counted as
                  absent.
                </p>
              </>
            ) : (
              <div className={base.emptyState}>
                <strong>Attendance unavailable</strong>
                <p>Daily attendance figures will appear when the active session is available.</p>
              </div>
            )}
          </section>
        </div>

        <div className={styles.lowerGrid}>
          <section className={base.panel}>
            <div className={base.panelHeading}>
              <div>
                <p className={base.eyebrow}>SCHOOL OPERATIONS</p>
                <h3>Workspace overview</h3>
              </div>
            </div>
            <div className={styles.operationRows}>
              <a href="/dashboard/academics">
                <span className={styles.operationIcon}>▦</span>
                <span>
                  <strong>Active classes</strong>
                  <small>Class offerings this academic session</small>
                </span>
                <b>{summary?.academics.classes.toLocaleString('en-IN') ?? '—'}</b>
              </a>
              <a href="/dashboard/students">
                <span className={styles.operationIcon}>♧</span>
                <span>
                  <strong>Student records</strong>
                  <small>Enrolment and student directory</small>
                </span>
                <span className={styles.operationArrow}>↗</span>
              </a>
              <a href="/dashboard/staff">
                <span className={styles.operationIcon}>♙</span>
                <span>
                  <strong>Staff & teaching</strong>
                  <small>People and class assignments</small>
                </span>
                <span className={styles.operationArrow}>↗</span>
              </a>
              <a href="/dashboard/fees">
                <span className={styles.operationIcon}>₹</span>
                <span>
                  <strong>Fee management</strong>
                  <small>Charges, payments and balances</small>
                </span>
                <span className={styles.operationArrow}>↗</span>
              </a>
            </div>
          </section>

          <section className={base.panel}>
            <div className={base.panelHeading}>
              <div>
                <p className={base.eyebrow}>WHAT’S HAPPENING</p>
                <h3>Recent school activity</h3>
              </div>
            </div>
            {loading && !summary ? (
              <div className={styles.activityEmpty}>Loading recent activity…</div>
            ) : activity.length ? (
              <ol className={styles.activityList}>
                {activity.map((item) => (
                  <li key={item.id}>
                    <span className={styles.activityMark} aria-hidden="true" />
                    <div>
                      <strong>{activityLabel(item.action)}</strong>
                      <small>
                        {item.actorName ? `By ${item.actorName}` : 'System activity'} ·{' '}
                        {relativeTime(item.createdAt)}
                      </small>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className={styles.activityEmpty}>
                School activity will appear here as records are updated.
              </div>
            )}
          </section>
        </div>

        <footer className={base.footer}>
          <span>Schoovanta</span>
          <span>School operations, made clearer.</span>
        </footer>
      </section>
    </main>
  );
}
