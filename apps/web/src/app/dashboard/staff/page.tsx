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
type StaffRecord = {
  id: string;
  userId: string | null;
  fullName: string;
  designation: string | null;
  department: string | null;
  employmentStatus: string;
  phone: string | null;
};
type AvailableUser = { id: string; email: string; fullName: string };
type AcademicSession = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: string;
};
type ClassOffering = { id: string; offeringId: string; name: string; sectionsEnabled: boolean };
type SectionOffering = { id: string; label: string; classId: string; className: string };
type Assignment = {
  id: string;
  staffId: string;
  staffName: string;
  userId: string | null;
  designation: string | null;
  classOfferingId: string;
  className: string;
  academicSessionId: string;
  sectionOfferingId: string | null;
  sectionLabel: string | null;
  startsOn: string;
  endsOn: string | null;
};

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

export default function StaffPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [slug, setSlug] = useState('');
  const [staffRows, setStaffRows] = useState<StaffRecord[]>([]);
  const [staffSearch, setStaffSearch] = useState('');
  const [availableUsers, setAvailableUsers] = useState<AvailableUser[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [academicSessions, setAcademicSessions] = useState<AcademicSession[]>([]);
  const [classes, setClasses] = useState<ClassOffering[]>([]);
  const [sections, setSections] = useState<SectionOffering[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [staffForm, setStaffForm] = useState({
    userId: '',
    fullName: '',
    designation: '',
    department: '',
    phone: '',
  });
  const [assignmentForm, setAssignmentForm] = useState({
    staffId: '',
    classOfferingId: '',
    sectionOfferingId: '',
    startsOn: today(),
    endsOn: '',
  });
  const [archiveDates, setArchiveDates] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const permissions = workspace?.institution.permissions ?? [];
  const canCreateStaff = permissions.includes('staff.create');
  const canUpdateStaff = permissions.includes('staff.update');
  const canArchiveStaff = permissions.includes('staff.archive');
  const canManageAssignments = permissions.includes('teacher_assignment.manage');
  const selectedClass = useMemo(
    () => classes.find((item) => item.offeringId === assignmentForm.classOfferingId),
    [classes, assignmentForm.classOfferingId],
  );
  const filteredSections = useMemo(
    () => sections.filter((section) => section.classId === selectedClass?.id),
    [sections, selectedClass],
  );
  const filteredStaff = useMemo(() => {
    const query = staffSearch.trim().toLocaleLowerCase();
    if (!query) return staffRows;
    return staffRows.filter((record) =>
      [record.fullName, record.designation, record.department, record.phone].some((value) =>
        value?.toLocaleLowerCase().includes(query),
      ),
    );
  }, [staffRows, staffSearch]);

  async function reloadStaff(workspaceSlug: string) {
    const rows = await api<StaffRecord[]>('people/staff', workspaceSlug);
    setStaffRows(rows);
  }
  async function reloadAssignments(workspaceSlug: string) {
    const rows = await api<Assignment[]>('people/teacher-assignments', workspaceSlug);
    setAssignments(rows);
  }
  async function loadSessionClasses(workspaceSlug: string, nextSessionId: string) {
    const [classRows, sectionRows] = await Promise.all([
      api<ClassOffering[]>(`school/classes?academicSessionId=${nextSessionId}`, workspaceSlug),
      api<SectionOffering[]>(`school/sections?academicSessionId=${nextSessionId}`, workspaceSlug),
    ]);
    setClasses(classRows.filter((item) => item.offeringId));
    setSections(sectionRows);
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
        const context = await api<Workspace>('auth/me', workspaceSlug);
        if (!active) return;
        setWorkspace(context);
        const jobs: Promise<unknown>[] = [];
        if (context.institution.permissions.includes('staff.read'))
          jobs.push(reloadStaff(workspaceSlug));
        if (context.institution.permissions.includes('staff.create'))
          jobs.push(
            api<AvailableUser[]>('people/available-staff-users', workspaceSlug).then((rows) => {
              if (active) setAvailableUsers(rows);
            }),
          );
        if (context.institution.permissions.includes('teacher_assignment.read'))
          jobs.push(reloadAssignments(workspaceSlug));
        if (context.institution.permissions.includes('teacher_assignment.manage')) {
          jobs.push(
            api<AcademicSession[]>('school/academic-sessions', workspaceSlug).then(async (rows) => {
              if (!active) return;
              setAcademicSessions(rows);
              const current = rows.find((row) => row.status === 'active') ?? rows[0];
              if (current) {
                setSessionId(current.id);
                await loadSessionClasses(workspaceSlug, current.id);
              }
            }),
          );
        }
        await Promise.all(jobs);
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load staff workspace.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [router]);

  async function createStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<StaffRecord>('people/staff', slug, {
        method: 'POST',
        body: JSON.stringify({
          ...staffForm,
          userId: staffForm.userId || undefined,
          designation: staffForm.designation || undefined,
          department: staffForm.department || undefined,
          phone: staffForm.phone || undefined,
        }),
      });
      setStaffForm({ userId: '', fullName: '', designation: '', department: '', phone: '' });
      await Promise.all([
        reloadStaff(slug),
        api<AvailableUser[]>('people/available-staff-users', slug).then(setAvailableUsers),
      ]);
      setSuccess('Staff record created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create staff record.');
    } finally {
      setSaving(false);
    }
  }

  async function updateStaffUser(record: StaffRecord, userId: string) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<StaffRecord>(`people/staff/${record.id}`, slug, {
        method: 'PATCH',
        body: JSON.stringify({ userId: userId || null }),
      });
      await reloadStaff(slug);
      const users = await api<AvailableUser[]>('people/available-staff-users', slug);
      setAvailableUsers(users);
      setSuccess('Staff account link updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update staff account link.');
    } finally {
      setSaving(false);
    }
  }

  async function archiveStaff(record: StaffRecord) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<StaffRecord>(`people/staff/${record.id}/archive`, slug, {
        method: 'POST',
        body: JSON.stringify({ effectiveDate: archiveDates[record.id] || today() }),
      });
      await Promise.all([reloadStaff(slug), reloadAssignments(slug)]);
      setSuccess(`${record.fullName} archived and active teaching assignments ended.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to archive staff member.');
    } finally {
      setSaving(false);
    }
  }

  async function createAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<Assignment>('people/teacher-assignments', slug, {
        method: 'POST',
        body: JSON.stringify({
          staffId: assignmentForm.staffId,
          classOfferingId: assignmentForm.classOfferingId,
          sectionOfferingId: selectedClass?.sectionsEnabled
            ? assignmentForm.sectionOfferingId
            : null,
          startsOn: assignmentForm.startsOn,
          endsOn: assignmentForm.endsOn || undefined,
        }),
      });
      setAssignmentForm((current) => ({ ...current, sectionOfferingId: '', endsOn: '' }));
      await reloadAssignments(slug);
      setSuccess('Teacher assignment created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create teacher assignment.');
    } finally {
      setSaving(false);
    }
  }

  async function endAssignment(assignment: Assignment) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`people/teacher-assignments/${assignment.id}/end`, slug, {
        method: 'POST',
        body: JSON.stringify({ endsOn: today() }),
      });
      await reloadAssignments(slug);
      setSuccess('Teaching assignment ended.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to end teacher assignment.');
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

  if (loading && !workspace) return <WorkspaceLoading label="Opening staff workspace" />;
  if (!workspace)
    return (
      <main className="dashboard-loading">{error || 'No school workspace is available.'}</main>
    );
  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={workspace.user}
        institution={workspace.institution}
        activePath="/dashboard/staff"
        onSignOut={signOut}
      />

      <section id="workspace-main" className="dashboard-main staff-main">
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{workspace.institution.name}</span>
            <h1>Staff & teachers</h1>
          </div>
          <div className="topbar-meta">
            {academicSessions.find((session) => session.id === sessionId) ? (
              <span className="session-chip">
                {academicSessions.find((session) => session.id === sessionId)?.name}
              </span>
            ) : null}
            <span className="role-chip">
              {workspace.institution.roles.join(' · ').replaceAll('_', ' ')}
            </span>
          </div>
        </header>
        <div className="students-heading">
          <div>
            <p className="eyebrow">PEOPLE MANAGEMENT</p>
            <h2>Staff directory</h2>
            <p>Link staff to school accounts and assign teachers to classes or sections.</p>
          </div>
          <span className="fee-card-count">{staffRows.length} staff records</span>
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

        {canCreateStaff ? (
          <section className="student-form-card staff-create-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">NEW STAFF MEMBER</p>
                <h3>Create staff record</h3>
              </div>
            </div>
            <form className="staff-create-form" onSubmit={createStaff}>
              <label>
                Full name
                <input
                  value={staffForm.fullName}
                  onChange={(event) => setStaffForm({ ...staffForm, fullName: event.target.value })}
                  required
                  minLength={2}
                  maxLength={180}
                  placeholder="Teacher full name"
                />
              </label>
              <label>
                Designation
                <input
                  value={staffForm.designation}
                  onChange={(event) =>
                    setStaffForm({ ...staffForm, designation: event.target.value })
                  }
                  maxLength={100}
                  placeholder="Class teacher"
                />
              </label>
              <label>
                Department
                <input
                  value={staffForm.department}
                  onChange={(event) =>
                    setStaffForm({ ...staffForm, department: event.target.value })
                  }
                  maxLength={100}
                  placeholder="Primary section"
                />
              </label>
              <label>
                Phone
                <input
                  value={staffForm.phone}
                  onChange={(event) => setStaffForm({ ...staffForm, phone: event.target.value })}
                  maxLength={32}
                  placeholder="Optional contact number"
                />
              </label>
              <label className="staff-account-field">
                Link school account{' '}
                <span className="optional-label">Required before assigning teaching classes</span>
                <select
                  value={staffForm.userId}
                  onChange={(event) => {
                    const user = availableUsers.find((row) => row.id === event.target.value);
                    setStaffForm({
                      ...staffForm,
                      userId: event.target.value,
                      fullName: staffForm.fullName || user?.fullName || '',
                    });
                  }}
                >
                  <option value="">Create without login account</option>
                  {availableUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.fullName} · {user.email}
                    </option>
                  ))}
                </select>
              </label>
              <button className="primary-action" type="submit" disabled={saving}>
                {saving ? 'Creating…' : 'Create staff record'}
              </button>
            </form>
          </section>
        ) : null}

        <section className="student-form-card staff-directory-panel">
          <div className="form-card-heading">
            <div>
              <p className="eyebrow">STAFF</p>
              <h3>School directory</h3>
            </div>
            <span className="fee-card-count">{filteredStaff.length} shown</span>
          </div>
          <div className="staff-directory-toolbar">
            <label htmlFor="staff-directory-search">Search staff</label>
            <input
              id="staff-directory-search"
              type="search"
              value={staffSearch}
              onChange={(event) => setStaffSearch(event.target.value)}
              placeholder="Name, role, department or phone"
            />
          </div>
          {filteredStaff.map((record) => (
            <article className="staff-directory-row" key={record.id}>
              <div className="staff-directory-person">
                <span className="staff-avatar">{record.fullName.slice(0, 1).toUpperCase()}</span>
                <span>
                  <strong>{record.fullName}</strong>
                  <small>
                    {record.designation ?? 'Staff'}
                    {record.department ? ` · ${record.department}` : ''}
                  </small>
                  <small>
                    {record.userId ? 'School account linked' : 'No login account linked'}
                  </small>
                </span>
              </div>
              <div className="staff-directory-actions">
                <span
                  className={`student-status ${record.employmentStatus === 'active' ? 'status-active' : 'status-inactive'}`}
                >
                  {record.employmentStatus}
                </span>
                {canUpdateStaff && !record.userId ? (
                  <select
                    aria-label={`Link account for ${record.fullName}`}
                    defaultValue=""
                    disabled={saving}
                    onChange={(event) => void updateStaffUser(record, event.target.value)}
                  >
                    <option value="">Link account…</option>
                    {availableUsers.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.email}
                      </option>
                    ))}
                  </select>
                ) : null}
                {canArchiveStaff && record.employmentStatus === 'active' ? (
                  <>
                    <input
                      aria-label={`Archive effective date for ${record.fullName}`}
                      type="date"
                      value={archiveDates[record.id] || today()}
                      onChange={(event) =>
                        setArchiveDates((current) => ({
                          ...current,
                          [record.id]: event.target.value,
                        }))
                      }
                    />
                    <button
                      className="secondary-button"
                      onClick={() => void archiveStaff(record)}
                      disabled={saving}
                    >
                      Archive
                    </button>
                  </>
                ) : null}
              </div>
            </article>
          ))}
          {!staffRows.length ? <p className="fee-muted">No staff records yet.</p> : null}
          {staffRows.length > 0 && !filteredStaff.length ? (
            <p className="fee-muted">No staff members match “{staffSearch}”. Try another search.</p>
          ) : null}
        </section>

        {canManageAssignments ? (
          <section className="student-form-card teacher-assignment-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">TEACHING SCOPE</p>
                <h3>Assign teachers to classes</h3>
              </div>
            </div>
            <form className="teacher-assignment-form" onSubmit={createAssignment}>
              <label>
                Teacher
                <select
                  value={assignmentForm.staffId}
                  onChange={(event) =>
                    setAssignmentForm({ ...assignmentForm, staffId: event.target.value })
                  }
                  required
                >
                  <option value="">Select linked teacher</option>
                  {staffRows
                    .filter((record) => record.userId && record.employmentStatus === 'active')
                    .map((record) => (
                      <option key={record.id} value={record.id}>
                        {record.fullName}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Academic session
                <select
                  value={sessionId}
                  onChange={(event) => {
                    setSessionId(event.target.value);
                    void loadSessionClasses(slug, event.target.value).catch((cause: unknown) =>
                      setError(
                        cause instanceof Error ? cause.message : 'Unable to load class offerings.',
                      ),
                    );
                  }}
                  required
                >
                  <option value="">Select session</option>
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
                  value={assignmentForm.classOfferingId}
                  onChange={(event) =>
                    setAssignmentForm({
                      ...assignmentForm,
                      classOfferingId: event.target.value,
                      sectionOfferingId: '',
                    })
                  }
                  required
                >
                  <option value="">Select class</option>
                  {classes.map((item) => (
                    <option key={item.offeringId} value={item.offeringId}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {selectedClass?.sectionsEnabled ? (
                <label>
                  Section
                  <select
                    value={assignmentForm.sectionOfferingId}
                    onChange={(event) =>
                      setAssignmentForm({
                        ...assignmentForm,
                        sectionOfferingId: event.target.value,
                      })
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
              <label>
                Starts on
                <input
                  type="date"
                  value={assignmentForm.startsOn}
                  onChange={(event) =>
                    setAssignmentForm({ ...assignmentForm, startsOn: event.target.value })
                  }
                  required
                />
              </label>
              <label>
                Ends on <span className="optional-label">Optional</span>
                <input
                  type="date"
                  value={assignmentForm.endsOn}
                  onChange={(event) =>
                    setAssignmentForm({ ...assignmentForm, endsOn: event.target.value })
                  }
                />
              </label>
              <button
                className="primary-action"
                type="submit"
                disabled={saving || !assignmentForm.staffId || !assignmentForm.classOfferingId}
              >
                Create assignment
              </button>
            </form>
            <div className="teacher-assignment-list">
              {assignments.map((assignment) => (
                <article className="teacher-assignment-row" key={assignment.id}>
                  <div>
                    <strong>{assignment.staffName}</strong>
                    <small>
                      {assignment.className}
                      {assignment.sectionLabel
                        ? ` · ${assignment.sectionLabel}`
                        : ' · Whole class'}{' '}
                      ·{' '}
                      {academicSessions.find(
                        (session) => session.id === assignment.academicSessionId,
                      )?.name ?? 'Academic session'}
                    </small>
                    <small>
                      {assignment.startsOn} – {assignment.endsOn ?? 'No end date'}
                    </small>
                  </div>
                  {!assignment.endsOn ? (
                    <button
                      className="secondary-button"
                      onClick={() => void endAssignment(assignment)}
                      disabled={saving}
                    >
                      End today
                    </button>
                  ) : (
                    <span className="student-status status-inactive">Ended</span>
                  )}
                </article>
              ))}
              {!assignments.length ? (
                <p className="fee-muted">No teacher assignments yet.</p>
              ) : null}
            </div>
          </section>
        ) : null}
      </section>
    </main>
  );
}
