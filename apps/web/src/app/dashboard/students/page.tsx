'use client';

import { apiFetch } from '../../lib/api-client';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../components/workspace-loading';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type ApiResult<T> = {
  data?: T;
  meta?: { total?: number; page?: number; totalPages?: number };
  error?: { message?: string };
};
type Session = { id: string; name: string; startsOn: string; endsOn: string; status: string };
type ClassOffering = {
  id: string;
  name: string;
  offeringId: string | null;
  academicSessionId: string | null;
  sectionsEnabled: boolean | null;
};
type Section = {
  id: string;
  classOfferingId: string;
  label: string;
  className: string;
  sectionCode: string;
};
type Guardian = {
  relationshipId: string;
  relationship: string;
  isPrimary: boolean;
  verifiedAt: string | null;
  verificationMethod: string | null;
  verifiedByUserId: string | null;
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
};
type Student = {
  id: string;
  enrollmentId?: string | null;
  admissionNumber: string | null;
  fullName: string;
  admissionDate: string;
  status: string;
  className: string | null;
  sectionLabel: string | null;
};
type ImportBatchSummary = {
  id: string;
  status: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
  duplicateRows: number;
  likelyDuplicateRows?: number;
};
type ImportReconciliationRow = {
  rowId: string;
  rowNumber: number;
  admissionNo: string;
  fullName: string;
  outcome: string | null;
  errorMessage: string | null;
};
type ImportReconciliationReport = {
  batchId: string;
  status: string;
  totalRows: number;
  counts: { created: number; skipped: number; conflict: number; failed: number; pending: number };
  rows: ImportReconciliationRow[];
};
type Workspace = {
  user: { id: string; fullName: string; email: string };
  institution: { name: string; slug: string; roles: string[]; permissions: string[] };
};

const verificationMethodLabels: Record<string, string> = {
  in_person: 'In-person confirmation',
  school_record: 'Existing school records',
  document_sighted: 'Document reviewed (no copy retained)',
  phone_confirmation: 'Phone confirmation',
  other_approved_process: 'Other school-approved process',
};

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function StudentsPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [offerings, setOfferings] = useState<ClassOffering[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const requestSequence = useRef(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [csvContent, setCsvContent] = useState(
    'admissionNo,fullName,admissionDate,classOfferingId,sectionOfferingId\n',
  );
  const [importBatch, setImportBatch] = useState<ImportBatchSummary | null>(null);
  const [importReport, setImportReport] = useState<ImportReconciliationReport | null>(null);
  const [importResolutions, setImportResolutions] = useState<Record<string, 'skip' | 'create'>>({});
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);
  const [guardiansByStudent, setGuardiansByStudent] = useState<Record<string, Guardian[]>>({});
  const [guardianLoading, setGuardianLoading] = useState(false);
  const [guardianSavingId, setGuardianSavingId] = useState<string | null>(null);
  const [verificationMethods, setVerificationMethods] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    admissionNumber: '',
    fullName: '',
    dateOfBirth: '',
    admissionDate: today(),
    classOfferingId: '',
    sectionOfferingId: '',
    placementStartsOn: today(),
    guardianName: '',
    guardianPhone: '',
    guardianRelationship: 'Parent',
  });

  const selectedOffering = useMemo(
    () => offerings.find((item) => item.offeringId === form.classOfferingId),
    [offerings, form.classOfferingId],
  );
  const availableSections = useMemo(
    () => sections.filter((item) => item.classOfferingId === form.classOfferingId),
    [sections, form.classOfferingId],
  );

  const loadStudents = useCallback(
    async (
      slug: string,
      selectedSession: string,
      query = '',
      selectedPage = 1,
      selectedClassOfferingId = '',
      selectedStatus = '',
    ) => {
      const requestId = ++requestSequence.current;
      const params = new URLSearchParams({ page: String(selectedPage), pageSize: '25' });
      if (selectedSession) params.set('academicSessionId', selectedSession);
      if (query.trim()) params.set('q', query.trim());
      if (selectedClassOfferingId) params.set('classOfferingId', selectedClassOfferingId);
      if (selectedStatus) params.set('status', selectedStatus);
      const response = await apiFetch(`${API_URL}/api/v1/people/students?${params}`, {
        credentials: 'include',
        headers: { 'x-institution-slug': slug },
        cache: 'no-store',
      });
      const result = (await response.json()) as ApiResult<Student[]>;
      if (!response.ok) throw new Error(result.error?.message ?? 'Unable to load student records.');
      if (requestId !== requestSequence.current) return;
      setStudents(result.data ?? []);
      setTotal(result.meta?.total ?? 0);
      setPage(result.meta?.page ?? selectedPage);
      setTotalPages(result.meta?.totalPages ?? 1);
    },
    [],
  );

  const loadSessionData = useCallback(async (slug: string, selectedSession: string) => {
    const headers = { 'x-institution-slug': slug };
    const [classResponse, sectionResponse] = await Promise.all([
      apiFetch(`${API_URL}/api/v1/school/classes?academicSessionId=${selectedSession}`, {
        credentials: 'include',
        headers,
        cache: 'no-store',
      }),
      apiFetch(`${API_URL}/api/v1/school/sections?academicSessionId=${selectedSession}`, {
        credentials: 'include',
        headers,
        cache: 'no-store',
      }),
    ]);
    const classResult = (await classResponse.json()) as ApiResult<ClassOffering[]>;
    const sectionResult = (await sectionResponse.json()) as ApiResult<Section[]>;
    if (!classResponse.ok || !sectionResponse.ok)
      throw new Error('Unable to load class and section options.');
    const classRows = (classResult.data ?? []).filter((row) => row.offeringId);
    setOfferings(classRows);
    setSections(sectionResult.data ?? []);
    setForm((current) => ({
      ...current,
      classOfferingId: classRows[0]?.offeringId ?? '',
      sectionOfferingId: '',
    }));
  }, []);

  useEffect(() => {
    let active = true;
    async function bootstrapWorkspace() {
      let sessionSelected = false;
      const slug = sessionStorage.getItem('schoovanta_institution_slug');
      if (!slug) {
        router.replace('/login');
        return;
      }
      try {
        const [contextResponse, sessionsResponse] = await Promise.all([
          apiFetch(`${API_URL}/api/v1/auth/me`, {
            credentials: 'include',
            headers: { 'x-institution-slug': slug },
            cache: 'no-store',
          }),
          apiFetch(`${API_URL}/api/v1/school/academic-sessions`, {
            credentials: 'include',
            headers: { 'x-institution-slug': slug },
            cache: 'no-store',
          }),
        ]);
        const contextResult = (await contextResponse.json()) as ApiResult<Workspace>;
        const sessionResult = (await sessionsResponse.json()) as ApiResult<Session[]>;
        if (!active) return;
        if (!contextResponse.ok || !contextResult.data) {
          sessionStorage.removeItem('schoovanta_institution_slug');
          router.replace('/login');
          return;
        }
        if (!sessionsResponse.ok) throw new Error('Unable to load academic sessions.');
        setWorkspace(contextResult.data);
        const rows = sessionResult.data ?? [];
        setSessions(rows);
        const selected = rows.find((row) => row.status === 'active') ?? rows[0];
        if (selected) {
          sessionSelected = true;
          setSessionId(selected.id);
          await loadSessionData(slug, selected.id);
        }
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof Error ? cause.message : 'Unable to load the student workspace.',
          );
          setLoading(false);
        }
      } finally {
        if (active && !sessionSelected) setLoading(false);
      }
    }
    void bootstrapWorkspace();
    return () => {
      active = false;
    };
  }, [loadSessionData, router]);

  useEffect(() => {
    if (!workspace || !sessionId) return;
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) return;
    let active = true;
    const timer = window.setTimeout(
      () => {
        setLoading(true);
        setError('');
        void loadStudents(slug, sessionId, search, 1, classFilter, statusFilter)
          .catch((cause) => {
            if (active)
              setError(cause instanceof Error ? cause.message : 'Unable to load student records.');
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      },
      search ? 300 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
      requestSequence.current += 1;
    };
  }, [classFilter, loadStudents, search, sessionId, statusFilter, workspace]);

  async function changeSession(nextSessionId: string) {
    setPage(1);
    setSessionId(nextSessionId);
    setSearch('');
    setClassFilter('');
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) return;
    setLoading(true);
    setError('');
    try {
      await loadSessionData(slug, nextSessionId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load this session.');
      setLoading(false);
    }
  }

  async function changePage(nextPage: number) {
    if (nextPage < 1 || nextPage > totalPages || nextPage === page) return;
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) return;
    setLoading(true);
    setError('');
    try {
      await loadStudents(slug, sessionId, search, nextPage, classFilter, statusFilter);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to change student page.');
    } finally {
      setLoading(false);
    }
  }

  async function loadGuardians(studentId: string) {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) return;
    setGuardianLoading(true);
    setError('');
    try {
      const response = await apiFetch(
        API_URL + '/api/v1/people/students/' + studentId + '/guardians',
        {
          credentials: 'include',
          headers: { 'x-institution-slug': slug },
          cache: 'no-store',
        },
      );
      const result = (await response.json()) as ApiResult<Guardian[]>;
      if (!response.ok) throw new Error(result.error?.message ?? 'Unable to load guardians.');
      setGuardiansByStudent((current) => ({ ...current, [studentId]: result.data ?? [] }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load guardians.');
    } finally {
      setGuardianLoading(false);
    }
  }

  async function toggleGuardians(studentId: string) {
    if (expandedStudentId === studentId) {
      setExpandedStudentId(null);
      return;
    }
    setExpandedStudentId(studentId);
    await loadGuardians(studentId);
  }

  async function verifyGuardian(studentId: string, relationshipId: string) {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) return;
    setGuardianSavingId(relationshipId);
    setError('');
    setSuccess('');
    try {
      const response = await apiFetch(
        API_URL +
          '/api/v1/people/students/' +
          studentId +
          '/guardians/' +
          relationshipId +
          '/verify',
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'x-institution-slug': slug },
          body: JSON.stringify({
            verificationMethod: verificationMethods[relationshipId] || 'in_person',
          }),
        },
      );
      const result = (await response.json()) as ApiResult<Guardian>;
      if (!response.ok)
        throw new Error(result.error?.message ?? 'Unable to verify this guardian relationship.');
      await loadGuardians(studentId);
      setSuccess('Guardian relationship verified and recorded.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to verify this guardian.');
    } finally {
      setGuardianSavingId(null);
    }
  }

  async function createStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug || !sessionId || !form.classOfferingId) return;
    setSaving(true);
    setError('');
    setSuccess('');
    const payload: Record<string, unknown> = {
      admissionNumber: form.admissionNumber.trim() || undefined,
      fullName: form.fullName.trim(),
      dateOfBirth: form.dateOfBirth || undefined,
      admissionDate: form.admissionDate,
      academicSessionId: sessionId,
      classOfferingId: form.classOfferingId,
      sectionOfferingId: form.sectionOfferingId || undefined,
      placementStartsOn: form.placementStartsOn,
    };
    if (form.guardianName.trim())
      payload.guardian = {
        fullName: form.guardianName.trim(),
        phone: form.guardianPhone.trim() || undefined,
        relationship: form.guardianRelationship,
      };
    try {
      const response = await apiFetch(`${API_URL}/api/v1/people/students`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-institution-slug': slug },
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as ApiResult<Student>;
      if (!response.ok) throw new Error(result.error?.message ?? 'Unable to admit this student.');
      setSuccess(`${form.fullName} was admitted successfully.`);
      setShowForm(false);
      setForm((current) => ({
        ...current,
        admissionNumber: '',
        fullName: '',
        dateOfBirth: '',
        guardianName: '',
        guardianPhone: '',
      }));
      await loadStudents(slug, sessionId, search, page, classFilter, statusFilter);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to admit this student.');
    } finally {
      setSaving(false);
    }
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

  if (loading && !workspace) return <WorkspaceLoading label="Opening student records" />;
  if (!workspace)
    return (
      <main className="dashboard-loading">{error || 'No school workspace is available.'}</main>
    );
  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={workspace.user}
        institution={workspace.institution}
        activePath="/dashboard/students"
        onSignOut={signOut}
      />

      <section id="workspace-main" className="dashboard-main students-main">
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{workspace.institution.name}</span>
            <h1>Students</h1>
          </div>
          <div className="topbar-meta">
            {sessions.find((session) => session.id === sessionId) ? (
              <span className="session-chip">
                {sessions.find((session) => session.id === sessionId)?.name}
              </span>
            ) : null}
            <span className="role-chip">
              {workspace.institution.roles.join(' · ').replaceAll('_', ' ')}
            </span>
          </div>
        </header>
        <div className="students-heading">
          <div>
            <p className="eyebrow">STUDENT RECORDS</p>
            <h2>Admissions & enrollment</h2>
            <p>Manage student profiles, class placement and guardian details.</p>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            {workspace.institution.permissions.includes('student.import') ? (
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setShowImport((value) => !value);
                  setError('');
                }}
              >
                Import CSV
              </button>
            ) : null}
            <button
              className="primary-action"
              onClick={() => {
                setShowForm((value) => !value);
                setError('');
              }}
            >
              ＋ Add student
            </button>
          </div>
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

        {showImport ? (
          <section className="student-form-card" aria-label="Student CSV import">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">BULK STAGING</p>
                <h3>Import students from CSV</h3>
              </div>
              <button
                type="button"
                className="icon-close"
                aria-label="Close import panel"
                onClick={() => setShowImport(false)}
              >
                ×
              </button>
            </div>
            <div className="student-form-grid">
              <label style={{ gridColumn: '1 / -1' }}>
                CSV file or pasted CSV rows (max 1,000 rows)
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (file) setCsvContent(await file.text());
                  }}
                />
              </label>
              <label style={{ gridColumn: '1 / -1' }}>
                CSV content
                <textarea
                  rows={5}
                  value={csvContent}
                  onChange={(event) => setCsvContent(event.target.value)}
                  style={{ width: '100%', fontFamily: 'monospace', padding: '0.6rem' }}
                />
              </label>
            </div>
            <div
              style={{ display: 'flex', gap: '0.75rem', marginTop: '0.75rem', flexWrap: 'wrap' }}
            >
              <button
                type="button"
                className="secondary-button"
                disabled={importing || !sessionId || !csvContent.trim()}
                onClick={async () => {
                  const slug = sessionStorage.getItem('schoovanta_institution_slug');
                  if (!slug) return;
                  setImporting(true);
                  setError('');
                  setSuccess('');
                  try {
                    const res = await apiFetch(`${API_URL}/api/v1/imports/batches`, {
                      method: 'POST',
                      credentials: 'include',
                      headers: {
                        'Content-Type': 'application/json',
                        'x-institution-slug': slug,
                      },
                      body: JSON.stringify({ academicSessionId: sessionId, csvContent }),
                    });
                    const staged = (await res.json()) as ApiResult<ImportBatchSummary>;
                    if (!res.ok || !staged.data) {
                      throw new Error(staged.error?.message ?? 'Unable to stage CSV import.');
                    }
                    setImportBatch(staged.data);
                    const repRes = await apiFetch(
                      `${API_URL}/api/v1/imports/batches/${staged.data.id}/reconciliation`,
                      { credentials: 'include', headers: { 'x-institution-slug': slug } },
                    );
                    const repJson = (await repRes.json()) as ApiResult<ImportReconciliationReport>;
                    if (repRes.ok && repJson.data) setImportReport(repJson.data);
                    setSuccess(
                      `Import batch staged (${staged.data.validRows} valid, ${staged.data.errorRows} errors, ${staged.data.likelyDuplicateRows ?? 0} likely duplicates).`,
                    );
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : 'Unable to stage CSV.');
                  } finally {
                    setImporting(false);
                  }
                }}
              >
                {importing ? 'Staging…' : 'Stage & validate CSV'}
              </button>

              {importBatch &&
              (importBatch.status === 'validated' || importBatch.status === 'review_required') &&
              workspace.institution.permissions.includes('student.import.approve') ? (
                <button
                  type="button"
                  className="primary-action"
                  disabled={importing}
                  onClick={async () => {
                    const slug = sessionStorage.getItem('schoovanta_institution_slug');
                    if (!slug) return;
                    setImporting(true);
                    setError('');
                    try {
                      const resolutions = Object.entries(importResolutions).map(
                        ([rowId, decision]) => ({ rowId, decision }),
                      );
                      const appRes = await apiFetch(
                        `${API_URL}/api/v1/imports/batches/${importBatch.id}/approve`,
                        {
                          method: 'POST',
                          credentials: 'include',
                          headers: {
                            'Content-Type': 'application/json',
                            'x-institution-slug': slug,
                          },
                          body: JSON.stringify({ resolutions }),
                        },
                      );
                      const appJson = (await appRes.json()) as ApiResult<{ approved: boolean }>;
                      if (!appRes.ok) {
                        throw new Error(appJson.error?.message ?? 'Unable to approve import.');
                      }
                      const comRes = await apiFetch(
                        `${API_URL}/api/v1/imports/batches/${importBatch.id}/commit`,
                        {
                          method: 'POST',
                          credentials: 'include',
                          headers: {
                            'Content-Type': 'application/json',
                            'x-institution-slug': slug,
                          },
                          body: JSON.stringify({}),
                        },
                      );
                      const comJson = (await comRes.json()) as ApiResult<{
                        committedRows: number;
                      }>;
                      if (!comRes.ok || !comJson.data) {
                        throw new Error(comJson.error?.message ?? 'Unable to commit import.');
                      }
                      const repRes = await apiFetch(
                        `${API_URL}/api/v1/imports/batches/${importBatch.id}/reconciliation`,
                        { credentials: 'include', headers: { 'x-institution-slug': slug } },
                      );
                      const repJson =
                        (await repRes.json()) as ApiResult<ImportReconciliationReport>;
                      if (repRes.ok && repJson.data) {
                        setImportReport(repJson.data);
                        setImportBatch({ ...importBatch, status: repJson.data.status });
                      }
                      await loadStudents(slug, sessionId, search, 1, classFilter, statusFilter);
                      setSuccess(`Committed ${comJson.data.committedRows} imported student(s).`);
                    } catch (cause) {
                      setError(cause instanceof Error ? cause.message : 'Unable to commit import.');
                    } finally {
                      setImporting(false);
                    }
                  }}
                >
                  Approve & commit batch
                </button>
              ) : null}

              {importBatch ? (
                <a
                  className="secondary-button"
                  href={`${API_URL}/api/v1/imports/batches/${importBatch.id}/reconciliation?format=csv`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Download reconciliation CSV
                </a>
              ) : null}
            </div>

            {importReport ? (
              <div style={{ marginTop: '0.75rem' }}>
                <p className="fee-muted">
                  Batch status: <strong>{importReport.status}</strong> · Created:{' '}
                  {importReport.counts.created} · Skipped: {importReport.counts.skipped} · Pending:{' '}
                  {importReport.counts.pending}
                </p>
                {importReport.rows.map((row) => (
                  <div
                    key={row.rowId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.35rem 0',
                      borderBottom: '1px solid var(--border-subtle, #e2e8f0)',
                    }}
                  >
                    <span>
                      Row {row.rowNumber}: <strong>{row.admissionNo}</strong> — {row.fullName}{' '}
                      {row.errorMessage ? <small>({row.errorMessage})</small> : null}
                    </span>
                    <span>
                      {row.errorMessage?.includes('Likely duplicate') &&
                      importBatch?.status !== 'committed' ? (
                        <select
                          aria-label={`Resolution for row ${row.rowNumber}`}
                          value={importResolutions[row.rowId] ?? ''}
                          onChange={(event) => {
                            const val = event.target.value as 'skip' | 'create' | '';
                            if (!val) return;
                            setImportResolutions({ ...importResolutions, [row.rowId]: val });
                          }}
                        >
                          <option value="">Resolve duplicate…</option>
                          <option value="skip">Skip row</option>
                          <option value="create">Create anyway</option>
                        </select>
                      ) : (
                        <small>{row.outcome ?? 'staged'}</small>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {showForm ? (
          <form className="student-form-card" onSubmit={createStudent}>
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">NEW ADMISSION</p>
                <h3>Student information</h3>
              </div>
              <button
                type="button"
                className="icon-close"
                aria-label="Close form"
                onClick={() => setShowForm(false)}
              >
                ×
              </button>
            </div>
            <div className="student-form-grid">
              <label>
                Full name
                <input
                  value={form.fullName}
                  onChange={(event) => setForm({ ...form, fullName: event.target.value })}
                  placeholder="Student full name"
                  minLength={2}
                  maxLength={180}
                  required
                />
              </label>
              <label>
                Admission number <span className="optional-label">Optional</span>
                <input
                  value={form.admissionNumber}
                  onChange={(event) => setForm({ ...form, admissionNumber: event.target.value })}
                  placeholder="e.g. 2026/001"
                  maxLength={64}
                />
              </label>
              <label>
                Date of birth
                <input
                  type="date"
                  value={form.dateOfBirth}
                  onChange={(event) => setForm({ ...form, dateOfBirth: event.target.value })}
                />
              </label>
              <label>
                Admission date
                <input
                  type="date"
                  value={form.admissionDate}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      admissionDate: event.target.value,
                      placementStartsOn: event.target.value,
                    })
                  }
                  required
                />
              </label>
              <label>
                Academic session
                <select
                  value={sessionId}
                  onChange={(event) => void changeSession(event.target.value)}
                  required
                >
                  {sessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      {session.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Class
                <select
                  value={form.classOfferingId}
                  onChange={(event) =>
                    setForm({ ...form, classOfferingId: event.target.value, sectionOfferingId: '' })
                  }
                  required
                >
                  <option value="">Select class</option>
                  {offerings.map((item) => (
                    <option key={item.offeringId} value={item.offeringId ?? ''}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {selectedOffering?.sectionsEnabled ? (
                <label>
                  Section
                  <select
                    value={form.sectionOfferingId}
                    onChange={(event) =>
                      setForm({ ...form, sectionOfferingId: event.target.value })
                    }
                    required
                  >
                    <option value="">Select section</option>
                    {availableSections.map((section) => (
                      <option key={section.id} value={section.id}>
                        {section.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label>
                Placement start date
                <input
                  type="date"
                  value={form.placementStartsOn}
                  onChange={(event) => setForm({ ...form, placementStartsOn: event.target.value })}
                  required
                />
              </label>
            </div>
            <div className="guardian-form-heading">
              <h4>Primary guardian</h4>
              <span className="optional-label">Optional</span>
            </div>
            <div className="student-form-grid guardian-form-grid">
              <label>
                Guardian name
                <input
                  value={form.guardianName}
                  onChange={(event) => setForm({ ...form, guardianName: event.target.value })}
                  placeholder="Parent or guardian"
                  maxLength={180}
                />
              </label>
              <label>
                Phone number
                <input
                  value={form.guardianPhone}
                  onChange={(event) => setForm({ ...form, guardianPhone: event.target.value })}
                  placeholder="+91…"
                  maxLength={32}
                />
              </label>
              <label>
                Relationship
                <select
                  value={form.guardianRelationship}
                  onChange={(event) =>
                    setForm({ ...form, guardianRelationship: event.target.value })
                  }
                >
                  <option>Parent</option>
                  <option>Father</option>
                  <option>Mother</option>
                  <option>Guardian</option>
                  <option>Grandparent</option>
                  <option>Other</option>
                </select>
              </label>
            </div>
            <div className="form-actions">
              <button type="button" className="secondary-button" onClick={() => setShowForm(false)}>
                Cancel
              </button>
              <button
                className="primary-action"
                type="submit"
                disabled={saving || !offerings.length}
              >
                {saving ? 'Saving admission…' : 'Create student record'}
              </button>
            </div>
          </form>
        ) : null}

        <div className="students-toolbar">
          <div className="student-count">
            <strong>{total}</strong>
            <span>matching student records</span>
          </div>
          <div className="student-filters">
            <select
              aria-label="Academic session filter"
              value={sessionId}
              onChange={(event) => void changeSession(event.target.value)}
            >
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Class filter"
              value={classFilter}
              onChange={(event) => {
                setClassFilter(event.target.value);
                setPage(1);
                setLoading(true);
              }}
            >
              <option value="">All classes</option>
              {offerings.map((item) => (
                <option key={item.offeringId} value={item.offeringId ?? ''}>
                  {item.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Student status filter"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
                setLoading(true);
              }}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="withdrawn">Withdrawn</option>
              <option value="graduated">Graduated</option>
            </select>
            <input
              aria-label="Search students"
              placeholder="Search name or admission no…"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
                setLoading(true);
              }}
            />
          </div>
        </div>

        <div className="student-table-card">
          <div className="student-table-head">
            <span>STUDENT</span>
            <span>CLASS / SECTION</span>
            <span>ADMISSION DATE</span>
            <span>STATUS</span>
          </div>
          {loading ? (
            <div className="empty-students">Loading student records…</div>
          ) : students.length ? (
            students.map((student) => (
              <div
                className="student-row-group"
                key={student.id + '-' + (student.enrollmentId ?? 'none')}
              >
                <article
                  className="student-table-row"
                  key={`${student.id}-${student.enrollmentId ?? 'none'}`}
                >
                  <div className="student-identity">
                    <span className="student-avatar">
                      {student.fullName
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => part[0])
                        .join('')
                        .toUpperCase()}
                    </span>
                    <span>
                      <strong>{student.fullName}</strong>
                      <small>{student.admissionNumber || 'No admission number'}</small>
                      <button
                        type="button"
                        className="student-profile-link"
                        onClick={() => router.push(`/dashboard/students/${student.id}`)}
                      >
                        View profile
                      </button>
                      {workspace.institution.permissions.includes('guardian.read') ? (
                        <button
                          type="button"
                          className="guardian-toggle"
                          aria-expanded={expandedStudentId === student.id}
                          onClick={() => void toggleGuardians(student.id)}
                        >
                          {expandedStudentId === student.id ? 'Hide guardians' : 'Manage guardians'}
                        </button>
                      ) : null}
                    </span>
                  </div>
                  <span className="student-class">
                    {student.className || 'Not enrolled'}
                    {student.sectionLabel ? <small>Section {student.sectionLabel}</small> : null}
                  </span>
                  <span className="student-date">
                    {new Date(`${student.admissionDate}T00:00:00`).toLocaleDateString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                  <span>
                    <span className={`student-status status-${student.status}`}>
                      {student.status}
                    </span>
                  </span>
                </article>
                {expandedStudentId === student.id ? (
                  <section
                    className="guardian-management-panel"
                    aria-label="Guardian relationships"
                  >
                    <div className="guardian-management-heading">
                      <div>
                        <h3>Guardian relationship verification</h3>
                        <p>
                          Staff-only verification. No parent account or self-service access is
                          created.
                        </p>
                      </div>
                    </div>
                    {guardianLoading ? <p>Loading guardian records…</p> : null}
                    {!guardianLoading && (guardiansByStudent[student.id] ?? []).length === 0 ? (
                      <p>No guardian relationships are linked to this student.</p>
                    ) : null}
                    {(guardiansByStudent[student.id] ?? []).map((guardian) => (
                      <div className="guardian-management-row" key={guardian.relationshipId}>
                        <div>
                          <strong>{guardian.fullName}</strong>
                          <small>
                            {guardian.relationship}
                            {guardian.isPrimary ? ' · Primary' : ''}
                          </small>
                          {guardian.verifiedAt ? (
                            <small className="guardian-verified-status">
                              Verified ·{' '}
                              {guardian.verificationMethod
                                ? (verificationMethodLabels[guardian.verificationMethod] ??
                                  guardian.verificationMethod)
                                : 'Legacy verification'}{' '}
                              ·{' '}
                              {new Date(guardian.verifiedAt).toLocaleString('en-IN', {
                                dateStyle: 'medium',
                                timeStyle: 'short',
                              })}
                            </small>
                          ) : (
                            <small>Not verified</small>
                          )}
                        </div>
                        {!guardian.verifiedAt &&
                        workspace.institution.permissions.includes('guardian.update') ? (
                          <div className="guardian-verification-actions">
                            <label>
                              Verification process
                              <select
                                value={verificationMethods[guardian.relationshipId] ?? 'in_person'}
                                onChange={(event) =>
                                  setVerificationMethods((current) => ({
                                    ...current,
                                    [guardian.relationshipId]: event.target.value,
                                  }))
                                }
                              >
                                <option value="in_person">In-person confirmation</option>
                                <option value="school_record">Existing school records</option>
                                <option value="document_sighted">
                                  Document reviewed (no copy retained)
                                </option>
                                <option value="phone_confirmation">Phone confirmation</option>
                                <option value="other_approved_process">
                                  Other school-approved process
                                </option>
                              </select>
                            </label>
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={guardianSavingId === guardian.relationshipId}
                              onClick={() =>
                                void verifyGuardian(student.id, guardian.relationshipId)
                              }
                            >
                              {guardianSavingId === guardian.relationshipId
                                ? 'Verifying…'
                                : 'Verify relationship'}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </section>
                ) : null}
              </div>
            ))
          ) : (
            <div className="empty-students">
              <span className="empty-students-icon">♧</span>
              <h3>{search ? 'No matching students' : 'No student records yet'}</h3>
              <p>
                {search
                  ? 'Try another name or admission number.'
                  : 'Add your first student to start building this session’s roster.'}
              </p>
              {!search ? (
                <button className="secondary-button" onClick={() => setShowForm(true)}>
                  Add first student
                </button>
              ) : null}
            </div>
          )}
        </div>
        {totalPages > 1 ? (
          <nav className="student-pagination" aria-label="Student list pages">
            <span>
              Page {page} of {totalPages}
            </span>
            <div>
              <button
                className="secondary-button"
                type="button"
                onClick={() => void changePage(page - 1)}
                disabled={loading || page <= 1}
              >
                Previous
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => void changePage(page + 1)}
                disabled={loading || page >= totalPages}
              >
                Next
              </button>
            </div>
          </nav>
        ) : null}
      </section>
    </main>
  );
}
