'use client';

import { apiFetch } from '../../lib/api-client';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../components/workspace-loading';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
type ApiResult<T> = { data?: T; error?: { message?: string } };
type Workspace = {
  user: { fullName: string; email: string };
  institution: { name: string; slug: string; roles: string[]; permissions: string[] };
};
type AcademicSession = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: string;
};
type ClassOffering = {
  id: string;
  offeringId: string | null;
  name: string;
  sectionsEnabled: boolean;
  academicSessionId: string | null;
};
type SectionOffering = {
  id: string;
  label: string;
  classId: string;
  className: string;
  academicSessionId: string;
};
type AttendanceSession = {
  id: string;
  classOfferingId: string;
  schoolClassId: string;
  className: string;
  academicSessionId: string;
  attendanceDate: string;
  sectionOfferingId: string | null;
  sectionLabel: string | null;
  status: 'draft' | 'submitted' | 'reopened' | 'cancelled';
  summary?: { total: number; present: number; absent: number };
};
type AttendanceRecord = {
  id: string;
  studentPlacementId: string;
  status: 'present' | 'absent' | 'leave' | 'excused';
  isLate: boolean;
};
type RosterEntry = {
  id: string;
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
  attendance: AttendanceRecord | null;
};
type AttendanceDetail = {
  session: AttendanceSession;
  roster: RosterEntry[];
  summary: { rosterCount: number; markedCount: number; unmarkedCount: number };
};
type MarkState = Record<string, { status: string; isLate: boolean }>;

async function api<T>(path: string, slug: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${API_URL}/api/v1/${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'x-institution-slug': slug,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
    cache: 'no-store',
  });
  const result = (await response.json()) as ApiResult<T>;
  if (!response.ok) throw new Error(result.error?.message ?? 'The request could not be completed.');
  return result.data as T;
}

const statuses = [
  { value: 'present', label: 'Present' },
  { value: 'absent', label: 'Absent' },
  { value: 'leave', label: 'Leave' },
  { value: 'excused', label: 'Excused' },
];

export default function AttendancePage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [slug, setSlug] = useState('');
  const [academicSessions, setAcademicSessions] = useState<AcademicSession[]>([]);
  const [academicSessionId, setAcademicSessionId] = useState('');
  const [classes, setClasses] = useState<ClassOffering[]>([]);
  const [sections, setSections] = useState<SectionOffering[]>([]);
  const [attendanceDate, setAttendanceDate] = useState(today());
  const [attendanceSessions, setAttendanceSessions] = useState<AttendanceSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [detail, setDetail] = useState<AttendanceDetail>();
  const [markState, setMarkState] = useState<MarkState>({});
  const [correctionState, setCorrectionState] = useState<
    Record<string, { status: string; reason: string }>
  >({});
  const [createForm, setCreateForm] = useState({ classOfferingId: '', sectionOfferingId: '' });
  const [reopenReason, setReopenReason] = useState('');
  const [reportMonth, setReportMonth] = useState(today().slice(0, 7));
  const [monthlySummary, setMonthlySummary] = useState<Array<{ status: string; count: number }>>(
    [],
  );
  const [monthlyLoading, setMonthlyLoading] = useState(false);
  const [monthlyError, setMonthlyError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const permissions = workspace?.institution.permissions ?? [];
  const canMark =
    permissions.includes('attendance.mark.school') ||
    permissions.includes('attendance.mark.assigned_class');
  const canSubmit =
    permissions.includes('attendance.submit.school') ||
    permissions.includes('attendance.submit.assigned_class');
  const canCorrect =
    permissions.includes('attendance.correct.school') ||
    permissions.includes('attendance.correct.assigned_class');
  const canReadDetail =
    permissions.includes('attendance.read') ||
    permissions.includes('attendance.read.assigned_class');
  const canReadMonthlyReport =
    permissions.includes('report.attendance.read') ||
    permissions.includes('report.attendance.read.assigned_class');
  const selectedClass = useMemo(
    () => classes.find((item) => item.offeringId === createForm.classOfferingId),
    [classes, createForm.classOfferingId],
  );
  const filteredSections = useMemo(
    () =>
      sections.filter(
        (section) =>
          section.classId === selectedClass?.id && section.academicSessionId === academicSessionId,
      ),
    [sections, selectedClass, academicSessionId],
  );

  async function loadAttendanceSessions(workspaceSlug: string, date: string) {
    const rows = await api<AttendanceSession[]>(`attendance/sessions?date=${date}`, workspaceSlug);
    setAttendanceSessions(rows);
    if (selectedSessionId && !rows.some((row) => row.id === selectedSessionId)) {
      setSelectedSessionId('');
      setDetail(undefined);
    }
    return rows;
  }

  async function loadMonthlySummary(workspaceSlug: string, sessionId: string, month: string) {
    if (!workspaceSlug || !sessionId || !month) return;
    setMonthlyLoading(true);
    setMonthlyError('');
    try {
      const result = await api<{
        month: string;
        summary: Array<{ status: string; count: number }>;
      }>(
        `attendance/reports/monthly?academicSessionId=${encodeURIComponent(sessionId)}&month=${encodeURIComponent(month)}`,
        workspaceSlug,
      );
      setMonthlySummary(result.summary ?? []);
    } catch (cause) {
      setMonthlyError(
        cause instanceof Error ? cause.message : 'Unable to load monthly attendance summary.',
      );
    } finally {
      setMonthlyLoading(false);
    }
  }

  async function loadDetail(workspaceSlug: string, sessionId: string) {
    const result = await api<AttendanceDetail>(`attendance/sessions/${sessionId}`, workspaceSlug);
    setDetail(result);
    setMarkState(
      Object.fromEntries(
        result.roster.map((entry) => [
          entry.id,
          { status: entry.attendance?.status ?? '', isLate: entry.attendance?.isLate ?? false },
        ]),
      ),
    );
    setCorrectionState(
      Object.fromEntries(
        result.roster.map((entry) => [
          entry.id,
          { status: entry.attendance?.status ?? '', reason: '' },
        ]),
      ),
    );
  }

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      const workspaceSlug = sessionStorage.getItem('schoovanta_institution_slug');
      if (!workspaceSlug) {
        router.replace('/login');
        return;
      }
      setSlug(workspaceSlug);
      try {
        const [contextResponse, sessionResponse] = await Promise.all([
          apiFetch(`${API_URL}/api/v1/auth/me`, {
            credentials: 'include',
            headers: { 'x-institution-slug': workspaceSlug },
            cache: 'no-store',
          }),
          apiFetch(`${API_URL}/api/v1/attendance/academic-sessions`, {
            credentials: 'include',
            headers: { 'x-institution-slug': workspaceSlug },
            cache: 'no-store',
          }),
        ]);
        const context = (await contextResponse.json()) as ApiResult<Workspace>;
        const sessions = (await sessionResponse.json()) as ApiResult<AcademicSession[]>;
        if (!active) return;
        if (!contextResponse.ok || !context.data) {
          sessionStorage.removeItem('schoovanta_institution_slug');
          router.replace('/login');
          return;
        }
        if (!sessionResponse.ok) throw new Error('Unable to load academic sessions.');
        setWorkspace(context.data);
        const availableSessions = sessions.data ?? [];
        setAcademicSessions(availableSessions);
        const current =
          availableSessions.find((session) => session.status === 'active') ?? availableSessions[0];
        if (current) {
          setAcademicSessionId(current.id);
          const sessionRows = await api<AttendanceSession[]>(
            `attendance/sessions?date=${today()}`,
            workspaceSlug,
          );
          let classRows: ClassOffering[] = [];
          let sectionRows: SectionOffering[] = [];
          if (
            context.data.institution.permissions.includes('attendance.mark.school') ||
            context.data.institution.permissions.includes('attendance.mark.assigned_class')
          ) {
            [classRows, sectionRows] = await Promise.all([
              api<ClassOffering[]>(
                `attendance/available-classes?academicSessionId=${current.id}&date=${today()}`,
                workspaceSlug,
              ),
              api<SectionOffering[]>(
                `attendance/available-sections?academicSessionId=${current.id}&date=${today()}`,
                workspaceSlug,
              ),
            ]);
          }
          if (!active) return;
          setClasses(classRows.filter((item) => item.offeringId));
          setSections(sectionRows);
          setAttendanceSessions(sessionRows);
          const first = sessionRows[0];
          if (
            first &&
            (context.data.institution.permissions.includes('attendance.read') ||
              context.data.institution.permissions.includes('attendance.read.assigned_class'))
          ) {
            setSelectedSessionId(first.id);
            const loaded = await api<AttendanceDetail>(
              `attendance/sessions/${first.id}`,
              workspaceSlug,
            );
            if (active) {
              setDetail(loaded);
              setMarkState(
                Object.fromEntries(
                  loaded.roster.map((entry) => [
                    entry.id,
                    {
                      status: entry.attendance?.status ?? '',
                      isLate: entry.attendance?.isLate ?? false,
                    },
                  ]),
                ),
              );
              setCorrectionState(
                Object.fromEntries(
                  loaded.roster.map((entry) => [
                    entry.id,
                    { status: entry.attendance?.status ?? '', reason: '' },
                  ]),
                ),
              );
            }
          }
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load attendance.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [router]);

  async function changeAcademicSession(nextId: string) {
    setAcademicSessionId(nextId);
    setSelectedSessionId('');
    setDetail(undefined);
    setError('');
    try {
      const [classRows, sectionRows] = await Promise.all([
        api<ClassOffering[]>(
          `attendance/available-classes?academicSessionId=${nextId}&date=${attendanceDate}`,
          slug,
        ),
        api<SectionOffering[]>(
          `attendance/available-sections?academicSessionId=${nextId}&date=${attendanceDate}`,
          slug,
        ),
      ]);
      setClasses(classRows.filter((item) => item.offeringId));
      setSections(sectionRows);
      setCreateForm({ classOfferingId: '', sectionOfferingId: '' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load classes.');
    }
  }

  async function changeDate(nextDate: string) {
    setAttendanceDate(nextDate);
    setSelectedSessionId('');
    setDetail(undefined);
    setError('');
    try {
      await loadAttendanceSessions(slug, nextDate);
      if (academicSessionId && canMark) {
        const [classRows, sectionRows] = await Promise.all([
          api<ClassOffering[]>(
            `attendance/available-classes?academicSessionId=${academicSessionId}&date=${nextDate}`,
            slug,
          ),
          api<SectionOffering[]>(
            `attendance/available-sections?academicSessionId=${academicSessionId}&date=${nextDate}`,
            slug,
          ),
        ]);
        setClasses(classRows);
        setSections(sectionRows);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load attendance sessions.');
    }
  }

  async function selectSession(sessionId: string) {
    setSelectedSessionId(sessionId);
    setDetail(undefined);
    setError('');
    try {
      await loadDetail(slug, sessionId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load attendance details.');
    }
  }

  async function createSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<AttendanceSession>('attendance/sessions', slug, {
        method: 'POST',
        body: JSON.stringify({
          classOfferingId: createForm.classOfferingId,
          academicSessionId,
          sectionOfferingId: selectedClass?.sectionsEnabled ? createForm.sectionOfferingId : null,
          attendanceDate,
        }),
      });
      await loadAttendanceSessions(slug, attendanceDate);
      setSelectedSessionId(created.id);
      await loadDetail(slug, created.id);
      setSuccess('Attendance session created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create attendance session.');
    } finally {
      setSaving(false);
    }
  }

  async function saveMarks(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const records = detail.roster
      .filter((entry) => markState[entry.id]?.status)
      .map((entry) => ({
        studentPlacementId: entry.id,
        status: markState[entry.id].status,
        isLate: markState[entry.id].status === 'present' && markState[entry.id].isLate,
      }));
    if (!records.length) {
      setError('Mark at least one student before saving.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`attendance/sessions/${detail.session.id}/records`, slug, {
        method: 'POST',
        body: JSON.stringify({ records }),
      });
      await loadDetail(slug, detail.session.id);
      await loadAttendanceSessions(slug, attendanceDate);
      setSuccess(`${records.length} attendance records saved.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save attendance.');
    } finally {
      setSaving(false);
    }
  }

  async function submitSession() {
    if (!detail) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`attendance/sessions/${detail.session.id}/submit`, slug, {
        method: 'POST',
        body: '{}',
      });
      await loadDetail(slug, detail.session.id);
      await loadAttendanceSessions(slug, attendanceDate);
      setSuccess('Attendance submitted and locked.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to submit attendance.');
    } finally {
      setSaving(false);
    }
  }

  async function reopenSession() {
    if (!detail) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`attendance/sessions/${detail.session.id}/reopen`, slug, {
        method: 'POST',
        body: JSON.stringify({ reason: reopenReason }),
      });
      setReopenReason('');
      await loadDetail(slug, detail.session.id);
      await loadAttendanceSessions(slug, attendanceDate);
      setSuccess('Attendance session reopened for corrections.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reopen attendance.');
    } finally {
      setSaving(false);
    }
  }

  async function correctRecord(entry: RosterEntry) {
    if (!detail || !entry.attendance) return;
    const correction = correctionState[entry.id];
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`attendance/records/${entry.attendance.id}/corrections`, slug, {
        method: 'POST',
        body: JSON.stringify({ newStatus: correction.status, reason: correction.reason }),
      });
      await loadDetail(slug, detail.session.id);
      setSuccess(`${entry.fullName}’s attendance was corrected.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to correct attendance.');
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    try {
      await apiFetch(`${API_URL}/api/v1/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-institution-slug': slug },
      });
    } finally {
      sessionStorage.removeItem('schoovanta_institution_slug');
      router.replace('/login');
    }
  }

  if (loading && !workspace) return <WorkspaceLoading label="Opening attendance" />;
  if (!workspace)
    return (
      <main className="dashboard-loading">{error || 'No school workspace is available.'}</main>
    );
  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={workspace.user}
        institution={workspace.institution}
        activePath="/dashboard/attendance"
        onSignOut={signOut}
      />

      <section id="workspace-main" className="dashboard-main attendance-main">
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{workspace.institution.name}</span>
            <h1>Attendance</h1>
          </div>
          <div className="topbar-meta">
            {academicSessions.find((session) => session.id === academicSessionId) ? (
              <span className="session-chip">
                {academicSessions.find((session) => session.id === academicSessionId)?.name}
              </span>
            ) : null}
            <span className="role-chip">
              {workspace.institution.roles.join(' · ').replaceAll('_', ' ')}
            </span>
          </div>
        </header>
        <div className="students-heading">
          <div>
            <p className="eyebrow">DAILY ATTENDANCE</p>
            <h2>Class register</h2>
            <p>Mark attendance, submit the register and manage approved corrections.</p>
          </div>
          <label className="attendance-date-picker">
            Attendance date
            <input
              type="date"
              value={attendanceDate}
              onChange={(event) => void changeDate(event.target.value)}
            />
          </label>
        </div>
        {error ? (
          <p className="workspace-error" role="alert">
            {error}
          </p>
        ) : null}
        {success ? (
          <p className="workspace-success" role="status">
            {success}
          </p>
        ) : null}

        <div className="attendance-layout">
          <aside className="student-form-card attendance-session-list">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">REGISTER</p>
                <h3>Class sessions</h3>
              </div>
              <span className="fee-card-count">{attendanceSessions.length}</span>
            </div>
            {attendanceSessions.map((session) => (
              <button
                key={session.id}
                className={`attendance-session-option ${selectedSessionId === session.id ? 'selected' : ''}`}
                onClick={() => void selectSession(session.id)}
                disabled={!canReadDetail}
              >
                <span>
                  <strong>{session.className}</strong>
                  <small>
                    {session.sectionLabel ?? 'Whole class'}
                    {session.summary ? ` · ${session.summary.present} present` : ''}
                  </small>
                </span>
                <span
                  className={`student-status ${session.status === 'submitted' ? 'status-active' : session.status === 'reopened' ? 'status-withdrawn' : 'status-inactive'}`}
                >
                  {session.status}
                </span>
                {session.summary ? (
                  <small>
                    {session.summary.present} present · {session.summary.absent} absent
                  </small>
                ) : null}
              </button>
            ))}
            {!attendanceSessions.length ? (
              <p className="fee-muted">No attendance sessions for this date.</p>
            ) : null}
            {!canReadDetail && attendanceSessions.length ? (
              <p className="fee-note">
                Your role can view attendance summaries but not individual student records.
              </p>
            ) : null}
            {canMark ? (
              <form className="attendance-create-form" onSubmit={createSession}>
                <h4>Start a register</h4>
                <label>
                  Academic session
                  <select
                    value={academicSessionId}
                    onChange={(event) => void changeAcademicSession(event.target.value)}
                    required
                  >
                    {academicSessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Class
                  <select
                    value={createForm.classOfferingId}
                    onChange={(event) =>
                      setCreateForm({ classOfferingId: event.target.value, sectionOfferingId: '' })
                    }
                    required
                  >
                    <option value="">Select class</option>
                    {classes.map((item) => (
                      <option key={item.offeringId!} value={item.offeringId!}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedClass?.sectionsEnabled ? (
                  <label>
                    Section
                    <select
                      value={createForm.sectionOfferingId}
                      onChange={(event) =>
                        setCreateForm({ ...createForm, sectionOfferingId: event.target.value })
                      }
                      required
                    >
                      <option value="">Select section</option>
                      {filteredSections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {section.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <button
                  className="secondary-button"
                  type="submit"
                  disabled={saving || !createForm.classOfferingId}
                >
                  Create attendance session
                </button>
              </form>
            ) : null}
          </aside>

          <section className="student-form-card attendance-register-panel">
            {!detail ? (
              <div className="attendance-empty">
                <span>◷</span>
                <h3>Select a class register</h3>
                <p>Choose an existing session or create a new attendance register for this date.</p>
              </div>
            ) : (
              <>
                <div className="form-card-heading attendance-register-heading">
                  <div>
                    <p className="eyebrow">{detail.session.attendanceDate}</p>
                    <h3>
                      {attendanceSessions.find((session) => session.id === detail.session.id)
                        ?.className ?? 'Attendance register'}
                    </h3>
                    <p>
                      {attendanceSessions.find((session) => session.id === detail.session.id)
                        ?.sectionLabel ?? 'Whole class'}{' '}
                      · {detail.summary.rosterCount} students
                    </p>
                  </div>
                  <span
                    className={`student-status ${detail.session.status === 'submitted' ? 'status-active' : detail.session.status === 'reopened' ? 'status-withdrawn' : 'status-inactive'}`}
                  >
                    {detail.session.status}
                  </span>
                </div>
                <div className="attendance-progress">
                  <div>
                    <span>Marked</span>
                    <strong>
                      {detail.summary.markedCount} / {detail.summary.rosterCount}
                    </strong>
                  </div>
                  <div className="attendance-progress-track">
                    <span
                      style={{
                        width: `${detail.summary.rosterCount ? (detail.summary.markedCount / detail.summary.rosterCount) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <small>{detail.summary.unmarkedCount} remaining</small>
                </div>

                {detail.session.status === 'draft' && canMark ? (
                  <form onSubmit={saveMarks} className="attendance-mark-form">
                    <div className="attendance-table-head">
                      <span>STUDENT</span>
                      <span>STATUS</span>
                      <span>LATE</span>
                    </div>
                    {detail.roster.map((entry) => (
                      <div className="attendance-row" key={entry.id}>
                        <div className="attendance-student">
                          <strong>{entry.fullName}</strong>
                          <small>{entry.admissionNumber ?? 'No admission number'}</small>
                        </div>
                        <select
                          value={markState[entry.id]?.status ?? ''}
                          onChange={(event) =>
                            setMarkState((current) => ({
                              ...current,
                              [entry.id]: {
                                status: event.target.value,
                                isLate: current[entry.id]?.isLate ?? false,
                              },
                            }))
                          }
                        >
                          <option value="">Not marked</option>
                          {statuses.map((status) => (
                            <option key={status.value} value={status.value}>
                              {status.label}
                            </option>
                          ))}
                        </select>
                        <label className="attendance-late-check">
                          <input
                            type="checkbox"
                            checked={markState[entry.id]?.isLate ?? false}
                            disabled={markState[entry.id]?.status !== 'present'}
                            onChange={(event) =>
                              setMarkState((current) => ({
                                ...current,
                                [entry.id]: {
                                  status: current[entry.id]?.status ?? '',
                                  isLate: event.target.checked,
                                },
                              }))
                            }
                          />
                          Late
                        </label>
                      </div>
                    ))}
                    <div className="attendance-actions">
                      <button className="secondary-button" type="submit" disabled={saving}>
                        {saving ? 'Saving…' : 'Save marked attendance'}
                      </button>
                      {canSubmit ? (
                        <button
                          className="primary-action"
                          type="button"
                          onClick={() => void submitSession()}
                          disabled={saving}
                        >
                          Submit register
                        </button>
                      ) : null}
                    </div>
                  </form>
                ) : null}

                {detail.session.status === 'reopened' && canCorrect ? (
                  <div className="attendance-correction-list">
                    <p className="fee-note">
                      This register is reopened. Every change must include a reason and is stored in
                      the correction history.
                    </p>
                    {detail.roster.map((entry) => (
                      <div className="attendance-correction-row" key={entry.id}>
                        <div className="attendance-student">
                          <strong>{entry.fullName}</strong>
                          <small>Current: {entry.attendance?.status ?? 'Unmarked'}</small>
                        </div>
                        <select
                          value={correctionState[entry.id]?.status ?? ''}
                          onChange={(event) =>
                            setCorrectionState((current) => ({
                              ...current,
                              [entry.id]: {
                                status: event.target.value,
                                reason: current[entry.id]?.reason ?? '',
                              },
                            }))
                          }
                        >
                          <option value="">Select correction</option>
                          {statuses
                            .filter((status) => status.value !== entry.attendance?.status)
                            .map((status) => (
                              <option key={status.value} value={status.value}>
                                {status.label}
                              </option>
                            ))}
                        </select>
                        <input
                          value={correctionState[entry.id]?.reason ?? ''}
                          onChange={(event) =>
                            setCorrectionState((current) => ({
                              ...current,
                              [entry.id]: {
                                status: current[entry.id]?.status ?? '',
                                reason: event.target.value,
                              },
                            }))
                          }
                          placeholder="Correction reason (10+ chars)"
                        />
                        <button
                          className="secondary-button"
                          onClick={() => void correctRecord(entry)}
                          disabled={
                            saving ||
                            !entry.attendance ||
                            !correctionState[entry.id]?.status ||
                            (correctionState[entry.id]?.reason.trim().length ?? 0) < 10
                          }
                        >
                          Correct
                        </button>
                      </div>
                    ))}
                    {canSubmit ? (
                      <div className="attendance-actions">
                        <button
                          className="primary-action"
                          onClick={() => void submitSession()}
                          disabled={saving}
                        >
                          Submit corrected register
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {detail.session.status === 'submitted' ||
                (detail.session.status === 'draft' && !canMark) ||
                (detail.session.status === 'reopened' && !canCorrect) ? (
                  <div className="attendance-readonly-list">
                    {detail.roster.map((entry) => (
                      <div className="attendance-readonly-row" key={entry.id}>
                        <div className="attendance-student">
                          <strong>{entry.fullName}</strong>
                          <small>{entry.admissionNumber ?? 'No admission number'}</small>
                        </div>
                        {entry.attendance ? (
                          <span
                            className={`student-status ${entry.attendance.status === 'present' ? 'status-active' : entry.attendance.status === 'absent' ? 'status-withdrawn' : 'status-inactive'}`}
                          >
                            {entry.attendance.status.replace('_', ' ')}
                            {entry.attendance.isLate ? ' · late' : ''}
                          </span>
                        ) : (
                          <span className="fee-muted">Not marked</span>
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}

                {detail.session.status === 'submitted' &&
                permissions.includes('attendance.reopen') ? (
                  <div className="attendance-reopen-panel">
                    <label>
                      Reason for reopening
                      <textarea
                        rows={2}
                        value={reopenReason}
                        onChange={(event) => setReopenReason(event.target.value)}
                        placeholder="Explain why this submitted register needs correction…"
                      />
                    </label>
                    <button
                      className="secondary-button"
                      onClick={() => void reopenSession()}
                      disabled={saving || reopenReason.trim().length < 10}
                    >
                      Reopen for corrections
                    </button>
                  </div>
                ) : null}
                {detail.session.status === 'submitted' ? (
                  <div className="attendance-locked-note">
                    This register is submitted and locked. An authorized principal must reopen it
                    before corrections.
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>

        {canReadMonthlyReport ? (
          <section className="student-panel" style={{ marginTop: '1.5rem' }}>
            <div className="student-panel-header">
              <div>
                <p className="eyebrow">MONTHLY SUMMARY</p>
                <h2>Monthly attendance report</h2>
              </div>
              <div
                style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}
              >
                <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <span>Month</span>
                  <input
                    type="month"
                    value={reportMonth}
                    onChange={(event) => setReportMonth(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={monthlyLoading || !academicSessionId}
                  onClick={() => void loadMonthlySummary(slug, academicSessionId, reportMonth)}
                >
                  {monthlyLoading ? 'Loading…' : 'Load monthly summary'}
                </button>
              </div>
            </div>
            {monthlyError ? <div className="student-error">{monthlyError}</div> : null}
            {monthlySummary.length > 0 ? (
              <div className="reconciliation-summary-strip">
                {monthlySummary.map((row) => (
                  <div key={row.status}>
                    <span>{row.status.toUpperCase()}</span>
                    <strong>{row.count}</strong>
                  </div>
                ))}
              </div>
            ) : (
              <p className="fee-muted">
                {monthlyLoading
                  ? 'Loading monthly attendance totals…'
                  : 'Select a month and click Load monthly summary to view non-cancelled attendance totals.'}
              </p>
            )}
          </section>
        ) : null}
      </section>
    </main>
  );
}
