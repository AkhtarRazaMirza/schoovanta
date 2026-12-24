'use client';

import { apiFetch } from '../../../lib/api-client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../../components/workspace-loading';
import styles from './student-profile.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type ApiResult<T> = {
  data?: T;
  error?: { code?: string; message?: string };
};

type Workspace = {
  user: { id: string; fullName: string; email: string };
  institution: { id: string; name: string; slug: string; roles: string[]; permissions: string[] };
};

type StudentDetail = {
  id: string;
  admissionNumber: string | null;
  fullName: string;
  dateOfBirth: string | null;
  admissionDate: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  enrollments: Array<{
    id: string;
    academicSessionId: string;
    academicSessionName: string;
    classOfferingId: string;
    className: string;
    status: string;
    startsOn: string;
    endsOn: string | null;
    placementId: string | null;
    sectionOfferingId: string | null;
    sectionLabel: string | null;
    placementStartsOn: string | null;
    placementEndsOn: string | null;
  }>;
  guardians: Array<{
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
  }>;
};

type StudentForm = {
  fullName: string;
  admissionNumber: string;
  dateOfBirth: string;
};

const verificationLabels: Record<string, string> = {
  in_person: 'In-person confirmation',
  school_record: 'Existing school records',
  document_sighted: 'Document reviewed (no copy retained)',
  phone_confirmation: 'Phone confirmation',
  other_approved_process: 'Other school-approved process',
};

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  return new Date(dateOnly ? `${value}T00:00:00` : value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function StudentProfilePage() {
  const params = useParams<{ studentId: string }>();
  const studentId = params.studentId;
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [student, setStudent] = useState<StudentDetail>();
  const [form, setForm] = useState<StudentForm>({
    fullName: '',
    admissionNumber: '',
    dateOfBirth: '',
  });
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadProfile = useCallback(
    async (isActive: () => boolean = () => true) => {
      const slug = sessionStorage.getItem('schoovanta_institution_slug');
      if (!slug) {
        router.replace('/login');
        return;
      }
      const [contextResponse, profileResponse] = await Promise.all([
        apiFetch(`${API_URL}/api/v1/auth/me`, {
          credentials: 'include',
          headers: { 'x-institution-slug': slug },
          cache: 'no-store',
        }),
        apiFetch(`${API_URL}/api/v1/people/students/${studentId}`, {
          credentials: 'include',
          headers: { 'x-institution-slug': slug },
          cache: 'no-store',
        }),
      ]);
      const contextResult = (await contextResponse.json()) as ApiResult<Workspace>;
      const profileResult = (await profileResponse.json()) as ApiResult<StudentDetail>;
      if (!isActive()) return;
      if (!contextResponse.ok || !contextResult.data) {
        sessionStorage.removeItem('schoovanta_institution_slug');
        router.replace('/login');
        return;
      }
      if (!profileResponse.ok || !profileResult.data) {
        throw new Error(profileResult.error?.message ?? 'Unable to load this student profile.');
      }
      setWorkspace(contextResult.data);
      setStudent(profileResult.data);
      setForm({
        fullName: profileResult.data.fullName,
        admissionNumber: profileResult.data.admissionNumber ?? '',
        dateOfBirth: profileResult.data.dateOfBirth ?? '',
      });
    },
    [router, studentId],
  );

  useEffect(() => {
    let active = true;
    async function bootstrapProfile() {
      try {
        await loadProfile(() => active);
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load student profile.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrapProfile();
    return () => {
      active = false;
    };
  }, [loadProfile]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug || !student) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/people/students/${student.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-institution-slug': slug },
        body: JSON.stringify({
          fullName: form.fullName.trim(),
          admissionNumber: form.admissionNumber.trim() || null,
          dateOfBirth: form.dateOfBirth || null,
          expectedUpdatedAt: student.updatedAt,
        }),
      });
      const result = (await response.json()) as ApiResult<
        Pick<
          StudentDetail,
          | 'id'
          | 'fullName'
          | 'admissionNumber'
          | 'dateOfBirth'
          | 'admissionDate'
          | 'status'
          | 'updatedAt'
        >
      >;
      if (!response.ok || !result.data) {
        if (result.error?.code === 'STUDENT_UPDATE_CONFLICT') {
          throw new Error(
            'This record was changed by someone else. Reload the profile before trying again.',
          );
        }
        throw new Error(result.error?.message ?? 'Unable to save student changes.');
      }
      setStudent((current) => (current ? { ...current, ...result.data } : current));
      setForm({
        fullName: result.data.fullName,
        admissionNumber: result.data.admissionNumber ?? '',
        dateOfBirth: result.data.dateOfBirth ?? '',
      });
      setEditing(false);
      setSuccess('Student profile updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save student changes.');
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

  if (loading) return <WorkspaceLoading label="Opening student profile" />;
  if (!workspace || !student) {
    return (
      <main className="dashboard-loading">
        <p role="alert">
          {error || 'This student profile is not available in the current school.'}
        </p>
        <Link href="/dashboard/students">Return to students</Link>
      </main>
    );
  }

  const permissions = workspace.institution.permissions;
  const canUpdate = permissions.includes('student.update');
  const canReadGuardians = permissions.includes('guardian.read');

  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={workspace.user}
        institution={workspace.institution}
        activePath="/dashboard/students"
        onSignOut={signOut}
      />
      <section id="workspace-main" className={`dashboard-main ${styles.main}`}>
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{workspace.institution.name}</span>
            <h1>Student profile</h1>
          </div>
          <span className="role-chip">
            {workspace.institution.roles.join(' · ').replaceAll('_', ' ')}
          </span>
        </header>

        <div className={styles.breadcrumbs}>
          <Link href="/dashboard/students">Students</Link>
          <span aria-hidden="true">/</span>
          <span>{student.fullName}</span>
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

        <section className={styles.hero}>
          <div className={styles.identity}>
            <span className={styles.avatar} aria-hidden="true">
              {student.fullName
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')
                .toUpperCase()}
            </span>
            <div>
              <p className={styles.kicker}>STUDENT RECORD</p>
              <h2>{student.fullName}</h2>
              <p>
                {student.admissionNumber || 'No admission number'} · Admitted{' '}
                {formatDate(student.admissionDate)}
              </p>
            </div>
          </div>
          <div className={styles.heroActions}>
            <span className={`${styles.status} ${styles[`status_${student.status}`] ?? ''}`}>
              {student.status}
            </span>
            {canUpdate && !editing ? (
              <button
                type="button"
                className="primary-action"
                onClick={() => {
                  setError('');
                  setEditing(true);
                }}
              >
                Edit profile
              </button>
            ) : null}
          </div>
        </section>

        {editing ? (
          <form className={styles.panel} onSubmit={saveProfile}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.kicker}>EDIT STUDENT</p>
                <h2>Basic information</h2>
              </div>
              <button
                type="button"
                className="icon-close"
                aria-label="Cancel editing"
                onClick={() => {
                  setForm({
                    fullName: student.fullName,
                    admissionNumber: student.admissionNumber ?? '',
                    dateOfBirth: student.dateOfBirth ?? '',
                  });
                  setEditing(false);
                }}
              >
                ×
              </button>
            </div>
            <div className={styles.formGrid}>
              <label>
                Full name
                <input
                  value={form.fullName}
                  minLength={2}
                  maxLength={180}
                  required
                  onChange={(event) =>
                    setForm((current) => ({ ...current, fullName: event.target.value }))
                  }
                />
              </label>
              <label>
                Admission number
                <input
                  value={form.admissionNumber}
                  maxLength={64}
                  placeholder="Optional"
                  onChange={(event) =>
                    setForm((current) => ({ ...current, admissionNumber: event.target.value }))
                  }
                />
              </label>
              <label>
                Date of birth
                <input
                  type="date"
                  value={form.dateOfBirth}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, dateOfBirth: event.target.value }))
                  }
                />
              </label>
            </div>
            <p className={styles.helper}>
              Admission date, student status and current class placement are read-only in this
              workflow.
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className="secondary-button"
                disabled={saving}
                onClick={() => {
                  setForm({
                    fullName: student.fullName,
                    admissionNumber: student.admissionNumber ?? '',
                    dateOfBirth: student.dateOfBirth ?? '',
                  });
                  setEditing(false);
                }}
              >
                Cancel
              </button>
              <button type="submit" className="primary-action" disabled={saving}>
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        ) : null}

        <div className={styles.grid}>
          <section className={styles.panel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.kicker}>PERSONAL INFORMATION</p>
                <h2>Student details</h2>
              </div>
            </div>
            <dl className={styles.details}>
              <div>
                <dt>Full name</dt>
                <dd>{student.fullName}</dd>
              </div>
              <div>
                <dt>Admission number</dt>
                <dd>{student.admissionNumber || 'Not assigned'}</dd>
              </div>
              <div>
                <dt>Date of birth</dt>
                <dd>{formatDate(student.dateOfBirth)}</dd>
              </div>
              <div>
                <dt>Admission date</dt>
                <dd>{formatDate(student.admissionDate)}</dd>
              </div>
              <div>
                <dt>Record created</dt>
                <dd>{formatDateTime(student.createdAt)}</dd>
              </div>
              <div>
                <dt>Last updated</dt>
                <dd>{formatDateTime(student.updatedAt)}</dd>
              </div>
            </dl>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.kicker}>CURRENT ACADEMIC PLACEMENT</p>
                <h2>Current class</h2>
              </div>
            </div>
            {(() => {
              const currentEnrollment = student.enrollments.find(
                (enrollment) => enrollment.status === 'active' && !enrollment.endsOn,
              );
              return currentEnrollment ? (
                <dl className={styles.details}>
                  <div>
                    <dt>Academic session</dt>
                    <dd>{currentEnrollment.academicSessionName}</dd>
                  </div>
                  <div>
                    <dt>Class</dt>
                    <dd>{currentEnrollment.className}</dd>
                  </div>
                  <div>
                    <dt>Section</dt>
                    <dd>{currentEnrollment.sectionLabel || 'No section assigned'}</dd>
                  </div>
                  <div>
                    <dt>Placement start</dt>
                    <dd>
                      {formatDate(
                        currentEnrollment.placementStartsOn ?? currentEnrollment.startsOn,
                      )}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className={styles.empty}>No active academic placement is recorded.</p>
              );
            })()}
            <p className={styles.helper}>Class placement is read-only in the student profile.</p>
          </section>
        </div>

        {canReadGuardians ? (
          <section className={styles.panel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.kicker}>STAFF-ONLY INFORMATION</p>
                <h2>Guardian relationships</h2>
              </div>
              <span className={styles.count}>{student.guardians.length} linked</span>
            </div>
            {student.guardians.length ? (
              <div className={styles.guardianList}>
                {student.guardians.map((guardian) => (
                  <article key={guardian.relationshipId} className={styles.guardian}>
                    <div>
                      <strong>{guardian.fullName}</strong>
                      <p>
                        {guardian.relationship}
                        {guardian.isPrimary ? ' · Primary contact' : ''}
                      </p>
                      <small>
                        {guardian.phone || 'No phone'}
                        {guardian.email ? ` · ${guardian.email}` : ''}
                      </small>
                    </div>
                    <span className={guardian.verifiedAt ? styles.verified : styles.unverified}>
                      {guardian.verifiedAt
                        ? `Verified · ${guardian.verificationMethod ? (verificationLabels[guardian.verificationMethod] ?? guardian.verificationMethod) : 'Legacy verification'}`
                        : 'Not verified'}
                    </span>
                  </article>
                ))}
              </div>
            ) : (
              <p className={styles.empty}>
                No guardian relationships are available to this account.
              </p>
            )}
            <p className={styles.helper}>
              Guardian contact details are visible only to staff with guardian.read. Verification
              controls remain in the Students directory.
            </p>
          </section>
        ) : null}

        <div className={styles.footer}>
          <Link href="/dashboard/students">← Back to student directory</Link>
        </div>
      </section>
    </main>
  );
}
