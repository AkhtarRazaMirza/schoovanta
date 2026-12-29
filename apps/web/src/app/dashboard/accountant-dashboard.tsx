'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api-client';
import { DashboardSidebar } from '../components/dashboard-sidebar';
import { useTheme } from '../components/theme-provider';
import base from './principal-dashboard.module.css';
import styles from './accountant-dashboard.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type AccountantContext = {
  user: { id: string; email: string; fullName: string };
  institution: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    roles: string[];
    permissions: string[];
    currency?: string;
  };
};
type ApiEnvelope<T> = { data?: T; error?: { message?: string } };
type AcademicSession = { id: string; name: string; status: string };
type FeeSummary = {
  totalChargedPaise: number;
  totalCollectedPaise: number;
  outstandingPaise: number;
};
type AttendanceSession = {
  id: string;
  className: string;
  sectionLabel: string | null;
  status: 'draft' | 'submitted' | 'reopened' | 'cancelled';
  summary: { total: number; present: number; absent: number };
};

async function request<T>(path: string, slug: string): Promise<T> {
  const response = await apiFetch(`${API_URL}/api/v1/${path}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'x-institution-slug': slug },
  });
  const result = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || result.data === undefined) {
    throw new Error(result.error?.message ?? 'The requested workspace data could not be loaded.');
  }
  return result.data;
}

function schoolDate(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get('year')}-${values.get('month')}-${values.get('day')}`;
}

function formatCurrency(paise: number, currency: string) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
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

export function AccountantDashboard({
  context,
  onSignOut,
}: {
  context: AccountantContext;
  onSignOut: () => Promise<void>;
}) {
  const { theme } = useTheme();
  const permissions = context.institution.permissions;
  const canReadLedger = permissions.includes('fee_ledger.read');
  const canReadAttendance = permissions.includes('attendance.read.limited');
  const canManageFees = permissions.includes('fee_plan.manage');
  const canRecordPayments = permissions.includes('payment.record');
  const [academicSession, setAcademicSession] = useState<AcademicSession | null>(null);
  const [fees, setFees] = useState<FeeSummary | null>(null);
  const [attendance, setAttendance] = useState<AttendanceSession[]>([]);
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
        const sessions = permissions.includes('academic_session.read')
          ? await request<AcademicSession[]>('school/academic-sessions', slug)
          : [];
        const activeSession =
          sessions.find((session) => session.status === 'active') ?? sessions[0] ?? null;
        setAcademicSession(activeSession);
        const date = schoolDate(context.institution.timezone);
        const [feeSummary, attendanceRows] = await Promise.all([
          canReadLedger
            ? request<FeeSummary>(
                `fees/summary${activeSession ? `?academicSessionId=${encodeURIComponent(activeSession.id)}` : ''}`,
                slug,
              )
            : Promise.resolve(null),
          canReadAttendance
            ? request<AttendanceSession[]>(`attendance/sessions?date=${date}`, slug)
            : Promise.resolve([]),
        ]);
        setFees(feeSummary);
        setAttendance(attendanceRows);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to load the finance overview.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [canReadAttendance, canReadLedger, context.institution.timezone, permissions],
  );

  useEffect(() => {
    void Promise.resolve().then(() => loadOverview());
  }, [loadOverview]);

  const attendanceTotals = useMemo(
    () =>
      attendance.reduce(
        (total, row) => ({
          registers: total.registers + 1,
          submitted: total.submitted + (row.status === 'submitted' ? 1 : 0),
          present: total.present + (row.summary?.present ?? 0),
          absent: total.absent + (row.summary?.absent ?? 0),
          marked: total.marked + (row.summary?.total ?? 0),
        }),
        { registers: 0, submitted: 0, present: 0, absent: 0, marked: 0 },
      ),
    [attendance],
  );

  const collectionRate =
    fees && fees.totalChargedPaise > 0
      ? Math.min(100, Math.round((fees.totalCollectedPaise / fees.totalChargedPaise) * 100))
      : 0;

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
            <h1>Finance overview</h1>
          </div>
          <div className={base.topbarMeta}>
            {academicSession ? (
              <span className={base.sessionChip}>{academicSession.name}</span>
            ) : null}
            <span className={base.roleChip}>Accountant workspace</span>
          </div>
        </header>

        <div className={base.welcome}>
          <div>
            <p className={base.eyebrow}>FINANCE OPERATIONS</p>
            <h2>Good day, {context.user.fullName.split(/\s+/)[0]}.</h2>
            <p>
              Review school fee collections and the limited attendance summary available to your
              role.
            </p>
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
            <h2>Fee collections</h2>
            <p>Read-only totals for the selected academic session.</p>
          </div>
          <button
            className={styles.refreshButton}
            type="button"
            onClick={() => void loadOverview(true)}
            disabled={loading || refreshing}
          >
            <span aria-hidden="true">↻</span> {refreshing ? 'Refreshing' : 'Refresh'}
          </button>
        </div>

        {canReadLedger ? (
          <section
            className={styles.financeGrid}
            aria-label="Fee collection totals"
            aria-busy={loading || refreshing}
          >
            <article className={styles.financeCard}>
              <span className={styles.cardLabel}>Total billed</span>
              <strong>
                {loading
                  ? '—'
                  : formatCurrency(
                      fees?.totalChargedPaise ?? 0,
                      context.institution.currency ?? 'INR',
                    )}
              </strong>
              <span className={styles.cardHint}>Charges in this academic session</span>
            </article>
            <article className={styles.financeCard}>
              <span className={styles.cardLabel}>Collected</span>
              <strong>
                {loading
                  ? '—'
                  : formatCurrency(
                      fees?.totalCollectedPaise ?? 0,
                      context.institution.currency ?? 'INR',
                    )}
              </strong>
              <span className={styles.cardHint}>Posted manual and confirmed payments</span>
            </article>
            <article className={`${styles.financeCard} ${styles.outstandingCard}`}>
              <span className={styles.cardLabel}>Outstanding</span>
              <strong>
                {loading
                  ? '—'
                  : formatCurrency(
                      fees?.outstandingPaise ?? 0,
                      context.institution.currency ?? 'INR',
                    )}
              </strong>
              <span className={styles.cardHint}>Remaining against recorded charges</span>
            </article>
            <article className={styles.progressCard}>
              <div className={styles.progressHeading}>
                <div>
                  <span className={styles.cardLabel}>Collection progress</span>
                  <strong>{loading ? '—' : `${collectionRate}%`}</strong>
                </div>
                <span>{loading ? 'Loading session totals' : 'Collected / billed'}</span>
              </div>
              <div
                className={styles.progressTrack}
                role="progressbar"
                aria-label="Fee collection progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={loading ? 0 : collectionRate}
              >
                <span style={{ width: `${loading ? 0 : collectionRate}%` }} />
              </div>
              <p>
                Only posted payments are included. This dashboard does not initiate or process
                payments.
              </p>
            </article>
          </section>
        ) : (
          <div className={styles.emptyPanel}>
            Fee collection totals are not included in your current permissions.
          </div>
        )}

        <div className={styles.lowerGrid}>
          {canManageFees || canRecordPayments ? (
            <section className={styles.actionPanel}>
              <div>
                <p className={base.eyebrow}>FEE OPERATIONS</p>
                <h2>Manage school fees</h2>
                <p>
                  {canManageFees && canRecordPayments
                    ? 'Maintain fee plans and categories, and record payments confirmed as received by the school.'
                    : canManageFees
                      ? 'Maintain school fee plans and categories.'
                      : 'Record payments confirmed as received directly by the school.'}
                </p>
              </div>
              <a href="/dashboard/fees">
                Open fee management <span aria-hidden="true">↗</span>
              </a>
            </section>
          ) : null}

          {canReadAttendance ? (
            <section className={styles.attendancePanel}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={base.eyebrow}>LIMITED ATTENDANCE ACCESS</p>
                  <h2>Today&apos;s register summary</h2>
                </div>
                <a href="/dashboard/attendance">
                  View attendance <span aria-hidden="true">↗</span>
                </a>
              </div>
              {loading ? (
                <p className={styles.muted}>Loading attendance summary…</p>
              ) : attendance.length === 0 ? (
                <p className={styles.muted}>No attendance registers are available for today.</p>
              ) : (
                <>
                  <div className={styles.attendanceStats}>
                    <div>
                      <strong>{attendanceTotals.present}</strong>
                      <span>Present</span>
                    </div>
                    <div>
                      <strong>{attendanceTotals.absent}</strong>
                      <span>Absent</span>
                    </div>
                    <div>
                      <strong>
                        {attendanceTotals.submitted}/{attendanceTotals.registers}
                      </strong>
                      <span>Submitted registers</span>
                    </div>
                  </div>
                  <p className={styles.muted}>
                    Aggregated register counts only. Student-level attendance details and editing
                    controls are not shown here.
                  </p>
                </>
              )}
            </section>
          ) : null}
        </div>

        <footer className={styles.accessNote}>
          <span aria-hidden="true">✓</span>
          <p>
            <strong>Role-scoped workspace.</strong> This view excludes school-wide student
            analytics, staff records, and unrestricted audit history. Financial and attendance data
            remain subject to your assigned permissions.
          </p>
        </footer>
      </section>
    </main>
  );
}
