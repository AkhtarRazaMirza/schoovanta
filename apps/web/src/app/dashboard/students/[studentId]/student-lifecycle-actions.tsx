'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '../../../lib/api-client';
import styles from './student-lifecycle-actions.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type ApiResult<T> = { data?: T; error?: { code?: string; message?: string } };
type StudentEnrollment = {
  academicSessionId: string;
  classOfferingId: string;
  className: string;
  status: string;
  endsOn: string | null;
  sectionOfferingId: string | null;
};
type PromotionPreview = {
  nextAcademicSession: { id: string; name: string; startsOn: string };
  nextClass: { id: string; name: string; sortOrder: number };
  targetClassOffering: { id: string; sectionsEnabled: boolean };
  availableSections: Array<{ id: string; label: string }>;
};
type SectionOption = { id: string; classOfferingId: string; label: string };
type TransferRequest = {
  id: string;
  studentId: string;
  studentName: string;
  currentSectionLabel: string;
  requestedSectionLabel: string;
  requestReason: string | null;
};

type Props = { studentId: string };
type WorkspaceResult = { institution: { roles: string[]; permissions: string[] } };
type StudentResult = { status: string; enrollments: StudentEnrollment[] };

function getSlug() {
  return sessionStorage.getItem('schoovanta_institution_slug');
}

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function StudentLifecycleActions({ studentId }: Props) {
  const [studentStatus, setStudentStatus] = useState<string>();
  const [enrollments, setEnrollments] = useState<StudentEnrollment[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [preview, setPreview] = useState<PromotionPreview>();
  const [promotionSectionId, setPromotionSectionId] = useState('');
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [targetSectionId, setTargetSectionId] = useState('');
  const [requestReason, setRequestReason] = useState('');
  const [pendingRequests, setPendingRequests] = useState<TransferRequest[]>([]);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [decisionDate, setDecisionDate] = useState('');
  const [decisionReason, setDecisionReason] = useState('');
  const [withdrawalOpen, setWithdrawalOpen] = useState(false);
  const [withdrawalDate, setWithdrawalDate] = useState('');
  const [withdrawalReason, setWithdrawalReason] = useState('family_decision');
  const [otherReason, setOtherReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadStudentContext = useCallback(
    async (isActive: () => boolean = () => true) => {
      const slug = getSlug();
      if (!slug) return;
      const [contextResponse, studentResponse] = await Promise.all([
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
      const contextResult = (await contextResponse.json()) as ApiResult<WorkspaceResult>;
      const studentResult = (await studentResponse.json()) as ApiResult<StudentResult>;
      if (!isActive()) return;
      if (
        !contextResponse.ok ||
        !contextResult.data ||
        !studentResponse.ok ||
        !studentResult.data
      ) {
        throw new Error(
          studentResult.error?.message ??
            contextResult.error?.message ??
            'Unable to load student lifecycle actions.',
        );
      }
      setRoles(contextResult.data.institution.roles);
      setPermissions(contextResult.data.institution.permissions);
      setStudentStatus(studentResult.data.status);
      setEnrollments(studentResult.data.enrollments);
    },
    [studentId],
  );

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        await loadStudentContext(() => active);
      } catch (cause) {
        if (active)
          setError(
            cause instanceof Error ? cause.message : 'Unable to load student lifecycle actions.',
          );
      } finally {
        if (active) setInitialLoading(false);
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [loadStudentContext]);

  const refreshStudent = async () => loadStudentContext();

  const currentEnrollment = enrollments.find(
    (enrollment) => enrollment.status === 'active' && !enrollment.endsOn,
  );
  const canPromote = permissions.includes('student.create') && studentStatus === 'active';
  const canWithdraw = permissions.includes('student.archive') && studentStatus === 'active';
  const canRequestTransfer =
    roles.includes('teacher') &&
    permissions.includes('student.transfer.request') &&
    studentStatus === 'active' &&
    Boolean(currentEnrollment?.sectionOfferingId);
  const canDecideTransfer =
    roles.includes('principal') && permissions.includes('student.transfer.decide');

  const loadPendingRequests = useCallback(async () => {
    if (!canDecideTransfer) return;
    const slug = getSlug();
    if (!slug) return;
    const response = await apiFetch(`${API_URL}/api/v1/people/transfer-requests?status=pending`, {
      credentials: 'include',
      headers: { 'x-institution-slug': slug },
      cache: 'no-store',
    });
    const result = (await response.json()) as ApiResult<TransferRequest[]>;
    if (response.ok && result.data) {
      setPendingRequests(result.data.filter((item) => item.studentId === studentId));
    } else {
      setError(result.error?.message ?? 'Unable to load transfer requests.');
    }
    setRequestsLoaded(true);
  }, [canDecideTransfer, studentId]);

  async function loadPromotionPreview() {
    const slug = getSlug();
    if (!slug) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(
        `${API_URL}/api/v1/people/students/${studentId}/promotion-preview`,
        { credentials: 'include', headers: { 'x-institution-slug': slug }, cache: 'no-store' },
      );
      const result = (await response.json()) as ApiResult<PromotionPreview>;
      if (!response.ok || !result.data)
        throw new Error(result.error?.message ?? 'Promotion preview unavailable.');
      setPreview(result.data);
      setPromotionSectionId('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Promotion preview unavailable.');
    } finally {
      setBusy(false);
    }
  }

  async function promote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;
    const slug = getSlug();
    if (!slug) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/people/students/${studentId}/promote`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-institution-slug': slug },
        body: JSON.stringify({
          targetClassOfferingId: preview.targetClassOffering.id,
          ...(preview.targetClassOffering.sectionsEnabled
            ? { sectionOfferingId: promotionSectionId }
            : {}),
        }),
      });
      const result = (await response.json()) as ApiResult<unknown>;
      if (!response.ok) throw new Error(result.error?.message ?? 'Unable to promote student.');
      setPreview(undefined);
      setNotice('Student promotion recorded for the next academic session.');
      await refreshStudent();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to promote student.');
    } finally {
      setBusy(false);
    }
  }

  async function openTransferForm() {
    const slug = getSlug();
    if (!slug || !currentEnrollment) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(
        `${API_URL}/api/v1/school/sections?academicSessionId=${currentEnrollment.academicSessionId}`,
        { credentials: 'include', headers: { 'x-institution-slug': slug }, cache: 'no-store' },
      );
      const result = (await response.json()) as ApiResult<SectionOption[]>;
      if (!response.ok || !result.data)
        throw new Error(result.error?.message ?? 'Unable to load sections.');
      const available = result.data.filter(
        (section) =>
          section.classOfferingId === currentEnrollment.classOfferingId &&
          section.id !== currentEnrollment.sectionOfferingId,
      );
      setSections(available);
      setTargetSectionId(available[0]?.id ?? '');
      setNotice(
        available.length === 0
          ? 'No other section is available in this class and academic session.'
          : '',
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load sections.');
    } finally {
      setBusy(false);
    }
  }

  async function submitTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const slug = getSlug();
    if (!slug) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `${API_URL}/api/v1/people/students/${studentId}/transfer-requests`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'x-institution-slug': slug },
          body: JSON.stringify({
            requestedSectionOfferingId: targetSectionId,
            ...(requestReason.trim() ? { requestReason: requestReason.trim() } : {}),
          }),
        },
      );
      const result = (await response.json()) as ApiResult<unknown>;
      if (!response.ok)
        throw new Error(result.error?.message ?? 'Unable to submit transfer request.');
      setSections([]);
      setNotice('Transfer request submitted to the Principal.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to submit transfer request.');
    } finally {
      setBusy(false);
    }
  }

  async function decideTransfer(requestId: string, decision: 'approve' | 'reject') {
    const slug = getSlug();
    if (!slug) return;
    if (decision === 'approve' && !decisionDate) {
      setError('Choose an explicit effective date before approving the transfer.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `${API_URL}/api/v1/people/transfer-requests/${requestId}/${decision}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'x-institution-slug': slug },
          body: JSON.stringify({
            ...(decision === 'approve' ? { effectiveDate: decisionDate } : {}),
            ...(decisionReason.trim() ? { decisionReason: decisionReason.trim() } : {}),
          }),
        },
      );
      const result = (await response.json()) as ApiResult<unknown>;
      if (!response.ok)
        throw new Error(result.error?.message ?? 'Unable to decide transfer request.');
      setNotice(decision === 'approve' ? 'Transfer approved.' : 'Transfer rejected.');
      setDecisionReason('');
      await loadPendingRequests();
      if (decision === 'approve') await refreshStudent();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to decide transfer request.');
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const slug = getSlug();
    if (!slug) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/people/students/${studentId}/archive`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-institution-slug': slug },
        body: JSON.stringify({
          effectiveDate: withdrawalDate,
          reason: withdrawalReason,
          ...(withdrawalReason === 'other' ? { otherReason: otherReason.trim() } : {}),
        }),
      });
      const result = (await response.json()) as ApiResult<unknown>;
      if (!response.ok) throw new Error(result.error?.message ?? 'Unable to withdraw student.');
      setWithdrawalOpen(false);
      setNotice('Student withdrawal recorded. Historical records have been preserved.');
      await refreshStudent();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to withdraw student.');
    } finally {
      setBusy(false);
    }
  }

  if (initialLoading) return null;
  if (!studentStatus || (!canPromote && !canWithdraw && !canRequestTransfer && !canDecideTransfer))
    return null;

  return (
    <section className={styles.panel}>
      <div className={styles.panelHeading}>
        <div>
          <p className={styles.kicker}>ENROLMENT LIFECYCLE</p>
          <h2>Student actions</h2>
        </div>
      </div>
      {error ? (
        <p className="workspace-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="workspace-success" role="status">
          {notice}
        </p>
      ) : null}
      <div className={styles.actions}>
        {canPromote ? (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void loadPromotionPreview()}
          >
            Preview promotion
          </button>
        ) : null}
        {canRequestTransfer ? (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void openTransferForm()}
          >
            Request section transfer
          </button>
        ) : null}
        {canWithdraw ? (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => setWithdrawalOpen((value) => !value)}
          >
            Withdraw student
          </button>
        ) : null}
      </div>

      {preview ? (
        <form className={`${styles.panel} ${styles.lifecycleForm}`} onSubmit={promote}>
          <p className={styles.kicker}>PROMOTION PREVIEW</p>
          <h3>{preview.nextClass.name}</h3>
          <p className={styles.helper}>
            {preview.nextAcademicSession.name} · Starts{' '}
            {formatDate(preview.nextAcademicSession.startsOn)}
          </p>
          {preview.targetClassOffering.sectionsEnabled ? (
            <label>
              Target section
              <select
                required
                value={promotionSectionId}
                onChange={(event) => setPromotionSectionId(event.target.value)}
              >
                <option value="">Select section</option>
                {preview.availableSections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className={styles.helper}>
              This class has no sections; promotion will use its class-level roster.
            </p>
          )}
          <div className={styles.actions}>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => setPreview(undefined)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary-action"
              disabled={
                busy || (preview.targetClassOffering.sectionsEnabled && !promotionSectionId)
              }
            >
              {busy ? 'Saving…' : 'Confirm promotion'}
            </button>
          </div>
        </form>
      ) : null}

      {sections.length > 0 ? (
        <form className={`${styles.panel} ${styles.lifecycleForm}`} onSubmit={submitTransfer}>
          <p className={styles.kicker}>SECTION TRANSFER REQUEST</p>
          <label>
            Destination section
            <select
              required
              value={targetSectionId}
              onChange={(event) => setTargetSectionId(event.target.value)}
            >
              {sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reason (optional)
            <textarea
              maxLength={500}
              value={requestReason}
              onChange={(event) => setRequestReason(event.target.value)}
            />
          </label>
          <div className={styles.actions}>
            <button type="button" className="secondary-button" onClick={() => setSections([])}>
              Cancel
            </button>
            <button type="submit" className="primary-action" disabled={busy || !targetSectionId}>
              Submit request
            </button>
          </div>
        </form>
      ) : null}

      {canDecideTransfer ? (
        <div className={styles.panel}>
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.kicker}>PRINCIPAL REVIEW</p>
              <h3>Pending section transfers</h3>
            </div>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => void loadPendingRequests()}
            >
              Refresh
            </button>
          </div>
          {!requestsLoaded ? (
            <p className={styles.empty}>Refresh to load pending transfer requests.</p>
          ) : pendingRequests.length ? (
            pendingRequests.map((item) => (
              <article key={item.id} className={styles.guardian}>
                <div>
                  <strong>{item.studentName}</strong>
                  <p>
                    {item.currentSectionLabel} → {item.requestedSectionLabel}
                  </p>
                  <small>{item.requestReason || 'No reason provided'}</small>
                </div>
                <div className={`${styles.actions} ${styles.lifecycleDecisionControls}`}>
                  <input
                    aria-label="Approved effective date"
                    type="date"
                    value={decisionDate}
                    onChange={(event) => setDecisionDate(event.target.value)}
                  />
                  <input
                    aria-label="Decision reason"
                    placeholder="Decision reason (optional)"
                    maxLength={500}
                    value={decisionReason}
                    onChange={(event) => setDecisionReason(event.target.value)}
                  />
                  <button
                    type="button"
                    className="primary-action"
                    disabled={busy}
                    onClick={() => void decideTransfer(item.id, 'approve')}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => void decideTransfer(item.id, 'reject')}
                  >
                    Reject
                  </button>
                </div>
              </article>
            ))
          ) : (
            <p className={styles.empty}>No pending transfer requests for this student.</p>
          )}
        </div>
      ) : null}

      {withdrawalOpen ? (
        <form className={`${styles.panel} ${styles.lifecycleForm}`} onSubmit={withdraw}>
          <p className={styles.kicker}>STUDENT WITHDRAWAL</p>
          <label>
            Last active day
            <input
              type="date"
              required
              value={withdrawalDate}
              onChange={(event) => setWithdrawalDate(event.target.value)}
            />
          </label>
          <label>
            Withdrawal reason
            <select
              required
              value={withdrawalReason}
              onChange={(event) => setWithdrawalReason(event.target.value)}
            >
              <option value="family_relocation">Family relocation</option>
              <option value="another_school">Admission to another school</option>
              <option value="family_decision">Family decision</option>
              <option value="financial_difficulty">Financial difficulty</option>
              <option value="disciplinary_withdrawal">Disciplinary withdrawal</option>
              <option value="other">Other approved reason</option>
            </select>
          </label>
          {withdrawalReason === 'other' ? (
            <label>
              Explanation
              <textarea
                required
                minLength={3}
                maxLength={500}
                value={otherReason}
                onChange={(event) => setOtherReason(event.target.value)}
              />
            </label>
          ) : null}
          <p className={styles.helper}>
            The selected date is the student&apos;s final active day. Withdrawal does not delete
            historical attendance or financial records.
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => setWithdrawalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="primary-action" disabled={busy}>
              {busy ? 'Saving…' : 'Confirm withdrawal'}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
