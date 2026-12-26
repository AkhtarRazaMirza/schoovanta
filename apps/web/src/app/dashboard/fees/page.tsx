'use client';

import { apiFetch } from '../../lib/api-client';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../components/workspace-loading';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatInr(amountPaise: number, currency = 'INR') {
  return (amountPaise / 100).toLocaleString('en-IN', {
    style: 'currency',
    currency,
  });
}

type ApiResult<T> = { data?: T; error?: { message?: string } };
type Session = { id: string; name: string; startsOn: string; endsOn: string; status: string };
type Category = { id: string; code: string; name: string; isActive: boolean };
type PaymentMethod = { id: string; code: string; name: string; isActive: boolean };
type FeePaymentItem = {
  id: string;
  paymentMethodName: string | null;
  amountPaise: number;
  paidOn: string;
};
type FeeRecord = {
  id: string;
  studentId: string;
  feeCategoryId: string;
  title: string;
  amountPaise: number;
  paidAmountPaise: number;
  remainingBalancePaise?: number;
  dueDate: string | null;
  status: string;
  payments?: FeePaymentItem[];
};
type CollectionSummary = {
  totalChargedPaise: number;
  totalCollectedPaise: number;
  outstandingPaise: number;
};
type Student = {
  id: string;
  fullName: string;
  admissionNumber: string | null;
};
type Workspace = {
  user: { fullName: string; email: string };
  institution: {
    name: string;
    slug: string;
    roles: string[];
    permissions: string[];
    currency?: string;
  };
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

export default function FeesPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [slug, setSlug] = useState('');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [summary, setSummary] = useState<CollectionSummary>();

  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [studentFees, setStudentFees] = useState<FeeRecord[]>([]);
  const [loadingStudentFees, setLoadingStudentFees] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [categoryForm, setCategoryForm] = useState({ code: '', name: '' });
  const [methodForm, setMethodForm] = useState({ code: '', name: '' });
  const [chargeForm, setChargeForm] = useState({
    studentId: '',
    feeCategoryId: '',
    title: '',
    amount: '',
    dueDate: '',
  });
  const [paymentForm, setPaymentForm] = useState({
    paymentMethodId: '',
    feeRecordId: '',
    amount: '',
    paidOn: today(),
    externalReference: '',
    notes: '',
  });

  const categoryNameById = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories],
  );

  const outstandingCharges = useMemo(
    () => studentFees.filter((record) => record.amountPaise - record.paidAmountPaise > 0),
    [studentFees],
  );

  const loadSummary = useCallback(async (workspaceSlug: string, activeSessionId: string) => {
    const query = activeSessionId ? `?academicSessionId=${activeSessionId}` : '';
    const data = await api<CollectionSummary>(`fees/summary${query}`, workspaceSlug);
    setSummary(data);
  }, []);

  const loadStudentFees = useCallback(async (workspaceSlug: string, studentId: string) => {
    if (!studentId) {
      setStudentFees([]);
      return;
    }
    setLoadingStudentFees(true);
    try {
      const rows = await api<FeeRecord[]>(`fees/students/${studentId}`, workspaceSlug);
      setStudentFees(rows);
    } finally {
      setLoadingStudentFees(false);
    }
  }, []);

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
          apiFetch(`${API_URL}/api/v1/school/academic-sessions`, {
            credentials: 'include',
            headers: { 'x-institution-slug': workspaceSlug },
            cache: 'no-store',
          }),
        ]);
        const contextResult = (await contextResponse.json()) as ApiResult<Workspace>;
        const sessionResult = (await sessionResponse.json()) as ApiResult<Session[]>;
        if (!active) return;
        if (!contextResponse.ok || !contextResult.data) {
          sessionStorage.removeItem('schoovanta_institution_slug');
          router.replace('/login');
          return;
        }
        if (!sessionResponse.ok) throw new Error('Unable to load academic sessions.');

        const currentWorkspace = contextResult.data;
        const permissions = currentWorkspace.institution.permissions;
        setWorkspace(currentWorkspace);

        const sessionList = sessionResult.data ?? [];
        const activeSession = sessionList.find((row) => row.status === 'active') ?? sessionList[0];
        setSessions(sessionList);
        if (activeSession) setSessionId(activeSession.id);

        const canReadPlans = permissions.includes('fee_plan.read');
        const canReadLedger =
          permissions.includes('fee_ledger.read') ||
          permissions.includes('fee_ledger.read.limited');
        const canReadStudents =
          canReadLedger ||
          permissions.includes('fee_charge.post') ||
          permissions.includes('payment.record');

        const [categoryData, methodData, summaryData, studentData] = await Promise.all([
          canReadPlans
            ? api<Category[]>('fees/categories', workspaceSlug)
            : Promise.resolve([] as Category[]),
          canReadPlans
            ? api<PaymentMethod[]>('fees/payment-methods', workspaceSlug)
            : Promise.resolve([] as PaymentMethod[]),
          canReadLedger
            ? api<CollectionSummary>(
                activeSession
                  ? `fees/summary?academicSessionId=${activeSession.id}`
                  : 'fees/summary',
                workspaceSlug,
              )
            : Promise.resolve(undefined),
          canReadStudents
            ? api<Student[]>('fees/students', workspaceSlug)
            : Promise.resolve([] as Student[]),
        ]);

        if (!active) return;
        setCategories(categoryData);
        setPaymentMethods(methodData);
        setSummary(summaryData);
        setStudents(studentData);
        setChargeForm((current) => ({
          ...current,
          feeCategoryId: current.feeCategoryId || categoryData[0]?.id || '',
        }));
        setPaymentForm((current) => ({
          ...current,
          paymentMethodId: current.paymentMethodId || methodData[0]?.id || '',
        }));
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load fee management.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [router]);

  async function changeSession(nextSessionId: string) {
    setSessionId(nextSessionId);
    setSelectedStudentId('');
    setStudentFees([]);
    setChargeForm((current) => ({ ...current, studentId: '' }));
    setPaymentForm((current) => ({ ...current, feeRecordId: '', amount: '' }));
    setError('');
    try {
      const permissions = workspace?.institution.permissions ?? [];
      const canReadStudents =
        permissions.includes('student.read.school') ||
        permissions.includes('student.read.financial');
      const [studentData, summaryData] = await Promise.all([
        canReadStudents
          ? api<Student[]>(
              `people/students?page=1&pageSize=100${nextSessionId ? `&academicSessionId=${nextSessionId}` : ''}`,
              slug,
            )
          : Promise.resolve([] as Student[]),
        permissions.includes('fee_ledger.read')
          ? api<CollectionSummary>(
              nextSessionId ? `fees/summary?academicSessionId=${nextSessionId}` : 'fees/summary',
              slug,
            )
          : Promise.resolve(undefined),
      ]);
      setStudents(studentData);
      setSummary(summaryData);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Unable to load data for this academic session.',
      );
    }
  }

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<Category>('fees/categories', slug, {
        method: 'POST',
        body: JSON.stringify(categoryForm),
      });
      setCategories((current) => [...current, created]);
      setChargeForm((current) => ({
        ...current,
        feeCategoryId: current.feeCategoryId || created.id,
      }));
      setCategoryForm({ code: '', name: '' });
      setSuccess('Fee category created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create fee category.');
    } finally {
      setSaving(false);
    }
  }

  async function createPaymentMethod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<PaymentMethod>('fees/payment-methods', slug, {
        method: 'POST',
        body: JSON.stringify(methodForm),
      });
      setPaymentMethods((current) => [...current, created]);
      setPaymentForm((current) => ({
        ...current,
        paymentMethodId: current.paymentMethodId || created.id,
      }));
      setMethodForm({ code: '', name: '' });
      setSuccess('Payment method created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create payment method.');
    } finally {
      setSaving(false);
    }
  }

  async function createCharge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sessionId || !chargeForm.studentId || !chargeForm.feeCategoryId || !chargeForm.amount) {
      return;
    }
    const amountPaise = Math.round(Number(chargeForm.amount) * 100);
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `Post a fee charge of ${formatInr(amountPaise, workspace?.institution.currency)} (${chargeForm.title.trim()})?`,
      )
    ) {
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<FeeRecord>('fees/charges', slug, {
        method: 'POST',
        body: JSON.stringify({
          studentId: chargeForm.studentId,
          academicSessionId: sessionId,
          feeCategoryId: chargeForm.feeCategoryId,
          title: chargeForm.title.trim(),
          amountPaise,
          dueDate: chargeForm.dueDate || undefined,
        }),
      });
      setSuccess(
        `Fee charge created: ${created.title} (${formatInr(created.amountPaise, workspace?.institution.currency)}).`,
      );
      setChargeForm((current) => ({
        ...current,
        title: '',
        amount: '',
        dueDate: '',
      }));
      if (selectedStudentId === chargeForm.studentId) {
        await loadStudentFees(slug, selectedStudentId);
      }
      if (workspace?.institution.permissions.includes('fee_ledger.read')) {
        await loadSummary(slug, sessionId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create fee charge.');
    } finally {
      setSaving(false);
    }
  }

  async function selectStudentForHistory(studentId: string) {
    setSelectedStudentId(studentId);
    setPaymentForm((current) => ({ ...current, feeRecordId: '', amount: '' }));
    setError('');
    try {
      await loadStudentFees(slug, studentId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load student fee history.');
    }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !sessionId ||
      !selectedStudentId ||
      !paymentForm.feeRecordId ||
      !paymentForm.paymentMethodId ||
      !paymentForm.amount
    ) {
      return;
    }
    const amountPaise = Math.round(Number(paymentForm.amount) * 100);
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `Confirm that the school has received ${formatInr(amountPaise, workspace?.institution.currency)} on ${paymentForm.paidOn} and record this payment?`,
      )
    ) {
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const result = await api<{
        paymentId: string;
        newStatus: string;
        paidAmountPaise: number;
      }>('fees/payments', slug, {
        method: 'POST',
        body: JSON.stringify({
          feeRecordId: paymentForm.feeRecordId,
          studentId: selectedStudentId,
          academicSessionId: sessionId,
          paymentMethodId: paymentForm.paymentMethodId,
          amountPaise,
          paidOn: paymentForm.paidOn,
          idempotencyKey: crypto.randomUUID(),
          externalReference: paymentForm.externalReference.trim() || undefined,
          notes: paymentForm.notes.trim() || undefined,
        }),
      });
      setSuccess(
        `Payment recorded (${formatInr(amountPaise, workspace?.institution.currency)} · Status: ${result.newStatus.replaceAll('_', ' ')}).`,
      );
      setPaymentForm((current) => ({
        ...current,
        feeRecordId: '',
        amount: '',
        externalReference: '',
        notes: '',
      }));
      await loadStudentFees(slug, selectedStudentId);
      if (workspace?.institution.permissions.includes('fee_ledger.read')) {
        await loadSummary(slug, sessionId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to record manual payment.');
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

  if (loading && !workspace) return <WorkspaceLoading label="Opening fee management" />;
  if (!workspace)
    return (
      <main className="dashboard-loading">{error || 'No school workspace is available.'}</main>
    );

  const currency = workspace.institution.currency ?? 'INR';
  const permissions = workspace.institution.permissions;
  const canManageSetup = permissions.includes('fee_plan.manage');
  const canPostCharge = permissions.includes('fee_charge.post');
  const canRecordPayment = permissions.includes('payment.record');
  const canReadLedger =
    permissions.includes('fee_ledger.read') || permissions.includes('fee_ledger.read.limited');
  const canReadStudents = canReadLedger || canPostCharge || canRecordPayment;

  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={workspace.user}
        institution={workspace.institution}
        activePath="/dashboard/fees"
        onSignOut={signOut}
      />

      <section id="workspace-main" className="dashboard-main fees-main">
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{workspace.institution.name}</span>
            <h1>Fees</h1>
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
            <p className="eyebrow">V1 FEE MANAGEMENT</p>
            <h2>Categories, charges & confirmed payments</h2>
            <p>
              Maintain school-defined fee categories, student charges, and manual records of
              school-confirmed payments.
            </p>
          </div>
          <span className="currency-chip">{currency} · Rupees</span>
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

        {canReadLedger ? (
          <section className="student-form-card fee-plan-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">COLLECTION SUMMARY</p>
                <h3>School fee overview</h3>
              </div>
              <select
                className="fee-session-select"
                aria-label="Academic session"
                value={sessionId}
                onChange={(event) => void changeSession(event.target.value)}
              >
                {sessions.map((session) => (
                  <option key={session.id} value={session.id}>
                    {session.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="reconciliation-summary-strip">
              <div>
                <span>Total charged</span>
                <strong>{formatInr(summary?.totalChargedPaise ?? 0, currency)}</strong>
              </div>
              <div>
                <span>Total collected</span>
                <strong>{formatInr(summary?.totalCollectedPaise ?? 0, currency)}</strong>
              </div>
              <div>
                <span>Outstanding</span>
                <strong>{formatInr(summary?.outstandingPaise ?? 0, currency)}</strong>
              </div>
            </div>
          </section>
        ) : null}

        {canManageSetup ? (
          <div className="fee-setup-grid">
            <form className="student-form-card fee-card" onSubmit={createCategory}>
              <div className="form-card-heading">
                <div>
                  <p className="eyebrow">SETUP</p>
                  <h3>Fee categories</h3>
                </div>
                <span className="fee-card-count">{categories.length}</span>
              </div>
              <div className="fee-form-fields">
                <label>
                  Category code
                  <input
                    value={categoryForm.code}
                    onChange={(event) =>
                      setCategoryForm({ ...categoryForm, code: event.target.value })
                    }
                    placeholder="TUITION"
                    maxLength={60}
                    required
                  />
                </label>
                <label>
                  Category name
                  <input
                    value={categoryForm.name}
                    onChange={(event) =>
                      setCategoryForm({ ...categoryForm, name: event.target.value })
                    }
                    placeholder="Tuition Fee"
                    maxLength={120}
                    required
                  />
                </label>
              </div>
              <button className="secondary-button fee-submit" type="submit" disabled={saving}>
                Create category
              </button>
              <div className="category-chips">
                {categories.map((category) => (
                  <span key={category.id}>{category.name}</span>
                ))}
                {!categories.length ? <p className="fee-muted">No fee categories yet.</p> : null}
              </div>
            </form>

            <form className="student-form-card fee-card" onSubmit={createPaymentMethod}>
              <div className="form-card-heading">
                <div>
                  <p className="eyebrow">SETUP</p>
                  <h3>Accepted payment methods</h3>
                </div>
                <span className="fee-card-count">{paymentMethods.length}</span>
              </div>
              <div className="fee-form-fields">
                <label>
                  Method code
                  <input
                    value={methodForm.code}
                    onChange={(event) => setMethodForm({ ...methodForm, code: event.target.value })}
                    placeholder="CASH"
                    maxLength={60}
                    required
                  />
                </label>
                <label>
                  Method name
                  <input
                    value={methodForm.name}
                    onChange={(event) => setMethodForm({ ...methodForm, name: event.target.value })}
                    placeholder="Cash"
                    maxLength={120}
                    required
                  />
                </label>
              </div>
              <button className="secondary-button fee-submit" type="submit" disabled={saving}>
                Add payment method
              </button>
              <div className="category-chips">
                {paymentMethods.map((method) => (
                  <span key={method.id}>{method.name}</span>
                ))}
                {!paymentMethods.length ? (
                  <p className="fee-muted">No payment methods configured yet.</p>
                ) : null}
              </div>
            </form>
          </div>
        ) : null}

        {canPostCharge ? (
          <section className="student-form-card fee-assignment-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">STUDENT BILLING</p>
                <h3>Create student fee charge</h3>
              </div>
              <span className="fee-card-count">{students.length} students</span>
            </div>
            {!canReadStudents ? (
              <p className="fee-note" role="note">
                Your role can post fee charges, but requires student read permission to load
                selectable students.
              </p>
            ) : null}
            <form onSubmit={createCharge} className="fee-assignment-form">
              <label>
                Student
                <select
                  value={chargeForm.studentId}
                  onChange={(event) =>
                    setChargeForm({ ...chargeForm, studentId: event.target.value })
                  }
                  disabled={!canReadStudents}
                  required
                >
                  <option value="">Select student</option>
                  {students.map((student) => (
                    <option key={student.id} value={student.id}>
                      {student.fullName}
                      {student.admissionNumber ? ` · ${student.admissionNumber}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Fee category
                <select
                  value={chargeForm.feeCategoryId}
                  onChange={(event) =>
                    setChargeForm({ ...chargeForm, feeCategoryId: event.target.value })
                  }
                  required
                >
                  <option value="">Select category</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Charge title
                <input
                  value={chargeForm.title}
                  onChange={(event) => setChargeForm({ ...chargeForm, title: event.target.value })}
                  placeholder="April Tuition"
                  maxLength={160}
                  required
                />
              </label>
              <label>
                Amount (₹)
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={chargeForm.amount}
                  onChange={(event) => setChargeForm({ ...chargeForm, amount: event.target.value })}
                  placeholder="2500.00"
                  required
                />
              </label>
              <label>
                Due date
                <input
                  type="date"
                  value={chargeForm.dueDate}
                  onChange={(event) =>
                    setChargeForm({ ...chargeForm, dueDate: event.target.value })
                  }
                />
              </label>
              <button
                className="primary-action"
                type="submit"
                disabled={saving || !sessionId || !canReadStudents || !categories.length}
              >
                {saving ? 'Creating charge…' : 'Create fee charge'}
              </button>
            </form>
          </section>
        ) : null}

        {canReadLedger || canRecordPayment ? (
          <section className="student-form-card payment-entry-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">STUDENT FEE HISTORY & PAYMENTS</p>
                <h3>Student fee ledger & manual payment</h3>
              </div>
              <span className="fee-card-count">{studentFees.length} charges</span>
            </div>
            <div className="fee-assignment-form">
              <label>
                Select student
                <select
                  value={selectedStudentId}
                  onChange={(event) => void selectStudentForHistory(event.target.value)}
                  disabled={!canReadStudents}
                >
                  <option value="">Choose a student to view fee history</option>
                  {students.map((student) => (
                    <option key={student.id} value={student.id}>
                      {student.fullName}
                      {student.admissionNumber ? ` · ${student.admissionNumber}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {selectedStudentId ? (
              <div className="fee-items-list">
                {loadingStudentFees ? (
                  <p className="fee-muted">Loading student fee history…</p>
                ) : studentFees.length ? (
                  studentFees.map((record) => {
                    const remainingPaise =
                      record.remainingBalancePaise ??
                      Math.max(0, record.amountPaise - record.paidAmountPaise);
                    return (
                      <div className="fee-item-row" key={record.id}>
                        <span>
                          <strong>{record.title}</strong>
                          <small>
                            {categoryNameById.get(record.feeCategoryId) ?? 'Fee'} ·{' '}
                            {record.dueDate ? `Due ${record.dueDate}` : 'No due date'} · Paid{' '}
                            {formatInr(record.paidAmountPaise, currency)}
                          </small>
                          {record.payments && record.payments.length > 0 ? (
                            <small>
                              Payments:{' '}
                              {record.payments
                                .map(
                                  (p) =>
                                    `${formatInr(p.amountPaise, currency)} (${p.paymentMethodName ?? 'Method'} on ${p.paidOn})`,
                                )
                                .join(' · ')}
                            </small>
                          ) : null}
                        </span>
                        <span>
                          <strong>{formatInr(record.amountPaise, currency)}</strong>
                          <small>
                            {record.status.replaceAll('_', ' ')} · Balance{' '}
                            {formatInr(remainingPaise, currency)}
                          </small>
                        </span>
                      </div>
                    );
                  })
                ) : (
                  <p className="fee-muted">No fee charges recorded for this student yet.</p>
                )}
              </div>
            ) : (
              <p className="fee-muted">Select a student above to inspect fee history.</p>
            )}

            {canRecordPayment && selectedStudentId && outstandingCharges.length > 0 ? (
              <form className="payment-entry-form" onSubmit={recordPayment}>
                <label>
                  Fee charge
                  <select
                    value={paymentForm.feeRecordId}
                    onChange={(event) => {
                      const charge = outstandingCharges.find(
                        (item) => item.id === event.target.value,
                      );
                      const remainingPaise = charge
                        ? Math.max(0, charge.amountPaise - charge.paidAmountPaise)
                        : 0;
                      setPaymentForm({
                        ...paymentForm,
                        feeRecordId: event.target.value,
                        amount: charge ? (remainingPaise / 100).toFixed(2) : '',
                      });
                    }}
                    required
                  >
                    <option value="">Select fee charge</option>
                    {outstandingCharges.map((charge) => {
                      const remainingPaise = Math.max(
                        0,
                        charge.amountPaise - charge.paidAmountPaise,
                      );
                      return (
                        <option key={charge.id} value={charge.id}>
                          {charge.title} · Balance {formatInr(remainingPaise, currency)}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label>
                  Payment method
                  <select
                    value={paymentForm.paymentMethodId}
                    onChange={(event) =>
                      setPaymentForm({ ...paymentForm, paymentMethodId: event.target.value })
                    }
                    required
                  >
                    <option value="">Select method</option>
                    {paymentMethods
                      .filter((method) => method.isActive)
                      .map((method) => (
                        <option key={method.id} value={method.id}>
                          {method.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Amount (₹)
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={paymentForm.amount}
                    onChange={(event) =>
                      setPaymentForm({ ...paymentForm, amount: event.target.value })
                    }
                    placeholder="2500.00"
                    required
                  />
                </label>
                <label>
                  Paid on
                  <input
                    type="date"
                    value={paymentForm.paidOn}
                    onChange={(event) =>
                      setPaymentForm({ ...paymentForm, paidOn: event.target.value })
                    }
                    required
                  />
                </label>
                <label>
                  External reference
                  <input
                    value={paymentForm.externalReference}
                    onChange={(event) =>
                      setPaymentForm({ ...paymentForm, externalReference: event.target.value })
                    }
                    placeholder="Receipt / UPI / bank ref"
                    maxLength={120}
                  />
                </label>
                <label className="payment-notes-field">
                  Notes
                  <input
                    value={paymentForm.notes}
                    onChange={(event) =>
                      setPaymentForm({ ...paymentForm, notes: event.target.value })
                    }
                    placeholder="Optional payment confirmation notes"
                    maxLength={1000}
                  />
                </label>
                <button
                  className="primary-action payment-submit"
                  type="submit"
                  disabled={saving || !paymentMethods.length}
                >
                  {saving ? 'Recording payment…' : 'Record confirmed payment'}
                </button>
              </form>
            ) : null}

            <p className="fee-note">
              Payments occur directly between payer and school outside Schoovanta. Record a payment
              only after the school confirms receipt.
            </p>
          </section>
        ) : null}
      </section>
    </main>
  );
}
