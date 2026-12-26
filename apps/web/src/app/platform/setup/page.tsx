'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '../../lib/api-client';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type ApiResult<T> = { data?: T; error?: { message?: string } };

type Enrollment = { factorId: string; secret: string; otpauthUri: string };
type Verification = { enrolled: true; factorId: string; backupCodes: string[] };
type MfaStatus = { enrolled: boolean; enrollmentPending: boolean };

export default function PlatformOwnerSetupPage() {
  const router = useRouter();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function loadMfaStatus() {
      try {
        const response = await apiFetch(`${API_URL}/api/v1/platform/mfa/totp/status`, {
          method: 'GET',
          credentials: 'include',
        });
        const body = (await response.json()) as ApiResult<MfaStatus>;
        if (!response.ok || !body.data) {
          if (!cancelled) setError(body.error?.message ?? 'Could not check MFA status.');
          return;
        }
        if (!cancelled) {
          setStatus(body.data);
          if (body.data.enrolled) router.replace('/platform');
        }
      } catch {
        if (!cancelled) setError('Could not connect to Schoovanta. Please try again.');
      } finally {
        if (!cancelled) setCheckingStatus(false);
      }
    }
    void loadMfaStatus();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function beginEnrollment() {
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/platform/mfa/totp/enroll`, {
        method: 'POST',
        credentials: 'include',
      });
      const body = (await response.json()) as ApiResult<Enrollment>;
      if (!response.ok || !body.data) {
        setError(body.error?.message ?? 'Could not start authenticator enrollment.');
        return;
      }
      setEnrollment(body.data);
    } catch {
      setError('Could not connect to Schoovanta. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function verifyEnrollment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enrollment) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/platform/mfa/totp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ factorId: enrollment.factorId, code }),
      });
      const body = (await response.json()) as ApiResult<Verification>;
      if (!response.ok || !body.data) {
        setError(body.error?.message ?? 'The authenticator code could not be verified.');
        return;
      }
      setBackupCodes(body.data.backupCodes);
    } catch {
      setError('Could not connect to Schoovanta. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="platform-setup-page">
      <section className="platform-setup-card">
        <div className="auth-panel-heading">
          <p className="eyebrow">Platform security</p>
          <h1>Secure your Platform Owner account</h1>
          <p>
            Authenticator-based multi-factor authentication is required before platform operations
            are available.
          </p>
        </div>

        {checkingStatus && <p role="status">Checking your authenticator security status…</p>}

        {!checkingStatus && status?.enrolled && !backupCodes && (
          <section aria-live="polite">
            <h2>Authenticator already enabled</h2>
            <p>
              Multi-factor authentication is active for your Platform Owner account. You do not need
              to set it up again.
            </p>
            <p>
              Keep your backup codes somewhere secure. Sign out and sign back in to refresh your
              session.
            </p>
            <a className="auth-submit" href="/login">
              Return to sign in
            </a>
          </section>
        )}

        {!checkingStatus && status && !status.enrolled && !enrollment && !backupCodes && (
          <button type="button" className="auth-submit" onClick={beginEnrollment} disabled={busy}>
            {busy
              ? 'Preparing enrollment…'
              : status.enrollmentPending
                ? 'Continue authenticator setup'
                : 'Set up authenticator app'}
          </button>
        )}

        {enrollment && !backupCodes && (
          <>
            <p>
              Open Google Authenticator, 2FAS, or another TOTP authenticator and add an account
              using this setup key.
            </p>
            <label htmlFor="totp-secret">Setup key</label>
            <input id="totp-secret" readOnly value={enrollment.secret} autoComplete="off" />
            <p>Alternatively, copy this provisioning URI into a compatible authenticator:</p>
            <textarea readOnly value={enrollment.otpauthUri} rows={3} />
            <form onSubmit={verifyEnrollment}>
              <label htmlFor="totp-code">Six-digit authenticator code</label>
              <input
                id="totp-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                required
              />
              <button type="submit" className="auth-submit" disabled={busy || code.length !== 6}>
                {busy ? 'Verifying…' : 'Verify and enable MFA'}
              </button>
            </form>
          </>
        )}

        {backupCodes && (
          <section aria-live="polite">
            <h2>Save your one-time backup codes</h2>
            <p>
              MFA is enabled. Store these codes in a password manager or another secure place. Each
              code can be used once. This list will not be shown again.
            </p>
            <pre
              style={{
                whiteSpace: 'pre-wrap',
                userSelect: 'all',
                padding: 16,
                borderRadius: 8,
                background: 'var(--surface-muted, #eee)',
              }}
            >
              {backupCodes.join('\n')}
            </pre>
            <button
              type="button"
              className="auth-submit"
              onClick={() => navigator.clipboard.writeText(backupCodes.join('\n'))}
            >
              Copy backup codes
            </button>
            <p>
              After saving them, sign out and sign in again. Platform Owner operations will then
              require MFA.
            </p>
          </section>
        )}

        {error && (
          <p role="alert" className="auth-error">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
