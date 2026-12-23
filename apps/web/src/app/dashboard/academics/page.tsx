'use client';

import { apiFetch } from '../../lib/api-client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../components/workspace-loading';
import styles from './academics.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type Workspace = {
  user: { id: string; email: string; fullName: string };
  institution: { id: string; name: string; slug: string; roles: string[]; permissions: string[] };
};
type ApiResult<T> = { data?: T; error?: { message?: string } };
type Session = { id: string; name: string; startsOn: string; endsOn: string; status: string };
type SchoolClass = {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  offeringId: string | null;
  academicSessionId: string | null;
  sectionsEnabled: boolean | null;
};

export default function AcademicsPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [selectedSession, setSelectedSession] = useState('');
  const [sessionName, setSessionName] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [editSessionName, setEditSessionName] = useState('');
  const [editStartsOn, setEditStartsOn] = useState('');
  const [editEndsOn, setEditEndsOn] = useState('');
  const [className, setClassName] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [sectionsEnabled, setSectionsEnabled] = useState(true);
  const [sectionClass, setSectionClass] = useState('');
  const [sectionCode, setSectionCode] = useState('');
  const [sectionLabel, setSectionLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const permissions = workspace?.institution.permissions ?? [];
  const canManageSessions = permissions.includes('academic_session.manage');
  const canManageClasses = permissions.includes('class_section.manage');
  const canReadAcademics = permissions.includes('class_section.read');

  async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    const response = await apiFetch(`${API_URL}/api/v1/${path}`, {
      method,
      credentials: 'include',
      headers: {
        ...(slug ? { 'x-institution-slug': slug } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
    });
    const result = (await response.json()) as ApiResult<T>;
    if (!response.ok || result.data === undefined)
      throw new Error(result.error?.message ?? 'The request could not be completed.');
    return result.data;
  }

  async function loadSessions() {
    if (!permissions.includes('academic_session.read')) return;
    const rows = await request<Session[]>('school/academic-sessions');
    setSessions(rows);
    setSelectedSession(
      (current) => current || rows.find((row) => row.status === 'active')?.id || rows[0]?.id || '',
    );
  }

  async function loadClasses(sessionId = selectedSession) {
    if (!permissions.includes('class_section.read')) return;
    const query = sessionId ? `?academicSessionId=${encodeURIComponent(sessionId)}` : '';
    setClasses(await request<SchoolClass[]>(`school/classes${query}`));
  }

  useEffect(() => {
    let active = true;
    async function initialize() {
      const slug = sessionStorage.getItem('schoovanta_institution_slug');
      if (!slug) {
        router.replace('/login');
        return;
      }
      try {
        const response = await apiFetch(`${API_URL}/api/v1/auth/me`, {
          credentials: 'include',
          headers: { 'x-institution-slug': slug },
          cache: 'no-store',
        });
        const result = (await response.json()) as ApiResult<Workspace>;
        if (!response.ok || !result.data) {
          sessionStorage.removeItem('schoovanta_institution_slug');
          router.replace('/login');
          return;
        }
        if (!active) return;
        setWorkspace(result.data);
        const granted = result.data.institution.permissions;
        if (granted.includes('academic_session.read')) {
          const rows = await request<Session[]>('school/academic-sessions');
          if (!active) return;
          setSessions(rows);
          const initial = rows.find((row) => row.status === 'active')?.id || rows[0]?.id || '';
          setSelectedSession(initial);
          if (granted.includes('class_section.read')) {
            const query = initial ? `?academicSessionId=${encodeURIComponent(initial)}` : '';
            setClasses(await request<SchoolClass[]>(`school/classes${query}`));
          }
        } else if (granted.includes('class_section.read')) {
          setClasses(await request<SchoolClass[]>('school/classes'));
        }
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load academic setup.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => {
      active = false;
    };
  }, [router]);

  async function runAction(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
      await loadSessions();
      await loadClasses();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The operation failed.');
    } finally {
      setBusy(false);
    }
  }

  const selectedSessionRecord = sessions.find((session) => session.id === selectedSession);

  function selectSession(session: Session) {
    setSelectedSession(session.id);
    setEditSessionName(session.name);
    setEditStartsOn(session.startsOn);
    setEditEndsOn(session.endsOn);
  }

  function suggestAcademicYearEnd(start: string): string {
    if (!/^\d{4}-04-01$/.test(start)) return '';
    return `${Number(start.slice(0, 4)) + 1}-03-31`;
  }

  async function runSessionLifecycle(
    session: Session,
    action: 'activate' | 'deactivate' | 'archive',
  ) {
    const confirmMessages: Record<typeof action, string> = {
      activate: `Activate academic session "${session.name}" (${session.startsOn} to ${session.endsOn})? Only one session can be active at a time.`,
      deactivate: `Complete/deactivate active academic session "${session.name}"?`,
      archive: `Archive completed academic session "${session.name}"? Archived sessions remain read-only.`,
    };
    if (typeof window !== 'undefined' && !window.confirm(confirmMessages[action])) return;
    await runAction(async () => {
      const updated = await request<Session>(
        `school/academic-sessions/${session.id}/${action}`,
        'POST',
      );
      await loadSessions();
      await loadClasses(updated.id);
    }, `Academic session ${action}d.`);
  }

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

  if (loading) return <WorkspaceLoading label="Loading academic setup" />;
  if (!workspace)
    return <main className={styles.state}>{error || 'School workspace unavailable.'}</main>;

  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={workspace.user}
        institution={workspace.institution}
        activePath="/dashboard/academics"
        onSignOut={signOut}
      />
      <section id="workspace-main" className={`dashboard-main ${styles.main}`}>
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{workspace.institution.name}</span>
            <h1>Academic setup</h1>
          </div>
          <span className="role-chip">School operations</span>
        </header>
        <div className={styles.intro}>
          <p className="eyebrow">ACADEMIC FOUNDATION</p>
          <h2>Organise the school year.</h2>
          <p>
            Configure academic sessions, classes and sections used by student placements, teacher
            assignments and attendance.
          </p>
        </div>
        {notice ? (
          <p className={styles.success} role="status">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}

        <section className={styles.panel}>
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.kicker}>01 / ACADEMIC CALENDAR</p>
              <h2>Academic sessions</h2>
            </div>
            <span>{sessions.length} configured</span>
          </div>
          {sessions.length ? (
            <div className={styles.sessionList}>
              {sessions.map((session) => (
                <button
                  type="button"
                  key={session.id}
                  className={`${styles.session} ${selectedSession === session.id ? styles.selected : ''}`}
                  onClick={() => selectSession(session)}
                >
                  <span>
                    <strong>{session.name}</strong>
                    <small>
                      {session.startsOn} — {session.endsOn}
                    </small>
                  </span>
                  <span className={styles.status}>{session.status}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className={styles.empty}>No academic sessions are configured yet.</p>
          )}
          {canManageSessions ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(async () => {
                  const created = await request<Session>('school/academic-sessions', 'POST', {
                    name: sessionName,
                    startsOn,
                    endsOn,
                  });
                  setSessionName('');
                  setStartsOn('');
                  setEndsOn('');
                  setSelectedSession(created.id);
                  await loadClasses(created.id);
                }, 'Academic session created.');
              }}
            >
              <label>
                Session name
                <input
                  required
                  maxLength={80}
                  value={sessionName}
                  onChange={(event) => setSessionName(event.target.value)}
                  placeholder="2027–28"
                />
              </label>
              <label>
                Starts on (April 1)
                <input
                  required
                  type="date"
                  value={startsOn}
                  onChange={(event) => {
                    const nextStart = event.target.value;
                    setStartsOn(nextStart);
                    const suggestedEnd = suggestAcademicYearEnd(nextStart);
                    if (suggestedEnd) setEndsOn(suggestedEnd);
                  }}
                />
              </label>
              <label>
                Ends on (March 31)
                <input
                  required
                  type="date"
                  min={startsOn || undefined}
                  value={endsOn}
                  onChange={(event) => setEndsOn(event.target.value)}
                />
              </label>
              <button className={styles.primary} disabled={busy}>
                Create session
              </button>
            </form>
          ) : null}
          {canManageSessions && selectedSessionRecord ? (
            <div style={{ marginTop: '16px', display: 'grid', gap: '12px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                <strong>Selected: {selectedSessionRecord.name}</strong>
                <span className={styles.status}>{selectedSessionRecord.status}</span>
                {selectedSessionRecord.status === 'planned' ? (
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={busy}
                    onClick={() => void runSessionLifecycle(selectedSessionRecord, 'activate')}
                  >
                    Activate session
                  </button>
                ) : null}
                {selectedSessionRecord.status === 'active' ? (
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={busy}
                    onClick={() => void runSessionLifecycle(selectedSessionRecord, 'deactivate')}
                  >
                    Complete / Deactivate
                  </button>
                ) : null}
                {selectedSessionRecord.status === 'completed' ? (
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={busy}
                    onClick={() => void runSessionLifecycle(selectedSessionRecord, 'archive')}
                  >
                    Archive session
                  </button>
                ) : null}
              </div>
              {selectedSessionRecord.status === 'planned' ? (
                <form
                  className={styles.form}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void runAction(async () => {
                      await request<Session>(
                        `school/academic-sessions/${selectedSessionRecord.id}`,
                        'PATCH',
                        {
                          name: editSessionName || selectedSessionRecord.name,
                          startsOn: editStartsOn || selectedSessionRecord.startsOn,
                          endsOn: editEndsOn || selectedSessionRecord.endsOn,
                        },
                      );
                      await loadSessions();
                    }, 'Planned academic session updated.');
                  }}
                >
                  <label>
                    Edit planned name
                    <input
                      required
                      maxLength={80}
                      value={editSessionName || selectedSessionRecord.name}
                      onChange={(event) => setEditSessionName(event.target.value)}
                    />
                  </label>
                  <label>
                    Edit starts on
                    <input
                      required
                      type="date"
                      value={editStartsOn || selectedSessionRecord.startsOn}
                      onChange={(event) => {
                        const nextStart = event.target.value;
                        setEditStartsOn(nextStart);
                        const suggestedEnd = suggestAcademicYearEnd(nextStart);
                        if (suggestedEnd) setEditEndsOn(suggestedEnd);
                      }}
                    />
                  </label>
                  <label>
                    Edit ends on
                    <input
                      required
                      type="date"
                      value={editEndsOn || selectedSessionRecord.endsOn}
                      onChange={(event) => setEditEndsOn(event.target.value)}
                    />
                  </label>
                  <button className={styles.primary} disabled={busy}>
                    Save planned session
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.kicker}>02 / CLASS STRUCTURE</p>
              <h2>Classes and sections</h2>
            </div>
            <span>{classes.length} classes</span>
          </div>
          <div className={styles.filter}>
            <label htmlFor="academic-session">View academic session</label>
            <select
              id="academic-session"
              value={selectedSession}
              onChange={(event) => {
                const nextSession = event.target.value;
                setSelectedSession(nextSession);
                void loadClasses(nextSession).catch((cause: unknown) =>
                  setError(cause instanceof Error ? cause.message : 'Unable to load classes.'),
                );
              }}
            >
              <option value="">All sessions</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          </div>
          {classes.length ? (
            <div className={styles.classList}>
              {classes.map((item) => (
                <article className={styles.classRow} key={item.id}>
                  <span className={styles.order}>{String(item.sortOrder).padStart(2, '0')}</span>
                  <div>
                    <strong>{item.name}</strong>
                    <small>
                      {item.offeringId
                        ? item.sectionsEnabled
                          ? 'Sections enabled'
                          : 'Single class group'
                        : 'Not offered in this session'}
                    </small>
                  </div>
                  <span className={item.isActive ? styles.status : styles.muted}>
                    {item.isActive ? 'Active' : 'Inactive'}
                  </span>
                </article>
              ))}
            </div>
          ) : (
            <p className={styles.empty}>No classes are available for this selection.</p>
          )}
          {canManageClasses ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(async () => {
                  const created = await request<{ id: string }>('school/classes', 'POST', {
                    name: className,
                    sortOrder: Number(sortOrder),
                  });
                  setClassName('');
                  if (selectedSession)
                    await request('school/class-offerings', 'POST', {
                      schoolClassId: created.id,
                      academicSessionId: selectedSession,
                      sectionsEnabled,
                    });
                }, 'Class saved.');
              }}
            >
              <label>
                Class name
                <input
                  required
                  maxLength={80}
                  value={className}
                  onChange={(event) => setClassName(event.target.value)}
                  placeholder="Class 1"
                />
              </label>
              <label>
                Display order
                <input
                  required
                  type="number"
                  min="0"
                  max="1000"
                  value={sortOrder}
                  onChange={(event) => setSortOrder(event.target.value)}
                />
              </label>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={sectionsEnabled}
                  onChange={(event) => setSectionsEnabled(event.target.checked)}
                />{' '}
                Enable sections
              </label>
              <button className={styles.primary} disabled={busy}>
                Add class
              </button>
            </form>
          ) : null}
          {canManageClasses &&
          selectedSession &&
          classes.some((item) => item.offeringId && item.sectionsEnabled) ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(async () => {
                  const offering = classes.find((item) => item.id === sectionClass)?.offeringId;
                  if (!offering) throw new Error('Choose a class with sections enabled.');
                  await request('school/sections', 'POST', {
                    classOfferingId: offering,
                    code: sectionCode,
                    label: sectionLabel,
                  });
                  setSectionCode('');
                  setSectionLabel('');
                }, 'Section added.');
              }}
            >
              <label>
                Class
                <select
                  required
                  value={sectionClass}
                  onChange={(event) => setSectionClass(event.target.value)}
                >
                  <option value="">Choose a class</option>
                  {classes
                    .filter((item) => item.offeringId && item.sectionsEnabled)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Section code
                <input
                  required
                  maxLength={40}
                  value={sectionCode}
                  onChange={(event) => setSectionCode(event.target.value)}
                  placeholder="A"
                />
              </label>
              <label>
                Section label
                <input
                  required
                  maxLength={40}
                  value={sectionLabel}
                  onChange={(event) => setSectionLabel(event.target.value)}
                  placeholder="Section A"
                />
              </label>
              <button className={styles.secondary} disabled={busy || !sectionClass}>
                Add section
              </button>
            </form>
          ) : null}
        </section>
        {!canReadAcademics && !canManageClasses && !canManageSessions ? (
          <p className={styles.empty}>
            Your account does not have permission to view or manage academic setup.
          </p>
        ) : null}
      </section>
    </main>
  );
}
