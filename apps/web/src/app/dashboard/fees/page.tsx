'use client';

import { apiFetch } from '../../lib/api-client';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../components/workspace-loading';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
type ApiResult<T> = { data?: T; meta?: { total?: number }; error?: { message?: string } };
type Session = { id: string; name: string; startsOn: string; endsOn: string; status: string };
type Category = { id: string; code: string; name: string; isActive?: boolean };
type Version = {
  id: string;
  versionNumber: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: 'draft' | 'active' | 'retired';
};
type Plan = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  versions: Version[];
};
type FeeItem = {
  id: string;
  feeCategoryId: string;
  categoryName: string;
  code: string;
  title: string;
  installmentNumber: number;
  amountPaise: number;
  currency: string;
  dueDate: string | null;
};
type FeeCharge = {
  id: string;
  title: string;
  amountPaise: number;
  paidAmountPaise: number;
  outstandingAmountPaise: number;
  currency: string;
  dueDate: string | null;
  status: string;
  categoryName: string;
};
type PaymentMethod = { id: string; code: string; name: string };
type ReconciliationRow = {
  id: string;
  paymentMethodId: string;
  statementReference: string;
  statementTotalPaise: number;
  systemPaymentCount: number;
  systemTotalPaise: number;
  variancePaise: number;
  status: string;
  reviewNotes: string | null;
};
type DailyReconciliation = {
  date: string;
  methods: Array<{
    id: string;
    code: string;
    name: string;
    paymentCount: number;
    systemTotalPaise: number;
    reconciliations: ReconciliationRow[];
  }>;
  totalPaymentCount: number;
  totalSystemPaise: number;
};
type Student = {
  id: string;
  enrollmentId: string | null;
  academicSessionId: string | null;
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
  const [plans, setPlans] = useState<Plan[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState('');
  const [items, setItems] = useState<FeeItem[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [paymentStudentId, setPaymentStudentId] = useState('');
  const [studentCharges, setStudentCharges] = useState<FeeCharge[]>([]);
  const [paymentReceipt, setPaymentReceipt] = useState('');
  const [paymentForm, setPaymentForm] = useState({
    paymentMethodId: '',
    feeRecordId: '',
    amount: '',
    paidOn: today(),
    externalReference: '',
    notes: '',
  });
  const [methodForm, setMethodForm] = useState({ code: '', name: '' });
  const [reconciliationDate, setReconciliationDate] = useState(today());
  const [dailyReconciliation, setDailyReconciliation] = useState<DailyReconciliation>();
  const [reconciliationForm, setReconciliationForm] = useState({
    paymentMethodId: '',
    statementReference: '',
    statementTotal: '',
  });
  const [reviewNotes, setReviewNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [categoryForm, setCategoryForm] = useState({ code: '', name: '' });
  const [planForm, setPlanForm] = useState({ code: '', name: '', description: '' });
  const [itemForm, setItemForm] = useState({
    categoryId: '',
    code: '',
    title: '',
    installmentNumber: '1',
    amount: '',
    dueDate: '',
  });

  const selectedPlan = useMemo(
    () => plans.find((plan) => plan.id === selectedPlanId),
    [plans, selectedPlanId],
  );
  const selectedVersion = useMemo(
    () => selectedPlan?.versions.find((version) => version.id === selectedVersionId),
    [selectedPlan, selectedVersionId],
  );
  const selectedStudent = useMemo(
    () => students.find((student) => student.id === selectedStudentId),
    [students, selectedStudentId],
  );
  const eligibleStudents = useMemo(
    () => students.filter((student) => student.enrollmentId),
    [students],
  );

  async function reloadPlans(workspaceSlug: string) {
    const data = await api<Plan[]>('finance/plans', workspaceSlug);
    setPlans(data);
    if (!selectedPlanId && data[0]) setSelectedPlanId(data[0].id);
    return data;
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
        const [contextResponse, sessionResponse, categoryData, planData] = await Promise.all([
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
          api<Category[]>('finance/categories', workspaceSlug),
          api<Plan[]>('finance/plans', workspaceSlug),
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
        setWorkspace(contextResult.data);
        setCategories(categoryData);
        setPlans(planData);
        if (planData[0]) setSelectedPlanId(planData[0].id);
        const session =
          (sessionResult.data ?? []).find((row) => row.status === 'active') ??
          sessionResult.data?.[0];
        if (session) {
          setSessions(sessionResult.data ?? []);
          setSessionId(session.id);
          if (contextResult.data.institution.permissions.includes('student.read.financial')) {
            const studentData = await api<Student[]>(
              `finance/students?academicSessionId=${session.id}`,
              workspaceSlug,
            );
            if (active) setStudents(studentData);
          }
        }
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

  useEffect(() => {
    let active = true;
    async function loadVersionItems() {
      if (!slug || !selectedVersionId) return;
      try {
        const data = await api<FeeItem[]>(`finance/versions/${selectedVersionId}/items`, slug);
        if (active) setItems(data);
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load installments.');
      }
    }
    void loadVersionItems();
    return () => {
      active = false;
    };
  }, [slug, selectedVersionId]);

  async function changeSession(nextSessionId: string) {
    setSessionId(nextSessionId);
    setSelectedStudentId('');
    setPaymentStudentId('');
    setStudentCharges([]);
    setError('');
    try {
      const rows = await api<Student[]>(
        `finance/students?academicSessionId=${nextSessionId}`,
        slug,
      );
      setStudents(rows);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Unable to load students for this session.',
      );
    }
  }

  useEffect(() => {
    if (!slug || !workspace?.institution.permissions.includes('payment.reconcile')) return;
    let active = true;
    async function loadPaymentWorkspace() {
      try {
        const [methods, reconciliation] = await Promise.all([
          api<PaymentMethod[]>('finance/payment-methods', slug),
          api<DailyReconciliation>(`finance/reconciliation/daily?date=${reconciliationDate}`, slug),
        ]);
        if (active) {
          setPaymentMethods(methods);
          setDailyReconciliation(reconciliation);
          setPaymentForm((current) => ({
            ...current,
            paymentMethodId: current.paymentMethodId || methods[0]?.id || '',
          }));
          setReconciliationForm((current) => ({
            ...current,
            paymentMethodId: current.paymentMethodId || methods[0]?.id || '',
          }));
        }
      } catch (cause) {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Unable to load payment and reconciliation data.',
          );
      }
    }
    void loadPaymentWorkspace();
    return () => {
      active = false;
    };
  }, [slug, workspace, reconciliationDate]);

  async function loadStudentCharges(studentId: string) {
    if (!studentId) {
      setStudentCharges([]);
      return;
    }
    const rows = await api<FeeCharge[]>(`finance/students/${studentId}/fees`, slug);
    setStudentCharges(rows);
  }

  async function createPaymentMethod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<PaymentMethod>('finance/payment-methods', slug, {
        method: 'POST',
        body: JSON.stringify(methodForm),
      });
      setPaymentMethods((current) => [...current, created]);
      setPaymentForm((current) => ({
        ...current,
        paymentMethodId: current.paymentMethodId || created.id,
      }));
      setReconciliationForm((current) => ({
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

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!paymentStudentId || !paymentForm.paymentMethodId || !paymentForm.amount) return;
    setSaving(true);
    setError('');
    setSuccess('');
    setPaymentReceipt('');
    try {
      const amountPaise = Math.round(Number(paymentForm.amount) * 100);
      const result = await api<{ receipt: { receiptNumber: string } | null }>(
        'finance/payments',
        slug,
        {
          method: 'POST',
          body: JSON.stringify({
            studentId: paymentStudentId,
            academicSessionId: sessionId,
            paymentMethodId: paymentForm.paymentMethodId,
            amountPaise,
            paidOn: paymentForm.paidOn,
            externalReference: paymentForm.externalReference.trim() || undefined,
            notes: paymentForm.notes.trim() || undefined,
            idempotencyKey: crypto.randomUUID(),
            allocations: paymentForm.feeRecordId
              ? [{ feeRecordId: paymentForm.feeRecordId, amountPaise }]
              : [],
          }),
        },
      );
      const receiptNumber = result.receipt?.receiptNumber ?? '';
      setPaymentReceipt(receiptNumber);
      setSuccess(
        `Payment recorded successfully${receiptNumber ? ` · Receipt ${receiptNumber}` : ''}.`,
      );
      setPaymentForm((current) => ({
        ...current,
        feeRecordId: '',
        amount: '',
        externalReference: '',
        notes: '',
      }));
      await loadStudentCharges(paymentStudentId);
      const reconciliation = await api<DailyReconciliation>(
        `finance/reconciliation/daily?date=${reconciliationDate}`,
        slug,
      );
      setDailyReconciliation(reconciliation);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to record payment.');
    } finally {
      setSaving(false);
    }
  }

  async function createDailyReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<ReconciliationRow>('finance/reconciliation/daily', slug, {
        method: 'POST',
        body: JSON.stringify({
          reconciliationDate,
          paymentMethodId: reconciliationForm.paymentMethodId,
          statementReference: reconciliationForm.statementReference.trim(),
          statementTotalPaise: Math.round(Number(reconciliationForm.statementTotal) * 100),
        }),
      });
      setSuccess(
        created.status === 'matched'
          ? 'Statement matched the recorded payments.'
          : `Variance recorded: ${(created.variancePaise / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}.`,
      );
      setReconciliationForm((current) => ({
        ...current,
        statementReference: '',
        statementTotal: '',
      }));
      const summary = await api<DailyReconciliation>(
        `finance/reconciliation/daily?date=${reconciliationDate}`,
        slug,
      );
      setDailyReconciliation(summary);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reconcile this statement.');
    } finally {
      setSaving(false);
    }
  }

  async function reviewDailyVariance(reconciliationId: string) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<ReconciliationRow>(
        `finance/reconciliation/daily/${reconciliationId}/review`,
        slug,
        { method: 'POST', body: JSON.stringify({ reviewNotes }) },
      );
      setReviewNotes('');
      const summary = await api<DailyReconciliation>(
        `finance/reconciliation/daily?date=${reconciliationDate}`,
        slug,
      );
      setDailyReconciliation(summary);
      setSuccess('Reconciliation variance review saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to review this variance.');
    } finally {
      setSaving(false);
    }
  }

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<Category>('finance/categories', slug, {
        method: 'POST',
        body: JSON.stringify(categoryForm),
      });
      setCategories((current) => [...current, created]);
      setCategoryForm({ code: '', name: '' });
      setSuccess('Fee category created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create category.');
    } finally {
      setSaving(false);
    }
  }

  async function createPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<Plan>('finance/plans', slug, {
        method: 'POST',
        body: JSON.stringify(planForm),
      });
      setPlanForm({ code: '', name: '', description: '' });
      await reloadPlans(slug);
      setSelectedPlanId(created.id);
      setSuccess('Fee plan created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create fee plan.');
    } finally {
      setSaving(false);
    }
  }

  async function createVersion() {
    if (!selectedPlan || !sessionId) return;
    const session = sessions.find((row) => row.id === sessionId);
    if (!session) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const created = await api<Version>(`finance/plans/${selectedPlan.id}/versions`, slug, {
        method: 'POST',
        body: JSON.stringify({ effectiveFrom: session.startsOn, effectiveTo: session.endsOn }),
      });
      await reloadPlans(slug);
      setSelectedVersionId(created.id);
      setSuccess(`Version ${created.versionNumber} created as a draft.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create fee plan version.');
    } finally {
      setSaving(false);
    }
  }

  async function createItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedVersion) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<FeeItem>(`finance/versions/${selectedVersion.id}/items`, slug, {
        method: 'POST',
        body: JSON.stringify({
          feeCategoryId: itemForm.categoryId,
          code: itemForm.code,
          title: itemForm.title,
          installmentNumber: Number(itemForm.installmentNumber),
          amountPaise: Math.round(Number(itemForm.amount) * 100),
          dueDate: itemForm.dueDate || undefined,
        }),
      });
      setItemForm((current) => ({
        ...current,
        code: '',
        title: '',
        amount: '',
        dueDate: '',
        installmentNumber: String(Number(current.installmentNumber) + 1),
      }));
      setSuccess('Installment added to the draft version.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to add installment.');
    } finally {
      setSaving(false);
    }
  }

  async function activateVersion() {
    if (!selectedVersion) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<Version>(`finance/versions/${selectedVersion.id}/activate`, slug, {
        method: 'POST',
        body: '{}',
      });
      await reloadPlans(slug);
      setSuccess(`Version ${selectedVersion.versionNumber} is now active.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to activate this version.');
    } finally {
      setSaving(false);
    }
  }

  async function retireVersion() {
    if (!selectedVersion) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<Version>(`finance/versions/${selectedVersion.id}/retire`, slug, {
        method: 'POST',
        body: '{}',
      });
      await reloadPlans(slug);
      setSuccess(
        `Version ${selectedVersion.versionNumber} has been retired. Existing student charges remain unchanged.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to retire this version.');
    } finally {
      setSaving(false);
    }
  }

  async function assignPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedVersion || !selectedStudent?.enrollmentId) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const result = await api<{ charges: Array<{ amountPaise: number }> }>(
        'finance/assignments',
        slug,
        {
          method: 'POST',
          body: JSON.stringify({
            studentId: selectedStudent.id,
            studentEnrollmentId: selectedStudent.enrollmentId,
            academicSessionId: sessionId,
            feePlanVersionId: selectedVersion.id,
            effectiveDate: new Date().toISOString().slice(0, 10),
          }),
        },
      );
      const total = result.charges.reduce((sum, charge) => sum + charge.amountPaise, 0);
      setSuccess(
        `Fee plan assigned. ${result.charges.length} charges posted (${(total / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}).`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to assign this fee plan.');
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
            <p className="eyebrow">FEE MANAGEMENT</p>
            <h2>Plans, installments & assignments</h2>
            <p>Build effective-dated fee plans and post student charges to the ledger.</p>
          </div>
          <span className="currency-chip">{workspace.institution.currency ?? 'INR'} · Rupees</span>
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

        {workspace.institution.permissions.includes('fee_plan.manage') ? (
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
                    placeholder="Tuition fee"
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
              </div>
            </form>
            <form className="student-form-card fee-card" onSubmit={createPlan}>
              <div className="form-card-heading">
                <div>
                  <p className="eyebrow">SETUP</p>
                  <h3>New fee plan</h3>
                </div>
                <span className="fee-card-count">{plans.length}</span>
              </div>
              <div className="fee-form-fields">
                <label>
                  Plan code
                  <input
                    value={planForm.code}
                    onChange={(event) => setPlanForm({ ...planForm, code: event.target.value })}
                    placeholder="STANDARD-2026"
                    maxLength={60}
                    required
                  />
                </label>
                <label>
                  Plan name
                  <input
                    value={planForm.name}
                    onChange={(event) => setPlanForm({ ...planForm, name: event.target.value })}
                    placeholder="Standard fee plan"
                    maxLength={140}
                    required
                  />
                </label>
              </div>
              <button className="secondary-button fee-submit" type="submit" disabled={saving}>
                Create fee plan
              </button>
            </form>
          </div>
        ) : null}

        <section className="student-form-card fee-plan-panel">
          <div className="form-card-heading">
            <div>
              <p className="eyebrow">FEE STRUCTURE</p>
              <h3>Plan versions</h3>
            </div>
            <select
              className="fee-session-select"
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
          <div className="fee-plan-workspace">
            <div className="fee-plan-list">
              {plans.map((plan) => (
                <button
                  key={plan.id}
                  className={`fee-plan-option ${selectedPlanId === plan.id ? 'selected' : ''}`}
                  onClick={() => {
                    setSelectedPlanId(plan.id);
                    setSelectedVersionId('');
                    setItems([]);
                  }}
                >
                  <span>
                    <strong>{plan.name}</strong>
                    <small>{plan.code}</small>
                  </span>
                  <span>{plan.versions.length} versions</span>
                </button>
              ))}
              {!plans.length ? <p className="fee-muted">Create a fee plan to start.</p> : null}
              {selectedPlan && workspace.institution.permissions.includes('fee_plan.manage') ? (
                <button
                  className="secondary-button new-version-button"
                  onClick={() => void createVersion()}
                  disabled={saving || !sessionId}
                >
                  ＋ Create version for selected session
                </button>
              ) : null}
            </div>
            <div className="fee-version-area">
              {selectedPlan ? (
                <>
                  <div className="fee-version-list">
                    {selectedPlan.versions.map((version) => (
                      <button
                        key={version.id}
                        className={`fee-version-option ${selectedVersionId === version.id ? 'selected' : ''}`}
                        onClick={() => setSelectedVersionId(version.id)}
                      >
                        <span>v{version.versionNumber}</span>
                        <span>
                          {version.effectiveFrom} – {version.effectiveTo ?? 'Open'}
                        </span>
                        <span
                          className={`student-status status-${version.status === 'active' ? 'active' : 'inactive'}`}
                        >
                          {version.status}
                        </span>
                      </button>
                    ))}
                  </div>
                  {selectedVersion ? (
                    <>
                      <div className="fee-version-heading">
                        <div>
                          <strong>Version {selectedVersion.versionNumber}</strong>
                          <small>
                            {selectedVersion.effectiveFrom} to{' '}
                            {selectedVersion.effectiveTo ?? 'Open-ended'}
                          </small>
                        </div>
                        {selectedVersion.status === 'draft' &&
                        workspace.institution.permissions.includes('fee_plan.approve') ? (
                          <button
                            className="primary-action"
                            onClick={() => void activateVersion()}
                            disabled={saving || !items.length}
                          >
                            Activate version
                          </button>
                        ) : null}
                        {selectedVersion.status === 'active' &&
                        workspace.institution.permissions.includes('fee_plan.approve') ? (
                          <button
                            className="secondary-button"
                            onClick={() => void retireVersion()}
                            disabled={saving}
                          >
                            Retire version
                          </button>
                        ) : null}
                      </div>
                      {selectedVersion.status === 'draft' &&
                      workspace.institution.permissions.includes('fee_plan.manage') ? (
                        <form className="fee-item-form" onSubmit={createItem}>
                          <h4>Add installment</h4>
                          <div className="fee-item-grid">
                            <label>
                              Category
                              <select
                                value={itemForm.categoryId}
                                onChange={(event) =>
                                  setItemForm({ ...itemForm, categoryId: event.target.value })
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
                              Installment no.
                              <input
                                type="number"
                                min="1"
                                max="100"
                                value={itemForm.installmentNumber}
                                onChange={(event) =>
                                  setItemForm({
                                    ...itemForm,
                                    installmentNumber: event.target.value,
                                  })
                                }
                                required
                              />
                            </label>
                            <label>
                              Code
                              <input
                                value={itemForm.code}
                                onChange={(event) =>
                                  setItemForm({ ...itemForm, code: event.target.value })
                                }
                                placeholder="TUITION-1"
                                maxLength={60}
                                required
                              />
                            </label>
                            <label>
                              Title
                              <input
                                value={itemForm.title}
                                onChange={(event) =>
                                  setItemForm({ ...itemForm, title: event.target.value })
                                }
                                placeholder="First installment"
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
                                value={itemForm.amount}
                                onChange={(event) =>
                                  setItemForm({ ...itemForm, amount: event.target.value })
                                }
                                placeholder="25000"
                                required
                              />
                            </label>
                            <label>
                              Due date
                              <input
                                type="date"
                                value={itemForm.dueDate}
                                onChange={(event) =>
                                  setItemForm({ ...itemForm, dueDate: event.target.value })
                                }
                              />
                            </label>
                          </div>
                          <button
                            className="secondary-button fee-submit"
                            type="submit"
                            disabled={saving || !categories.length}
                          >
                            Add installment
                          </button>
                        </form>
                      ) : null}
                      <div className="fee-items-list">
                        {items.map((item) => (
                          <div className="fee-item-row" key={item.id}>
                            <span>
                              <strong>{item.title}</strong>
                              <small>
                                {item.categoryName} · Installment {item.installmentNumber}
                              </small>
                            </span>
                            <span>
                              <strong>
                                {(item.amountPaise / 100).toLocaleString('en-IN', {
                                  style: 'currency',
                                  currency: item.currency,
                                })}
                              </strong>
                              <small>{item.dueDate ?? 'No due date'}</small>
                            </span>
                          </div>
                        ))}
                        {!items.length ? (
                          <p className="fee-muted">No installments in this version yet.</p>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <p className="fee-muted">Select a version to manage its installments.</p>
                  )}
                </>
              ) : (
                <p className="fee-muted">Select a plan to view its versions.</p>
              )}
            </div>
          </div>
        </section>

        {workspace.institution.permissions.includes('fee_charge.post') ? (
          <section className="student-form-card fee-assignment-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">STUDENT BILLING</p>
                <h3>Assign a fee plan</h3>
              </div>
              <span className="fee-card-count">{eligibleStudents.length} enrolled</span>
            </div>
            {!workspace.institution.permissions.includes('student.read.financial') ? (
              <p className="fee-note" role="note">
                Your role can post fee charges, but it does not include the student.read.financial
                permission required to load selectable students. This form remains disabled until
                the role mapping is reviewed.
              </p>
            ) : null}
            <form onSubmit={assignPlan} className="fee-assignment-form">
              <label>
                Student
                <select
                  value={selectedStudentId}
                  onChange={(event) => setSelectedStudentId(event.target.value)}
                  disabled={!workspace.institution.permissions.includes('student.read.financial')}
                  required
                >
                  <option value="">Select student</option>
                  {eligibleStudents.map((student) => (
                    <option key={student.id} value={student.id}>
                      {student.fullName}
                      {student.admissionNumber ? ` · ${student.admissionNumber}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Active fee plan version
                <select
                  value={selectedVersionId}
                  onChange={(event) => {
                    const versionId = event.target.value;
                    setSelectedVersionId(versionId);
                    const plan = plans.find((entry) =>
                      entry.versions.some((version) => version.id === versionId),
                    );
                    if (plan) setSelectedPlanId(plan.id);
                  }}
                  required
                >
                  <option value="">Select active version</option>
                  {plans.flatMap((plan) =>
                    plan.versions
                      .filter(
                        (version) =>
                          version.status === 'active' &&
                          version.effectiveFrom <= new Date().toISOString().slice(0, 10) &&
                          (!version.effectiveTo ||
                            version.effectiveTo >= new Date().toISOString().slice(0, 10)),
                      )
                      .map((version) => (
                        <option key={version.id} value={version.id}>
                          {plan.name} · v{version.versionNumber}
                        </option>
                      )),
                  )}
                </select>
              </label>
              <button
                className="primary-action"
                type="submit"
                disabled={
                  saving || !selectedStudent?.enrollmentId || selectedVersion?.status !== 'active'
                }
              >
                {saving ? 'Assigning…' : 'Assign plan & post charges'}
              </button>
            </form>
            <p className="fee-note">
              Assigning creates the student’s fee records and corresponding financial ledger debit
              entries in one database transaction.
            </p>
          </section>
        ) : null}
        {workspace.institution.permissions.includes('payment.record') ? (
          <section className="student-form-card payment-entry-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">PAYMENT COLLECTION</p>
                <h3>Record a payment</h3>
              </div>
              <span className="fee-card-count">{paymentMethods.length} methods</span>
            </div>
            {!workspace.institution.permissions.includes('student.read.financial') ? (
              <p className="fee-note" role="note">
                Your role can record payments, but it does not include the student.read.financial
                permission required to load selectable students. This form remains disabled until
                the role mapping is reviewed.
              </p>
            ) : null}
            {!paymentMethods.length &&
            workspace.institution.permissions.includes('fee_plan.manage') ? (
              <form className="payment-method-setup" onSubmit={createPaymentMethod}>
                <label>
                  Method code
                  <input
                    value={methodForm.code}
                    onChange={(event) => setMethodForm({ ...methodForm, code: event.target.value })}
                    placeholder="CASH / UPI / BANK"
                    required
                    maxLength={60}
                  />
                </label>
                <label>
                  Method name
                  <input
                    value={methodForm.name}
                    onChange={(event) => setMethodForm({ ...methodForm, name: event.target.value })}
                    placeholder="Cash"
                    required
                    maxLength={100}
                  />
                </label>
                <button className="secondary-button" type="submit" disabled={saving}>
                  Add payment method
                </button>
              </form>
            ) : null}
            {paymentMethods.length ? (
              <form className="payment-entry-form" onSubmit={recordPayment}>
                <label>
                  Student
                  <select
                    value={paymentStudentId}
                    onChange={(event) => {
                      const value = event.target.value;
                      setPaymentStudentId(value);
                      setStudentCharges([]);
                      setPaymentForm((current) => ({ ...current, feeRecordId: '', amount: '' }));
                      void loadStudentCharges(value).catch((cause: unknown) =>
                        setError(
                          cause instanceof Error
                            ? cause.message
                            : 'Unable to load student charges.',
                        ),
                      );
                    }}
                    disabled={!workspace.institution.permissions.includes('student.read.financial')}
                    required
                  >
                    <option value="">Select student</option>
                    {eligibleStudents.map((student) => (
                      <option key={student.id} value={student.id}>
                        {student.fullName}
                        {student.admissionNumber ? ` · ${student.admissionNumber}` : ''}
                      </option>
                    ))}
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
                    {paymentMethods.map((method) => (
                      <option key={method.id} value={method.id}>
                        {method.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Apply to fee charge{' '}
                  <span className="optional-label">Optional · leave blank for student credit</span>
                  <select
                    value={paymentForm.feeRecordId}
                    onChange={(event) => {
                      const charge = studentCharges.find((item) => item.id === event.target.value);
                      setPaymentForm({
                        ...paymentForm,
                        feeRecordId: event.target.value,
                        amount: charge
                          ? (charge.outstandingAmountPaise / 100).toFixed(2)
                          : paymentForm.amount,
                      });
                    }}
                  >
                    <option value="">Unallocated student credit</option>
                    {studentCharges
                      .filter((charge) => charge.outstandingAmountPaise > 0)
                      .map((charge) => (
                        <option key={charge.id} value={charge.id}>
                          {charge.title} · Due{' '}
                          {(charge.outstandingAmountPaise / 100).toLocaleString('en-IN', {
                            style: 'currency',
                            currency: charge.currency,
                          })}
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
                    max={
                      paymentForm.feeRecordId
                        ? (studentCharges.find((charge) => charge.id === paymentForm.feeRecordId)
                            ?.outstandingAmountPaise ?? 0) / 100
                        : undefined
                    }
                    value={paymentForm.amount}
                    onChange={(event) =>
                      setPaymentForm({ ...paymentForm, amount: event.target.value })
                    }
                    placeholder="5000.00"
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
                    placeholder="UPI / bank reference"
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
                    placeholder="Optional payment notes"
                    maxLength={1000}
                  />
                </label>
                <button
                  className="primary-action payment-submit"
                  type="submit"
                  disabled={
                    saving ||
                    !paymentStudentId ||
                    !paymentMethods.length ||
                    !workspace.institution.permissions.includes('student.read.financial')
                  }
                >
                  {saving ? 'Recording payment…' : 'Record payment & issue receipt'}
                </button>
              </form>
            ) : null}
            {paymentReceipt ? (
              <p className="receipt-confirmation" role="status">
                Receipt issued: <strong>{paymentReceipt}</strong>
              </p>
            ) : null}
            <p className="fee-note">
              Confirmed payments create a credit ledger entry. Allocations reduce the selected fee
              charge balance; unallocated amounts remain as student credit.
            </p>
          </section>
        ) : null}

        {workspace.institution.permissions.includes('payment.reconcile') ? (
          <section className="student-form-card daily-reconciliation-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">DAILY SETTLEMENT</p>
                <h3>Payment reconciliation</h3>
              </div>
              <label className="reconciliation-date-label">
                Business date
                <input
                  type="date"
                  value={reconciliationDate}
                  onChange={(event) => setReconciliationDate(event.target.value)}
                />
              </label>
            </div>
            <div className="reconciliation-summary-strip">
              <div>
                <span>Recorded payments</span>
                <strong>{dailyReconciliation?.totalPaymentCount ?? 0}</strong>
              </div>
              <div>
                <span>System total</span>
                <strong>
                  {((dailyReconciliation?.totalSystemPaise ?? 0) / 100).toLocaleString('en-IN', {
                    style: 'currency',
                    currency: 'INR',
                  })}
                </strong>
              </div>
            </div>
            {paymentMethods.length ? (
              <form className="reconciliation-entry-form" onSubmit={createDailyReconciliation}>
                <label>
                  Payment method
                  <select
                    value={reconciliationForm.paymentMethodId}
                    onChange={(event) =>
                      setReconciliationForm({
                        ...reconciliationForm,
                        paymentMethodId: event.target.value,
                      })
                    }
                    required
                  >
                    <option value="">Select method</option>
                    {paymentMethods.map((method) => (
                      <option key={method.id} value={method.id}>
                        {method.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Statement reference
                  <input
                    value={reconciliationForm.statementReference}
                    onChange={(event) =>
                      setReconciliationForm({
                        ...reconciliationForm,
                        statementReference: event.target.value,
                      })
                    }
                    placeholder="Bank statement / batch ID"
                    required
                    maxLength={120}
                  />
                </label>
                <label>
                  Statement total (₹)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={reconciliationForm.statementTotal}
                    onChange={(event) =>
                      setReconciliationForm({
                        ...reconciliationForm,
                        statementTotal: event.target.value,
                      })
                    }
                    placeholder="0.00"
                    required
                  />
                </label>
                <button className="primary-action" type="submit" disabled={saving}>
                  Compare statement
                </button>
              </form>
            ) : (
              <p className="fee-muted">Create a payment method before reconciling statements.</p>
            )}
            <div className="reconciliation-method-list">
              {dailyReconciliation?.methods.map((method) => (
                <article className="reconciliation-method-card" key={method.id}>
                  <div className="reconciliation-method-heading">
                    <div>
                      <strong>{method.name}</strong>
                      <small>{method.paymentCount} posted payments</small>
                    </div>
                    <strong>
                      {(method.systemTotalPaise / 100).toLocaleString('en-IN', {
                        style: 'currency',
                        currency: 'INR',
                      })}
                    </strong>
                  </div>
                  {method.reconciliations.map((record) => (
                    <div className="reconciliation-record" key={record.id}>
                      <div>
                        <strong>{record.statementReference}</strong>
                        <small>
                          Statement{' '}
                          {(record.statementTotalPaise / 100).toLocaleString('en-IN', {
                            style: 'currency',
                            currency: 'INR',
                          })}{' '}
                          · System{' '}
                          {(record.systemTotalPaise / 100).toLocaleString('en-IN', {
                            style: 'currency',
                            currency: 'INR',
                          })}
                        </small>
                      </div>
                      <div className="reconciliation-record-status">
                        <span
                          className={`student-status ${record.status === 'matched' ? 'status-active' : record.status === 'variance' ? 'status-withdrawn' : 'status-inactive'}`}
                        >
                          {record.status}
                        </span>
                        <strong className={record.variancePaise === 0 ? '' : 'variance-value'}>
                          {(record.variancePaise / 100).toLocaleString('en-IN', {
                            style: 'currency',
                            currency: 'INR',
                          })}
                        </strong>
                      </div>
                    </div>
                  ))}
                  {!method.reconciliations.length ? (
                    <p className="fee-muted reconciliation-empty">
                      No statement has been reconciled for this method and date.
                    </p>
                  ) : null}
                </article>
              ))}
            </div>
            {workspace.institution.permissions.includes('payment.reconcile.review') &&
            dailyReconciliation?.methods.some((method) =>
              method.reconciliations.some((record) => record.status === 'variance'),
            ) ? (
              <div className="variance-review-panel">
                <label>
                  Variance review notes
                  <textarea
                    value={reviewNotes}
                    onChange={(event) => setReviewNotes(event.target.value)}
                    placeholder="Explain the difference and the follow-up action…"
                    rows={3}
                  />
                </label>
                <div className="variance-review-actions">
                  {dailyReconciliation.methods.flatMap((method) =>
                    method.reconciliations
                      .filter((record) => record.status === 'variance')
                      .map((record) => (
                        <button
                          key={record.id}
                          className="secondary-button"
                          onClick={() => void reviewDailyVariance(record.id)}
                          disabled={saving || reviewNotes.trim().length < 10}
                        >
                          Review {record.statementReference}
                        </button>
                      )),
                  )}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}
      </section>
    </main>
  );
}
