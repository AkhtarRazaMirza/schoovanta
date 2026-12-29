'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '../lib/api-client';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type ApiResult<T> = { data?: T; error?: { code?: string; message?: string } };
type Institution = {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  studentCount: number;
};
type Overview = {
  totalSchools: number;
  activeSchools: number;
  onboardingSchools: number;
  restrictedSchools: number;
  suspendedSchools: number;
  totalStudents: number;
  institutions: Institution[];
};
type AuditEvent = {
  id: string;
  action: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  institutionId: string | null;
  institutionName: string | null;
  supportAccessGrantId: string | null;
  targetType: string | null;
  targetId: string | null;
  createdAt: string;
  metadata: Record<string, unknown>;
};
type SupportGrant = {
  id: string;
  institutionName: string;
  supportCaseId: string;
  purpose: string;
  status: string;
  createdAt: string;
  expiresAt: string | null;
};
type SupportGrantAction = { grant: SupportGrant; action: 'approve' | 'revoke' };
type SecurityNotification = {
  id: string;
  eventType: string;
  status: string;
  lastErrorCode: string | null;
  manualRetryCount: number;
  createdAt: string;
};
type ServiceCheck = {
  status: 'healthy' | 'unavailable' | 'checking';
  checkedAt: string | null;
  detail: string;
};
type Tab =
  'overview' | 'institutions' | 'school-requests' | 'monitoring' | 'security' | 'support' | 'audit';
type InstitutionAction = { institution: Institution; action: 'suspend' | 'restore' };
type SchoolRegistrationRequest = {
  id: string;
  schoolName: string;
  ownerName: string;
  ownerEmail: string;
  secondOwnerEmail: string | null;
  phone: string;
  location: string;
  message: string | null;
  status: string;
  createdAt: string;
  rejectionReason: string | null;
};
type SchoolRequestAction = {
  request: SchoolRegistrationRequest;
  action: 'review' | 'approve' | 'reject';
};

const navigation: Array<{ id: Tab; label: string; icon: string }> = [
  { id: 'overview', label: 'Overview', icon: '◫' },
  { id: 'institutions', label: 'Institutions', icon: '⌂' },
  { id: 'school-requests', label: 'School requests', icon: '✉' },
  { id: 'monitoring', label: 'Monitoring', icon: '⌁' },
  { id: 'security', label: 'Security', icon: '◇' },
  { id: 'support', label: 'Support access', icon: '◉' },
  { id: 'audit', label: 'Audit history', icon: '≡' },
];

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function statusClass(value: string) {
  return `platform-status platform-status-${value.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
}

export default function PlatformOwnerHomePage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [schoolRequests, setSchoolRequests] = useState<SchoolRegistrationRequest[]>([]);
  const [schoolRequestAction, setSchoolRequestAction] = useState<SchoolRequestAction | null>(null);
  const [schoolRequestTotp, setSchoolRequestTotp] = useState('');
  const [schoolRequestReason, setSchoolRequestReason] = useState('');
  const [schoolRequestSlug, setSchoolRequestSlug] = useState('');
  const [schoolRequestError, setSchoolRequestError] = useState('');
  const [schoolRequestBusy, setSchoolRequestBusy] = useState(false);
  const [serviceChecks, setServiceChecks] = useState<Record<'api' | 'database', ServiceCheck>>({
    api: { status: 'checking', checkedAt: null, detail: 'Waiting for health check.' },
    database: { status: 'checking', checkedAt: null, detail: 'Waiting for readiness check.' },
  });
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('all');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [selectedAudit, setSelectedAudit] = useState<AuditEvent | null>(null);
  const [grants, setGrants] = useState<SupportGrant[]>([]);
  const [notifications, setNotifications] = useState<SecurityNotification[]>([]);
  const [notificationAction, setNotificationAction] = useState<SecurityNotification | null>(null);
  const [notificationTotp, setNotificationTotp] = useState('');
  const [notificationActionError, setNotificationActionError] = useState('');
  const [notificationActionBusy, setNotificationActionBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [signingOut, setSigningOut] = useState(false);
  const [mfaEnrolled, setMfaEnrolled] = useState<boolean | null>(null);
  const [institutionAction, setInstitutionAction] = useState<InstitutionAction | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [onboardingError, setOnboardingError] = useState('');
  const [onboardingResult, setOnboardingResult] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [schoolSlug, setSchoolSlug] = useState('');
  const [ownerEmailOne, setOwnerEmailOne] = useState('');
  const [ownerEmailTwo, setOwnerEmailTwo] = useState('');
  const [onboardingTotp, setOnboardingTotp] = useState('');
  const [supportAction, setSupportAction] = useState<SupportGrantAction | null>(null);
  const [supportDuration, setSupportDuration] = useState('60');
  const [supportReason, setSupportReason] = useState('');
  const [supportTotp, setSupportTotp] = useState('');
  const [supportActionError, setSupportActionError] = useState('');
  const [supportActionBusy, setSupportActionBusy] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setErrors({});
    const requests = [
      ['overview', '/overview'],
      ['schoolRequests', '/school-requests'],
      ['audit', `/audit?page=${auditPage}&pageSize=100`],
      ['support', '/support-grants/history?page=1&pageSize=20'],
      ['security', '/notifications'],
      ['mfa', '/mfa/totp/status'],
      ['apiHealth', ''],
      ['databaseReadiness', ''],
    ] as const;
    const results = await Promise.all(
      requests.map(async ([key, path]) => {
        try {
          const response = await apiFetch(
            key === 'apiHealth'
              ? `${API_URL}/api/v1/health`
              : key === 'databaseReadiness'
                ? `${API_URL}/api/v1/ready`
                : `${API_URL}/api/v1/platform${path}`,
            {
              credentials: 'include',
              cache: 'no-store',
            },
          );
          const body = (await response.json()) as ApiResult<Record<string, unknown>>;
          if (!response.ok || !body.data) {
            if (key === 'apiHealth' || key === 'databaseReadiness') {
              return {
                key,
                error: body.error?.message ?? `${key} check failed (${response.status}).`,
              };
            }
            return { key, error: body.error?.message ?? `Unable to load ${key}.` };
          }
          return { key, data: body.data };
        } catch {
          return { key, error: `Could not connect while loading ${key}.` };
        }
      }),
    );
    const nextErrors: Record<string, string> = {};
    for (const result of results) {
      if ('error' in result) {
        if (result.key === 'apiHealth' || result.key === 'databaseReadiness') {
          const service = result.key === 'apiHealth' ? 'api' : 'database';
          setServiceChecks((current) => ({
            ...current,
            [service]: {
              status: 'unavailable',
              checkedAt: new Date().toISOString(),
              detail: result.error ?? 'Health check failed.',
            },
          }));
        } else {
          nextErrors[result.key] = result.error ?? `Unable to load ${result.key}.`;
        }
        continue;
      }
      if (result.key === 'overview') setOverview(result.data as unknown as Overview);
      if (result.key === 'schoolRequests')
        setSchoolRequests((result.data.requests as SchoolRegistrationRequest[]) ?? []);
      if (result.key === 'audit') setAudit((result.data.events as AuditEvent[]) ?? []);
      if (result.key === 'support') setGrants((result.data.grants as SupportGrant[]) ?? []);
      if (result.key === 'security')
        setNotifications((result.data.notifications as SecurityNotification[]) ?? []);
      if (result.key === 'mfa') setMfaEnrolled(Boolean(result.data.enrolled));
      if (result.key === 'apiHealth' || result.key === 'databaseReadiness') {
        const service = result.key === 'apiHealth' ? 'api' : 'database';
        setServiceChecks((current) => ({
          ...current,
          [service]: {
            status: 'healthy',
            checkedAt: new Date().toISOString(),
            detail:
              result.key === 'apiHealth'
                ? 'Liveness endpoint responded successfully.'
                : 'Readiness endpoint reports the API can serve requests.',
          },
        }));
      }
    }
    setErrors(nextErrors);
    setLoading(false);
  }, [auditPage]);

  useEffect(() => {
    void Promise.resolve().then(() => loadDashboard());
  }, [loadDashboard]);

  const filteredAudit = useMemo(() => {
    const query = auditSearch.trim().toLowerCase();
    return audit.filter((event) => {
      const matchesQuery =
        !query ||
        [
          event.action,
          event.actorName,
          event.actorEmail,
          event.institutionName,
          event.targetType,
          event.targetId,
        ].some((value) => value?.toLowerCase().includes(query));
      const matchesAction =
        auditActionFilter === 'all' || event.action.startsWith(auditActionFilter);
      const eventDate = new Date(event.createdAt).getTime();
      const matchesFrom = !auditFrom || eventDate >= new Date(`${auditFrom}T00:00:00`).getTime();
      const matchesTo = !auditTo || eventDate <= new Date(`${auditTo}T23:59:59.999`).getTime();
      return matchesQuery && matchesAction && matchesFrom && matchesTo;
    });
  }, [audit, auditSearch, auditActionFilter, auditFrom, auditTo]);

  const auditCategories = useMemo(
    () => Array.from(new Set(audit.map((event) => event.action.split('.')[0]))).sort(),
    [audit],
  );

  function exportAuditCsv() {
    const headers = [
      'Timestamp',
      'Action',
      'Actor',
      'Actor email',
      'Institution',
      'Target type',
      'Target ID',
      'Metadata',
    ];
    const rows = filteredAudit.map((event) => [
      event.createdAt,
      event.action,
      event.actorName ?? event.actorUserId ?? '',
      event.actorEmail ?? '',
      event.institutionName ?? event.institutionId ?? '',
      event.targetType ?? '',
      event.targetId ?? '',
      JSON.stringify(event.metadata ?? {}),
    ]);
    const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const csv = [headers, ...rows]
      .map((row) => row.map((value) => escape(String(value))).join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `schoovanta-audit-page-${auditPage}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const attentionCount = useMemo(
    () =>
      notifications.filter((item) => ['failed_terminal', 'delivery_unknown'].includes(item.status))
        .length,
    [notifications],
  );

  async function submitSchoolRequestAction() {
    if (!schoolRequestAction) return;
    if (!/^\d{6}$/.test(schoolRequestTotp)) {
      setSchoolRequestError('Enter the current 6-digit authenticator code.');
      return;
    }
    if (schoolRequestAction.action === 'reject' && schoolRequestReason.trim().length < 3) {
      setSchoolRequestError('Enter a rejection reason with at least 3 characters.');
      return;
    }
    if (schoolRequestAction.action === 'approve' && schoolRequestSlug.trim().length < 2) {
      setSchoolRequestError('Enter a valid school URL slug.');
      return;
    }
    setSchoolRequestBusy(true);
    setSchoolRequestError('');
    try {
      const actionName = `platform.school_registration.${schoolRequestAction.action}`;
      const challengeResponse = await apiFetch(`${API_URL}/api/v1/platform/mfa/challenges`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: actionName, code: schoolRequestTotp }),
      });
      const challengeBody = (await challengeResponse.json()) as ApiResult<{ challengeId: string }>;
      if (!challengeResponse.ok || !challengeBody.data?.challengeId)
        throw new Error(challengeBody.error?.message ?? 'Fresh MFA verification failed.');
      const payload: Record<string, string> = { challengeId: challengeBody.data.challengeId };
      if (schoolRequestAction.action === 'reject') payload.reason = schoolRequestReason.trim();
      if (schoolRequestAction.action === 'approve')
        payload.slug = schoolRequestSlug.trim().toLowerCase();
      const response = await apiFetch(
        `${API_URL}/api/v1/platform/school-requests/${schoolRequestAction.request.id}/${schoolRequestAction.action}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      const body = (await response.json()) as ApiResult<{
        status?: string;
        invitationCount?: number;
      }>;
      if (!response.ok) throw new Error(body.error?.message ?? 'School request action failed.');
      setSchoolRequestAction(null);
      setSchoolRequestTotp('');
      setSchoolRequestReason('');
      setSchoolRequestSlug('');
      await loadDashboard();
    } catch (error) {
      setSchoolRequestError(
        error instanceof Error ? error.message : 'School request action failed.',
      );
    } finally {
      setSchoolRequestBusy(false);
    }
  }

  async function submitInstitutionAction() {
    if (!institutionAction) return;
    if (actionReason.trim().length < 5) {
      setActionError('Enter a reason with at least 5 characters.');
      return;
    }
    if (institutionAction.action === 'restore' && !/^\d{6}$/.test(totpCode)) {
      setActionError('Enter the current 6-digit authenticator code.');
      return;
    }
    setActionBusy(true);
    setActionError('');
    try {
      let challengeId: string | undefined;
      if (institutionAction.action === 'restore') {
        const challengeResponse = await apiFetch(`${API_URL}/api/v1/platform/mfa/challenges`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'platform.institution.restore',
            institutionId: institutionAction.institution.id,
            code: totpCode,
          }),
        });
        const challengeBody = (await challengeResponse.json()) as ApiResult<{
          challengeId: string;
        }>;
        if (!challengeResponse.ok || !challengeBody.data?.challengeId) {
          throw new Error(challengeBody.error?.message ?? 'Fresh MFA verification failed.');
        }
        challengeId = challengeBody.data.challengeId;
      }
      const response = await apiFetch(
        `${API_URL}/api/v1/platform/institutions/${institutionAction.institution.id}/${institutionAction.action}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            reason: actionReason.trim(),
            ...(challengeId ? { challengeId } : {}),
          }),
        },
      );
      const body = (await response.json()) as ApiResult<{ status?: string }>;
      if (!response.ok) throw new Error(body.error?.message ?? 'Institution action failed.');
      setInstitutionAction(null);
      setActionReason('');
      setTotpCode('');
      await loadDashboard();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Institution action failed.');
    } finally {
      setActionBusy(false);
    }
  }

  async function submitInstitutionOnboarding() {
    if (schoolName.trim().length < 2 || schoolSlug.trim().length < 2) {
      setOnboardingError('Enter a school name and a valid URL slug.');
      return;
    }
    if (!ownerEmailOne.trim()) {
      setOnboardingError('Enter the first School Owner email address.');
      return;
    }
    if (
      ownerEmailTwo.trim() &&
      ownerEmailOne.trim().toLowerCase() === ownerEmailTwo.trim().toLowerCase()
    ) {
      setOnboardingError('The two School Owner invitations must use different email addresses.');
      return;
    }
    if (!/^\d{6}$/.test(onboardingTotp)) {
      setOnboardingError('Enter the current 6-digit authenticator code.');
      return;
    }
    setOnboardingBusy(true);
    setOnboardingError('');
    setOnboardingResult('');
    try {
      const challengeResponse = await apiFetch(`${API_URL}/api/v1/platform/mfa/challenges`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'platform.institution.create', code: onboardingTotp }),
      });
      const challengeBody = (await challengeResponse.json()) as ApiResult<{ challengeId: string }>;
      if (!challengeResponse.ok || !challengeBody.data?.challengeId)
        throw new Error(challengeBody.error?.message ?? 'Fresh MFA verification failed.');
      const response = await apiFetch(`${API_URL}/api/v1/platform/institutions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: schoolName.trim(),
          slug: schoolSlug.trim().toLowerCase(),
          timezone: 'Asia/Kolkata',
          locale: 'en-IN',
          currency: 'INR',
          ownerEmails: [
            ownerEmailOne.trim().toLowerCase(),
            ...(ownerEmailTwo.trim() ? [ownerEmailTwo.trim().toLowerCase()] : []),
          ],
          challengeId: challengeBody.data.challengeId,
          confirmed: true,
        }),
      });
      const body = (await response.json()) as ApiResult<{
        institutionId: string;
        status: string;
        invitationCount: number;
      }>;
      if (!response.ok || !body.data)
        throw new Error(body.error?.message ?? 'Institution onboarding failed.');
      setOnboardingResult(
        `Institution created in ${body.data.status.replaceAll('_', ' ')} status. ${body.data.invitationCount} School Owner invitation(s) queued. It becomes operational after the first invited School Owner accepts.`,
      );
      setSchoolName('');
      setSchoolSlug('');
      setOwnerEmailOne('');
      setOwnerEmailTwo('');
      setOnboardingTotp('');
      await loadDashboard();
    } catch (error) {
      setOnboardingError(error instanceof Error ? error.message : 'Institution onboarding failed.');
    } finally {
      setOnboardingBusy(false);
    }
  }

  async function submitSupportGrantAction() {
    if (!supportAction) return;
    if (supportAction.action === 'approve') {
      const duration = Number(supportDuration);
      if (!Number.isInteger(duration) || duration < 1 || duration > 120) {
        setSupportActionError('Duration must be a whole number from 1 to 120 minutes.');
        return;
      }
    } else if (supportReason.trim().length < 5) {
      setSupportActionError('Enter a revocation reason with at least 5 characters.');
      return;
    }
    if (!/^\d{6}$/.test(supportTotp)) {
      setSupportActionError('Enter the current 6-digit authenticator code.');
      return;
    }
    setSupportActionBusy(true);
    setSupportActionError('');
    try {
      const actionCode =
        supportAction.action === 'approve'
          ? 'platform.support_grant.approve'
          : 'platform.support_grant.revoke';
      const challengeResponse = await apiFetch(`${API_URL}/api/v1/platform/mfa/challenges`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: actionCode, code: supportTotp }),
      });
      const challengeBody = (await challengeResponse.json()) as ApiResult<{ challengeId: string }>;
      if (!challengeResponse.ok || !challengeBody.data?.challengeId) {
        throw new Error(challengeBody.error?.message ?? 'Fresh MFA verification failed.');
      }
      const endpoint =
        supportAction.action === 'approve'
          ? `${API_URL}/api/v1/platform/support-grants/${supportAction.grant.id}/approve`
          : `${API_URL}/api/v1/platform/support-grants/${supportAction.grant.id}/revoke`;
      const response = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          challengeId: challengeBody.data.challengeId,
          ...(supportAction.action === 'approve'
            ? { durationMinutes: Number(supportDuration) }
            : { reason: supportReason.trim() }),
        }),
      });
      const body = (await response.json()) as ApiResult<Record<string, unknown>>;
      if (!response.ok) throw new Error(body.error?.message ?? 'Support grant action failed.');
      setSupportAction(null);
      setSupportTotp('');
      setSupportReason('');
      await loadDashboard();
    } catch (error) {
      setSupportActionError(
        error instanceof Error ? error.message : 'Support grant action failed.',
      );
    } finally {
      setSupportActionBusy(false);
    }
  }

  async function retrySecurityNotification() {
    if (!notificationAction) return;
    if (!/^\d{6}$/.test(notificationTotp)) {
      setNotificationActionError('Enter the current 6-digit authenticator code.');
      return;
    }
    setNotificationActionBusy(true);
    setNotificationActionError('');
    try {
      const challengeResponse = await apiFetch(`${API_URL}/api/v1/platform/mfa/challenges`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'platform.notification.manual_retry',
          code: notificationTotp,
        }),
      });
      const challengeBody = (await challengeResponse.json()) as ApiResult<{ challengeId: string }>;
      if (!challengeResponse.ok || !challengeBody.data?.challengeId) {
        throw new Error(challengeBody.error?.message ?? 'Fresh MFA verification failed.');
      }
      const response = await apiFetch(
        `${API_URL}/api/v1/platform/notifications/${notificationAction.id}/retry`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ challengeId: challengeBody.data.challengeId }),
        },
      );
      const body = (await response.json()) as ApiResult<{ scheduled: boolean }>;
      if (!response.ok || !body.data?.scheduled) {
        throw new Error(body.error?.message ?? 'Notification retry could not be scheduled.');
      }
      setNotificationAction(null);
      setNotificationTotp('');
      await loadDashboard();
    } catch (error) {
      setNotificationActionError(
        error instanceof Error ? error.message : 'Notification retry could not be scheduled.',
      );
    } finally {
      setNotificationActionBusy(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await apiFetch(`${API_URL}/api/v1/auth/logout`, { method: 'POST', credentials: 'include' });
    } finally {
      router.replace('/login');
    }
  }

  return (
    <main className="platform-shell">
      <aside className="platform-sidebar">
        <a className="platform-brand" href="/platform" aria-label="Schoovanta Platform home">
          <span className="platform-brand-mark">S</span>
          <span>
            Schoovanta<small>PLATFORM CONSOLE</small>
          </span>
        </a>
        <div className="platform-owner-card">
          <span className="platform-owner-avatar">PO</span>
          <span>
            <strong>Platform Owner</strong>
            <small>Privileged workspace</small>
          </span>
          <span
            className="platform-mfa-indicator"
            title={mfaEnrolled ? 'MFA enabled' : 'MFA setup required'}
          >
            {mfaEnrolled ? '●' : '○'}
          </span>
        </div>
        <p className="platform-nav-label">PLATFORM</p>
        <nav className="platform-nav" aria-label="Platform navigation">
          {navigation.map((item) => (
            <button
              type="button"
              key={item.id}
              className={tab === item.id ? 'active' : ''}
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
              {item.id === 'security' && attentionCount > 0 ? <b>{attentionCount}</b> : null}
            </button>
          ))}
        </nav>
        <div className="platform-sidebar-footer">
          <span>
            <i />{' '}
            {mfaEnrolled
              ? 'MFA protected'
              : mfaEnrolled === false
                ? 'MFA setup required'
                : 'Checking MFA'}
          </span>
          <button type="button" onClick={() => void signOut()} disabled={signingOut}>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </aside>

      <section className="platform-main">
        <header className="platform-topbar">
          <div>
            <span>PLATFORM MANAGEMENT</span>
            <h1>{navigation.find((item) => item.id === tab)?.label}</h1>
          </div>
          <div className="platform-topbar-actions">
            <span className="platform-secure-pill">
              ●{' '}
              {mfaEnrolled
                ? 'MFA verified'
                : mfaEnrolled === false
                  ? 'MFA setup required'
                  : 'Checking security'}
            </span>
            <button type="button" onClick={() => void loadDashboard()} disabled={loading}>
              ↻ Refresh
            </button>
          </div>
        </header>

        {errors.overview ? (
          <div className="platform-alert" role="alert">
            {errors.overview}
          </div>
        ) : null}
        {loading && !overview ? (
          <div className="platform-loading" role="status">
            Loading platform data…
          </div>
        ) : null}

        {tab === 'overview' ? (
          <>
            <section className="platform-welcome">
              <p className="eyebrow">CONTROL CENTRE</p>
              <h2>Platform at a glance</h2>
              <p>
                Operational visibility across Schoovanta without exposing private school records.
              </p>
            </section>
            <section className="platform-metric-grid" aria-label="Platform overview metrics">
              {[
                ['Total schools', overview?.totalSchools, 'All registered institutions', '⌂'],
                ['Active schools', overview?.activeSchools, 'Currently operational', '✓'],
                ['Total students', overview?.totalStudents, 'Aggregate student count', '♧'],
                ['Needs attention', attentionCount, 'Failed or uncertain notifications', '!'],
              ].map(([label, value, hint, icon]) => (
                <article className="platform-metric-card" key={String(label)}>
                  <span className="platform-metric-icon">{icon}</span>
                  <p>{label}</p>
                  <strong>
                    {loading && value === undefined
                      ? '—'
                      : Number(value ?? 0).toLocaleString('en-IN')}
                  </strong>
                  <small>{hint}</small>
                </article>
              ))}
            </section>
            <section className="platform-overview-grid">
              <article className="platform-panel">
                <div className="platform-panel-heading">
                  <div>
                    <span>INSTITUTION HEALTH</span>
                    <h3>School status</h3>
                  </div>
                  <button type="button" onClick={() => setTab('institutions')}>
                    View institutions →
                  </button>
                </div>
                <div className="platform-status-list">
                  {[
                    ['Active', overview?.activeSchools],
                    ['Onboarding', overview?.onboardingSchools],
                    ['Restricted', overview?.restrictedSchools],
                    ['Suspended', overview?.suspendedSchools],
                  ].map(([label, value]) => (
                    <div key={String(label)}>
                      <span>{label}</span>
                      <strong>{Number(value ?? 0).toLocaleString('en-IN')}</strong>
                    </div>
                  ))}
                </div>
              </article>
              <article className="platform-panel">
                <div className="platform-panel-heading">
                  <div>
                    <span>RECENT ACTIVITY</span>
                    <h3>Platform audit</h3>
                  </div>
                  <button type="button" onClick={() => setTab('audit')}>
                    Open audit →
                  </button>
                </div>
                {errors.audit ? (
                  <p className="platform-muted" role="status">
                    {errors.audit}
                  </p>
                ) : (
                  audit.slice(0, 5).map((event) => (
                    <div className="platform-activity-row" key={event.id}>
                      <span className="platform-activity-dot" />
                      <div>
                        <strong>{event.action.replaceAll('.', ' ')}</strong>
                        <small>{formatDate(event.createdAt)}</small>
                      </div>
                    </div>
                  ))
                )}
                {!errors.audit && audit.length === 0 && !loading ? (
                  <p className="platform-muted">No platform audit activity recorded yet.</p>
                ) : null}
              </article>
            </section>
            <section className="platform-panel platform-institutions-preview">
              <div className="platform-panel-heading">
                <div>
                  <span>INSTITUTION DIRECTORY</span>
                  <h3>Schools across the platform</h3>
                </div>
                <button type="button" onClick={() => setTab('institutions')}>
                  View all →
                </button>
              </div>
              <InstitutionTable
                institutions={overview?.institutions ?? []}
                loading={loading}
                onAction={(institution, action) => {
                  setInstitutionAction({ institution, action });
                  setActionReason('');
                  setTotpCode('');
                  setActionError('');
                }}
              />
            </section>
          </>
        ) : null}

        {tab === 'monitoring' ? (
          <section
            className="platform-monitoring-workspace"
            aria-labelledby="platform-monitoring-title"
          >
            <div className="platform-welcome">
              <p className="eyebrow">READ-ONLY SERVICE MONITORING</p>
              <h2 id="platform-monitoring-title">Platform service health</h2>
              <p>
                Live checks against the API liveness and readiness endpoints. These checks do not
                expose school-level records or infrastructure secrets.
              </p>
            </div>
            <div className="platform-metric-grid">
              {(
                [
                  ['API liveness', serviceChecks.api, 'Confirms the API process is responding.'],
                  [
                    'API readiness / database',
                    serviceChecks.database,
                    'Confirms the API readiness check, including its database dependency.',
                  ],
                ] as const
              ).map(([label, check, description]) => (
                <article className="platform-metric-card platform-service-card" key={label}>
                  <span className="platform-metric-icon" aria-hidden="true">
                    {check.status === 'healthy' ? '✓' : check.status === 'checking' ? '…' : '!'}
                  </span>
                  <p>{label}</p>
                  <strong className={statusClass(check.status)}>{check.status}</strong>
                  <small>{description}</small>
                  <small>{check.detail}</small>
                  <small>
                    {check.checkedAt
                      ? `Last checked ${formatDate(check.checkedAt)}`
                      : 'Not checked yet'}
                  </small>
                </article>
              ))}
            </div>
            <div className="platform-panel platform-monitoring-note">
              <strong>Monitoring boundary</strong>
              <p>
                These are point-in-time health checks, not continuous uptime monitoring. They do not
                measure latency, queue depth, email-provider status, CPU, memory, or deployment
                health. Connect an external monitoring provider before treating this console as a
                production observability system.
              </p>
            </div>
          </section>
        ) : null}

        {tab === 'institutions' ? (
          <section className="platform-panel">
            <div className="platform-panel-heading">
              <div>
                <span>PLATFORM DIRECTORY</span>
                <h3>Institutions</h3>
              </div>
              <div className="platform-heading-actions">
                <p className="platform-muted">Aggregate information only</p>
                <button
                  type="button"
                  className="platform-primary-button"
                  onClick={() => {
                    setShowOnboarding(true);
                    setOnboardingError('');
                    setOnboardingResult('');
                  }}
                >
                  + Onboard institution
                </button>
              </div>
            </div>
            <InstitutionTable
              institutions={overview?.institutions ?? []}
              loading={loading}
              onAction={(institution, action) => {
                setInstitutionAction({ institution, action });
                setActionReason('');
                setTotpCode('');
                setActionError('');
              }}
            />
          </section>
        ) : null}
        {tab === 'school-requests' ? (
          <section className="platform-panel">
            <div className="platform-panel-heading">
              <div>
                <span>PUBLIC ONBOARDING</span>
                <h3>School registration requests</h3>
              </div>
              <p className="platform-muted">
                Approval creates the institution and queues owner invitations.
              </p>
            </div>
            {errors.schoolRequests ? (
              <p className="platform-alert" role="alert">
                {errors.schoolRequests}
              </p>
            ) : null}
            {schoolRequests.length === 0 ? (
              <p className="platform-empty">No school registration requests have been submitted.</p>
            ) : (
              schoolRequests.map((item) => (
                <article className="platform-record-row" key={item.id}>
                  <div>
                    <strong>{item.schoolName}</strong>
                    <small>
                      {item.ownerName} · {item.ownerEmail}
                      {item.secondOwnerEmail ? ` · Second owner: ${item.secondOwnerEmail}` : ''}
                    </small>
                    <small>
                      {item.phone} · {item.location} · Submitted {formatDate(item.createdAt)}
                    </small>
                    {item.message ? <small>{item.message}</small> : null}
                    {item.rejectionReason ? <small>Reason: {item.rejectionReason}</small> : null}
                  </div>
                  <div className="platform-support-actions">
                    <span className={statusClass(item.status)}>
                      {item.status.replaceAll('_', ' ')}
                    </span>
                    {item.status === 'pending' ? (
                      <button
                        type="button"
                        className="platform-row-action"
                        onClick={() => {
                          setSchoolRequestAction({ request: item, action: 'review' });
                          setSchoolRequestTotp('');
                          setSchoolRequestError('');
                        }}
                      >
                        Start review
                      </button>
                    ) : null}
                    {['pending', 'under_review'].includes(item.status) ? (
                      <>
                        <button
                          type="button"
                          className="platform-row-action"
                          onClick={() => {
                            setSchoolRequestAction({ request: item, action: 'approve' });
                            setSchoolRequestSlug(
                              item.schoolName
                                .toLowerCase()
                                .trim()
                                .replace(/[^a-z0-9]+/g, '-')
                                .replace(/^-|-$/g, ''),
                            );
                            setSchoolRequestTotp('');
                            setSchoolRequestError('');
                          }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="platform-row-action"
                          onClick={() => {
                            setSchoolRequestAction({ request: item, action: 'reject' });
                            setSchoolRequestReason('');
                            setSchoolRequestTotp('');
                            setSchoolRequestError('');
                          }}
                        >
                          Reject
                        </button>
                      </>
                    ) : null}
                  </div>
                </article>
              ))
            )}
          </section>
        ) : null}
        {tab === 'security' ? (
          <section className="platform-panel">
            <div className="platform-panel-heading">
              <div>
                <span>SECURITY OPERATIONS</span>
                <h3>Security notifications</h3>
              </div>
            </div>
            {errors.security ? (
              <p className="platform-alert" role="alert">
                {errors.security}
              </p>
            ) : notifications.length === 0 ? (
              <p className="platform-empty">No security notifications are available.</p>
            ) : (
              notifications.map((item) => (
                <div className="platform-record-row" key={item.id}>
                  <div>
                    <strong>{item.eventType.replaceAll('_', ' ')}</strong>
                    <small>
                      {formatDate(item.createdAt)}
                      {item.lastErrorCode ? ` · ${item.lastErrorCode}` : ''}
                    </small>
                  </div>
                  <div className="platform-support-actions">
                    <span className={statusClass(item.status)}>
                      {item.status.replaceAll('_', ' ')}
                    </span>
                    {item.status === 'failed_terminal' && item.manualRetryCount < 3 ? (
                      <button
                        type="button"
                        className="platform-row-action"
                        onClick={() => {
                          setNotificationAction(item);
                          setNotificationTotp('');
                          setNotificationActionError('');
                        }}
                      >
                        Retry delivery
                      </button>
                    ) : null}
                    {item.status === 'delivery_unknown' ? (
                      <small className="platform-muted">
                        Provider reconciliation required; retry is blocked.
                      </small>
                    ) : null}
                    {item.status === 'failed_terminal' && item.manualRetryCount >= 3 ? (
                      <small className="platform-muted">Manual retry limit reached.</small>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </section>
        ) : null}
        {tab === 'support' ? (
          <section className="platform-panel">
            <div className="platform-panel-heading">
              <div>
                <span>CONTROLLED SUPPORT</span>
                <h3>Support access history</h3>
              </div>
              <p className="platform-muted">MFA-protected approvals and revocations</p>
            </div>
            {errors.support ? (
              <p className="platform-alert" role="alert">
                {errors.support}
              </p>
            ) : grants.length === 0 ? (
              <p className="platform-empty">No support access grants have been recorded.</p>
            ) : (
              grants.map((grant) => (
                <div className="platform-record-row" key={grant.id}>
                  <div>
                    <strong>
                      {grant.institutionName} · {grant.supportCaseId}
                    </strong>
                    <small>
                      {grant.purpose} · {formatDate(grant.createdAt)}
                      {grant.expiresAt ? ` · Expires ${formatDate(grant.expiresAt)}` : ''}
                    </small>
                  </div>
                  <div className="platform-support-actions">
                    <span className={statusClass(grant.status)}>{grant.status}</span>
                    {grant.status === 'pending' ? (
                      <button
                        type="button"
                        className="platform-row-action"
                        onClick={() => {
                          setSupportAction({ grant, action: 'approve' });
                          setSupportDuration('60');
                          setSupportTotp('');
                          setSupportActionError('');
                        }}
                      >
                        Approve
                      </button>
                    ) : null}
                    {['pending', 'active', 'approved'].includes(grant.status) ? (
                      <button
                        type="button"
                        className="platform-row-action danger"
                        onClick={() => {
                          setSupportAction({ grant, action: 'revoke' });
                          setSupportReason('');
                          setSupportTotp('');
                          setSupportActionError('');
                        }}
                      >
                        Revoke
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </section>
        ) : null}
        {tab === 'audit' ? (
          <section className="platform-audit-workspace">
            <div className="platform-audit-summary">
              <article className="platform-panel">
                <span>EVENTS LOADED</span>
                <strong>{audit.length}</strong>
                <small>Current page · newest first</small>
              </article>
              <article className="platform-panel">
                <span>MATCHING FILTERS</span>
                <strong>{filteredAudit.length}</strong>
                <small>Visible matching records</small>
              </article>
              <article className="platform-panel">
                <span>EVENT CATEGORIES</span>
                <strong>{auditCategories.length}</strong>
                <small>Categories on this page</small>
              </article>
            </div>
            <section className="platform-panel">
              <div className="platform-panel-heading">
                <div>
                  <span>IMMUTABLE PLATFORM HISTORY</span>
                  <h3>Audit investigation</h3>
                  <p className="platform-muted">
                    Search, inspect and export recorded platform activity. Records cannot be edited
                    or deleted.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={exportAuditCsv}
                  disabled={filteredAudit.length === 0}
                >
                  Export CSV ↓
                </button>
              </div>
              <div className="platform-audit-filters">
                <label>
                  Search events
                  <input
                    value={auditSearch}
                    onChange={(event) => setAuditSearch(event.target.value)}
                    placeholder="Action, actor, email, school or target…"
                  />
                </label>
                <label>
                  Category
                  <select
                    value={auditActionFilter}
                    onChange={(event) => setAuditActionFilter(event.target.value)}
                  >
                    <option value="all">All categories</option>
                    {auditCategories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  From
                  <input
                    type="date"
                    value={auditFrom}
                    onChange={(event) => setAuditFrom(event.target.value)}
                  />
                </label>
                <label>
                  To
                  <input
                    type="date"
                    value={auditTo}
                    onChange={(event) => setAuditTo(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setAuditSearch('');
                    setAuditActionFilter('all');
                    setAuditFrom('');
                    setAuditTo('');
                  }}
                >
                  Clear filters
                </button>
              </div>
              {errors.audit ? (
                <p className="platform-alert" role="alert">
                  {errors.audit}
                </p>
              ) : filteredAudit.length === 0 ? (
                <p className="platform-empty">
                  {audit.length
                    ? 'No events match these filters.'
                    : 'No platform audit events are available.'}
                </p>
              ) : (
                <div className="platform-audit-table-wrap">
                  <table className="platform-table platform-audit-table">
                    <thead>
                      <tr>
                        <th>EVENT</th>
                        <th>ACTOR</th>
                        <th>INSTITUTION / TARGET</th>
                        <th>DATE & TIME</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAudit.map((event) => (
                        <tr key={event.id}>
                          <td>
                            <strong>{event.action}</strong>
                            <small>
                              {event.targetType ?? 'Platform'}
                              {event.targetId ? ` · ${event.targetId}` : ''}
                            </small>
                          </td>
                          <td>
                            <strong>{event.actorName ?? 'System / unknown'}</strong>
                            <small>{event.actorEmail ?? event.actorUserId ?? 'No actor ID'}</small>
                          </td>
                          <td>
                            <strong>{event.institutionName ?? 'Platform-wide'}</strong>
                            <small>{event.institutionId ?? '—'}</small>
                          </td>
                          <td>{formatDate(event.createdAt)}</td>
                          <td>
                            <button
                              type="button"
                              className="platform-row-action"
                              onClick={() => setSelectedAudit(event)}
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="platform-audit-pagination">
                <span>
                  Page {auditPage} · {audit.length} records loaded
                </span>
                <div>
                  <button
                    type="button"
                    disabled={auditPage <= 1 || loading}
                    onClick={() => setAuditPage((page) => Math.max(1, page - 1))}
                  >
                    ← Previous
                  </button>
                  <button
                    type="button"
                    disabled={audit.length < 100 || loading}
                    onClick={() => setAuditPage((page) => page + 1)}
                  >
                    Next →
                  </button>
                </div>
              </div>
            </section>
          </section>
        ) : null}

        {selectedAudit ? (
          <div
            className="platform-modal-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setSelectedAudit(null);
            }}
          >
            <section
              className="platform-action-dialog platform-audit-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="platform-audit-detail-title"
            >
              <div className="platform-panel-heading">
                <div>
                  <span>READ-ONLY AUDIT RECORD</span>
                  <h3 id="platform-audit-detail-title">Event details</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close event details"
                  onClick={() => setSelectedAudit(null)}
                >
                  ✕
                </button>
              </div>
              <dl className="platform-audit-details">
                <div>
                  <dt>Action</dt>
                  <dd>{selectedAudit.action}</dd>
                </div>
                <div>
                  <dt>Timestamp</dt>
                  <dd>{formatDate(selectedAudit.createdAt)}</dd>
                </div>
                <div>
                  <dt>Actor</dt>
                  <dd>
                    {selectedAudit.actorName ?? 'System / unknown'} ·{' '}
                    {selectedAudit.actorEmail ?? selectedAudit.actorUserId ?? 'No actor ID'}
                  </dd>
                </div>
                <div>
                  <dt>Institution</dt>
                  <dd>
                    {selectedAudit.institutionName ?? 'Platform-wide'} ·{' '}
                    {selectedAudit.institutionId ?? '—'}
                  </dd>
                </div>
                <div>
                  <dt>Target</dt>
                  <dd>
                    {selectedAudit.targetType ?? '—'} · {selectedAudit.targetId ?? '—'}
                  </dd>
                </div>
                <div>
                  <dt>Event ID</dt>
                  <dd>{selectedAudit.id}</dd>
                </div>
                <div>
                  <dt>Support grant</dt>
                  <dd>{selectedAudit.supportAccessGrantId ?? '—'}</dd>
                </div>
              </dl>
              <h4>Available metadata</h4>
              <pre className="platform-audit-metadata">
                {JSON.stringify(selectedAudit.metadata ?? {}, null, 2)}
              </pre>
              <p className="platform-muted">
                Sensitive metadata is automatically redacted unless your account has the required
                inspection permission.
              </p>
            </section>
          </div>
        ) : null}

        {schoolRequestAction ? (
          <div className="platform-modal-backdrop" role="presentation">
            <form
              className="platform-action-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="school-request-action-title"
              onSubmit={(event) => {
                event.preventDefault();
                void submitSchoolRequestAction();
              }}
            >
              <div className="platform-panel-heading">
                <div>
                  <span>SCHOOL REGISTRATION</span>
                  <h3 id="school-request-action-title">
                    {schoolRequestAction.action === 'review'
                      ? 'Start request review'
                      : schoolRequestAction.action === 'approve'
                        ? 'Approve school request'
                        : 'Reject school request'}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close dialog"
                  disabled={schoolRequestBusy}
                  onClick={() => setSchoolRequestAction(null)}
                >
                  ✕
                </button>
              </div>
              <p className="platform-dialog-warning">
                {schoolRequestAction.action === 'approve'
                  ? 'Approval creates the institution in onboarding-pending status and sends invitations to the supplied owner email addresses. The first owner acceptance activates the school.'
                  : schoolRequestAction.action === 'reject'
                    ? 'The request will be retained with its rejection reason for audit history.'
                    : 'This marks the request as under review. It does not create an institution.'}
              </p>
              {schoolRequestAction.action === 'approve' ? (
                <>
                  <label className="platform-field-label" htmlFor="school-request-slug">
                    School URL slug
                  </label>
                  <input
                    id="school-request-slug"
                    required={schoolRequestAction?.action === 'approve'}
                    value={schoolRequestSlug}
                    onChange={(event) =>
                      setSchoolRequestSlug(
                        event.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9-]/g, '-')
                          .replace(/-+/g, '-')
                          .replace(/^-|-$/g, ''),
                      )
                    }
                    maxLength={100}

                    minLength={2}
                    pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  />
                </>
              ) : null}
              {schoolRequestAction.action === 'reject' ? (
                <>
                  <label className="platform-field-label" htmlFor="school-request-reason">
                    Rejection reason
                  </label>
                  <textarea
                    id="school-request-reason"
                    required={schoolRequestAction?.action === 'reject'}
                    value={schoolRequestReason}
                    onChange={(event) => setSchoolRequestReason(event.target.value)}
                    maxLength={500}
                    rows={3}

                    minLength={3}
                  />
                </>
              ) : null}
              <label className="platform-field-label" htmlFor="school-request-totp">
                Current authenticator code
              </label>
              <input
                id="school-request-totp"
                required
                pattern="[0-9]{6}"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={schoolRequestTotp}
                onChange={(event) =>
                  setSchoolRequestTotp(event.target.value.replace(/\D/g, '').slice(0, 6))
                }
                placeholder="6-digit code"
              />
              {schoolRequestError ? (
                <p className="platform-alert" role="alert">
                  {schoolRequestError}
                </p>
              ) : null}
              <div className="platform-dialog-actions">
                <button
                  type="button"
                  disabled={schoolRequestBusy}
                  onClick={() => setSchoolRequestAction(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={schoolRequestBusy}>
                  {schoolRequestBusy
                    ? 'Submitting…'
                    : schoolRequestAction.action === 'review'
                      ? 'Verify and mark under review'
                      : schoolRequestAction.action === 'approve'
                        ? 'Verify and approve'
                        : 'Verify and reject'}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {showOnboarding ? (
          <div className="platform-modal-backdrop" role="presentation">
            <form
              className="platform-action-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="platform-onboarding-title"
              onSubmit={(event) => {
                event.preventDefault();
                void submitInstitutionOnboarding();
              }}
            >
              <div className="platform-panel-heading">
                <div>
                  <span>NEW INSTITUTION</span>
                  <h3 id="platform-onboarding-title">Onboard a school</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close dialog"
                  disabled={onboardingBusy}
                  onClick={() => setShowOnboarding(false)}
                >
                  ✕
                </button>
              </div>
              <p className="platform-dialog-warning">
                This creates an onboarding-pending institution and sends one required School Owner
                invitation. A second invitation is optional. The school becomes operational after
                the first invited owner accepts.
              </p>
              <label className="platform-field-label" htmlFor="platform-school-name">
                School name
              </label>
              <input
                id="platform-school-name"
                required
                value={schoolName}
                onChange={(event) => {
                  const next = event.target.value;
                  setSchoolName(next);
                  if (!schoolSlug)
                    setSchoolSlug(
                      next
                        .toLowerCase()
                        .trim()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-|-$/g, ''),
                    );
                }}
                maxLength={180}
                placeholder="Example Public School"

                minLength={2}
              />
              <label className="platform-field-label" htmlFor="platform-school-slug">
                School URL slug
              </label>
              <input
                id="platform-school-slug"
                required
                value={schoolSlug}
                onChange={(event) =>
                  setSchoolSlug(
                    event.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9-]/g, '-')
                      .replace(/-+/g, '-')
                      .replace(/^-|-$/g, ''),
                  )
                }
                maxLength={100}
                placeholder="example-public-school"

                minLength={2}
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              />
              <label className="platform-field-label" htmlFor="platform-owner-one">
                First School Owner email
              </label>
              <input
                id="platform-owner-one"
                required
                type="email"
                autoComplete="email"
                value={ownerEmailOne}
                onChange={(event) => setOwnerEmailOne(event.target.value)}
                maxLength={254}
                placeholder="owner1@school.edu"
              />
              <label className="platform-field-label" htmlFor="platform-owner-two">
                Second School Owner email (optional)
              </label>
              <input
                id="platform-owner-two"
                type="email"
                autoComplete="email"
                value={ownerEmailTwo}
                onChange={(event) => setOwnerEmailTwo(event.target.value)}
                maxLength={254}
                placeholder="Add a second owner (optional)"
              />
              <label className="platform-field-label" htmlFor="platform-onboarding-totp">
                Current authenticator code
              </label>
              <input
                id="platform-onboarding-totp"
                required
                pattern="[0-9]{6}"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={onboardingTotp}
                onChange={(event) =>
                  setOnboardingTotp(event.target.value.replace(/\D/g, '').slice(0, 6))
                }
                placeholder="6-digit code"
              />
              {onboardingError ? (
                <p className="platform-alert" role="alert">
                  {onboardingError}
                </p>
              ) : null}
              {onboardingResult ? (
                <p className="platform-success" role="status">
                  {onboardingResult}
                </p>
              ) : null}
              <div className="platform-dialog-actions">
                <button
                  type="button"
                  disabled={onboardingBusy}
                  onClick={() => setShowOnboarding(false)}
                >
                  Close
                </button>
                <button type="submit" className="primary" disabled={onboardingBusy}>
                  {onboardingBusy ? 'Creating…' : 'Verify and create institution'}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {notificationAction ? (
          <div
            className="platform-modal-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !notificationActionBusy)
                setNotificationAction(null);
            }}
          >
            <form
              className="platform-action-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="platform-notification-retry-title"
              onSubmit={(event) => {
                event.preventDefault();
                void retrySecurityNotification();
              }}
            >
              <div className="platform-panel-heading">
                <div>
                  <span>SECURITY OPERATIONS</span>
                  <h3 id="platform-notification-retry-title">Retry failed notification</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close dialog"
                  disabled={notificationActionBusy}
                  onClick={() => setNotificationAction(null)}
                >
                  ✕
                </button>
              </div>
              <p className="platform-dialog-institution">
                {notificationAction.eventType.replaceAll('_', ' ')}
              </p>
              <p className="platform-dialog-warning">
                A retry is allowed only for permanently failed notifications, is capped at three
                manual attempts, and is recorded in the immutable platform audit history.
                Notifications with an uncertain provider outcome cannot be retried here.
              </p>
              <label className="platform-field-label" htmlFor="platform-notification-totp">
                Current authenticator code
              </label>
              <input
                id="platform-notification-totp"
                required
                pattern="[0-9]{6}"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={notificationTotp}
                onChange={(event) =>
                  setNotificationTotp(event.target.value.replace(/\D/g, '').slice(0, 6))
                }
                placeholder="6-digit code"
              />
              {notificationActionError ? (
                <p className="platform-alert" role="alert">
                  {notificationActionError}
                </p>
              ) : null}
              <div className="platform-dialog-actions">
                <button
                  type="button"
                  disabled={notificationActionBusy}
                  onClick={() => setNotificationAction(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={notificationActionBusy}>
                  {notificationActionBusy ? 'Scheduling…' : 'Verify and retry'}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {supportAction ? (
          <div className="platform-modal-backdrop" role="presentation">
            <form
              className="platform-action-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="platform-support-action-title"
              onSubmit={(event) => {
                event.preventDefault();
                void submitSupportGrantAction();
              }}
            >
              <div className="platform-panel-heading">
                <div>
                  <span>CONTROLLED SUPPORT ACCESS</span>
                  <h3 id="platform-support-action-title">
                    {supportAction.action === 'approve'
                      ? 'Approve support grant'
                      : 'Revoke support grant'}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close dialog"
                  disabled={supportActionBusy}
                  onClick={() => setSupportAction(null)}
                >
                  ✕
                </button>
              </div>
              <p className="platform-dialog-institution">
                {supportAction.grant.institutionName} · {supportAction.grant.supportCaseId}
              </p>
              <p className="platform-dialog-warning">
                {supportAction.action === 'approve'
                  ? 'Approval activates only the resources already recorded on this pending grant. Access expires automatically and cannot exceed 120 minutes.'
                  : 'Revocation immediately disables this grant. This action is recorded in the immutable platform audit history.'}
              </p>
              {supportAction.action === 'approve' ? (
                <>
                  <label className="platform-field-label" htmlFor="platform-support-duration">
                    Access duration (minutes, maximum 120)
                  </label>
                  <input
                    id="platform-support-duration"
                    required={supportAction?.action === 'approve'}
                    type="number"
                    min={1}
                    max={120}
                    step={1}
                    value={supportDuration}
                    onChange={(event) => setSupportDuration(event.target.value)}
                  />
                </>
              ) : (
                <>
                  <label className="platform-field-label" htmlFor="platform-support-reason">
                    Revocation reason
                  </label>
                  <textarea
                    id="platform-support-reason"
                    required={supportAction?.action === 'revoke'}
                    rows={3}
                    maxLength={500}
                    value={supportReason}
                    onChange={(event) => setSupportReason(event.target.value)}
                    placeholder="Explain why this support grant is being revoked…"

                    minLength={5}
                  />
                </>
              )}
              <label className="platform-field-label" htmlFor="platform-support-totp">
                Current authenticator code
              </label>
              <input
                id="platform-support-totp"
                required
                pattern="[0-9]{6}"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={supportTotp}
                onChange={(event) =>
                  setSupportTotp(event.target.value.replace(/\D/g, '').slice(0, 6))
                }
                placeholder="6-digit code"
              />
              {supportActionError ? (
                <p className="platform-alert" role="alert">
                  {supportActionError}
                </p>
              ) : null}
              <div className="platform-dialog-actions">
                <button
                  type="button"
                  disabled={supportActionBusy}
                  onClick={() => setSupportAction(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={supportAction.action === 'approve' ? 'primary' : 'danger'}
                  disabled={supportActionBusy}
                >
                  {supportActionBusy
                    ? 'Processing…'
                    : supportAction.action === 'approve'
                      ? 'Verify and approve'
                      : 'Verify and revoke'}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {institutionAction ? (
          <div
            className="platform-modal-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !actionBusy) setInstitutionAction(null);
            }}
          >
            <form
              className="platform-action-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="platform-action-title"
              onSubmit={(event) => {
                event.preventDefault();
                void submitInstitutionAction();
              }}
            >
              <div className="platform-panel-heading">
                <div>
                  <span>INSTITUTION CONTROL</span>
                  <h3 id="platform-action-title">
                    {institutionAction.action === 'suspend'
                      ? 'Suspend institution'
                      : 'Restore institution'}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close dialog"
                  disabled={actionBusy}
                  onClick={() => setInstitutionAction(null)}
                >
                  ✕
                </button>
              </div>
              <p className="platform-dialog-institution">
                {institutionAction.institution.name}{' '}
                <small>({institutionAction.institution.slug})</small>
              </p>
              <p className="platform-dialog-warning">
                {institutionAction.action === 'suspend'
                  ? 'Suspension blocks normal school operations and triggers a security notification to Platform Owners. You can restore the institution later.'
                  : 'Restoration requires fresh authenticator verification. The institution will return to active only if its two distinct owner seats remain valid; otherwise it will return to restricted.'}
              </p>
              <label className="platform-field-label" htmlFor="platform-action-reason">
                Reason for this action
              </label>
              <textarea
                id="platform-action-reason"
                required
                value={actionReason}
                onChange={(event) => setActionReason(event.target.value)}
                rows={3}
                maxLength={500}
                placeholder="Describe the operational or security reason…"

                minLength={5}
              />
              {institutionAction.action === 'restore' ? (
                <>
                  <label className="platform-field-label" htmlFor="platform-action-totp">
                    Authenticator code
                  </label>
                  <input
                    id="platform-action-totp"
                    required={institutionAction?.action === 'restore'}
                    pattern="[0-9]{6}"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(event) =>
                      setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="6-digit code"
                  />
                </>
              ) : null}
              {actionError ? (
                <p className="platform-alert" role="alert">
                  {actionError}
                </p>
              ) : null}
              <div className="platform-dialog-actions">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setInstitutionAction(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={institutionAction.action === 'suspend' ? 'danger' : 'primary'}
                  disabled={actionBusy}
                >
                  {actionBusy
                    ? 'Processing…'
                    : institutionAction.action === 'suspend'
                      ? 'Confirm suspension'
                      : 'Verify and restore'}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        <footer className="platform-footer">
          Schoovanta Platform Console{' '}
          <span>V1 · Privileged actions are server-authorized and audited.</span>
        </footer>
      </section>
    </main>
  );
}

function InstitutionTable({
  institutions,
  loading,
  onAction,
}: {
  institutions: Institution[];
  loading: boolean;
  onAction: (institution: Institution, action: 'suspend' | 'restore') => void;
}) {
  if (loading && institutions.length === 0)
    return <p className="platform-empty">Loading institutions…</p>;
  if (institutions.length === 0)
    return <p className="platform-empty">No institutions have been registered yet.</p>;
  return (
    <div className="platform-table-wrap">
      <table className="platform-table">
        <thead>
          <tr>
            <th>Institution</th>
            <th>Students</th>
            <th>Status</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {institutions.map((institution) => (
            <tr key={institution.id}>
              <td>
                <strong>{institution.name}</strong>
                <small>{institution.slug}</small>
              </td>
              <td>{institution.studentCount.toLocaleString('en-IN')}</td>
              <td>
                <span className={statusClass(institution.status)}>
                  {institution.status.replaceAll('_', ' ')}
                </span>
              </td>
              <td>{formatDate(institution.createdAt)}</td>
              <td>
                {institution.status === 'suspended' ? (
                  <button
                    type="button"
                    className="platform-row-action"
                    onClick={() => onAction(institution, 'restore')}
                  >
                    Restore
                  </button>
                ) : institution.status !== 'archived' ? (
                  <button
                    type="button"
                    className="platform-row-action danger"
                    onClick={() => onAction(institution, 'suspend')}
                  >
                    Suspend
                  </button>
                ) : (
                  <span className="platform-muted">Locked</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
