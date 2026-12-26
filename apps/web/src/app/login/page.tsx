'use client';

import { apiFetch } from '../lib/api-client';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SchoovantaMark } from '../components/schoovanta-mark';
import { ThemeToggle } from '../components/theme-toggle';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const DEV_PREVIEW_ENABLED =
  process.env.NEXT_PUBLIC_APP_ENV === 'development' &&
  process.env.NEXT_PUBLIC_DEV_PREVIEW === 'true';

const previewDashboards = [
  { value: 'owner', label: 'School Owner dashboard' },
  { value: 'principal', label: 'Principal dashboard' },
  { value: 'administrator', label: 'School Administrator dashboard' },
  { value: 'accountant', label: 'Accountant dashboard' },
  { value: 'teacher', label: 'Teacher dashboard' },
];

type LoginResponse = {
  data?: {
    user: { id: string; email: string; fullName: string };
    institution: { id: string; name: string; slug: string; roles: string[] } | null;
    isPlatformOwner?: boolean;
  };
  error?: { message?: string };
};

type WorkspaceOption = {
  id: string;
  name: string;
  slug: string;
  status: string;
  workspaceMode: 'active' | 'onboarding_pending' | 'restricted';
};

export default function HomePage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[] | null>(null);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [previewRole, setPreviewRole] = useState('principal');
  const [isOpeningPreview, setIsOpeningPreview] = useState(false);

  function openDevelopmentPreview() {
    if (!DEV_PREVIEW_ENABLED || isOpeningPreview) return;
    setIsOpeningPreview(true);
    setError('');
    try {
      sessionStorage.setItem('schoovanta_institution_slug', 'schoovanta-demo');
      document.cookie = `schoovanta_dev_preview_role=${encodeURIComponent(previewRole)}; Path=/; SameSite=Lax`;
      router.push('/dashboard');
    } catch {
      setError('Unable to open the local preview. Check browser storage permissions.');
      setIsOpeningPreview(false);
    }
  }

  async function selectWorkspace(workspace: WorkspaceOption) {
    setError('');
    setIsSubmitting(true);
    try {
      const selectRes = await apiFetch(`${API_URL}/api/v1/auth/active-institution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ institutionId: workspace.id }),
      });
      const selectBody = (await selectRes.json()) as { error?: { message?: string } };
      if (!selectRes.ok) {
        setError(selectBody.error?.message ?? 'Unable to open selected school workspace.');
        return;
      }
      sessionStorage.setItem('schoovanta_institution_slug', workspace.slug);
      router.push('/dashboard');
    } catch {
      setError('Could not connect to Schoovanta. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);

    try {
      const response = await apiFetch(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      const result = (await response.json()) as LoginResponse;
      if (!response.ok || !result.data) {
        setError(result.error?.message ?? 'Unable to sign in. Please try again.');
        return;
      }

      if (result.data.isPlatformOwner) {
        const mfaStatusResponse = await apiFetch(`${API_URL}/api/v1/platform/mfa/totp/status`, {
          credentials: 'include',
          cache: 'no-store',
        });
        const mfaStatus = (await mfaStatusResponse.json()) as {
          data?: { enrolled: boolean };
          error?: { message?: string };
        };
        if (!mfaStatusResponse.ok || !mfaStatus.data) {
          setError(mfaStatus.error?.message ?? 'Unable to verify Platform Owner security status.');
          return;
        }
        router.push(mfaStatus.data.enrolled ? '/platform' : '/platform/setup');
        return;
      }

      const mineRes = await apiFetch(`${API_URL}/api/v1/institutions/mine`, {
        credentials: 'include',
        cache: 'no-store',
      });
      const mineBody = (await mineRes.json()) as { data?: { workspaces?: WorkspaceOption[] } };
      const available = mineBody.data?.workspaces ?? [];
      if (available.length === 0) {
        setWorkspaces([]);
        setError('Signed in, but no active school workspace is available for this account.');
        return;
      }
      if (available.length === 1) {
        await selectWorkspace(available[0]!);
        return;
      }
      setWorkspaces(available);
    } catch {
      setError('Could not connect to Schoovanta. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-orb auth-orb-one" aria-hidden="true" />
      <div className="auth-orb auth-orb-two" aria-hidden="true" />
      <section className="auth-layout" aria-labelledby="auth-title">
        <div className="auth-story">
          <div className="auth-brand-row">
            <a className="brand" href="/" aria-label="Schoovanta home">
              <SchoovantaMark className="brand-mark" />
              <span>Schoovanta</span>
            </a>
            <ThemeToggle />
          </div>
          <div className="story-copy">
            <p className="eyebrow">A calmer way to run your school</p>
            <h1>More time for what matters.</h1>
            <p className="story-description">
              Keep student records, school fees, and daily attendance organized in one secure
              workspace.
            </p>
          </div>
          <div className="story-footnote">
            <span className="status-dot" />
            <span>Built for focused school operations</span>
          </div>
        </div>

        <div className="auth-panel">
          <div className="auth-panel-heading">
            <p className="eyebrow">Welcome back</p>
            <h2 id="auth-title">Sign in to your school</h2>
            <p>Use the account provided by your school administrator.</p>
          </div>

          {DEV_PREVIEW_ENABLED ? (
            <section className="dev-preview-login" aria-label="Development dashboard preview">
              <div>
                <p className="dev-preview-login-eyebrow">LOCAL DEVELOPMENT ONLY</p>
                <h3>Preview a dashboard</h3>
                <p>
                  Open a seeded demo role without entering credentials. Permissions remain
                  role-scoped.
                </p>
              </div>
              <label htmlFor="dev-preview-role">Dashboard role</label>
              <select
                id="dev-preview-role"
                value={previewRole}
                onChange={(event) => setPreviewRole(event.target.value)}
              >
                {previewDashboards.map((dashboard) => (
                  <option key={dashboard.value} value={dashboard.value}>
                    {dashboard.label}
                  </option>
                ))}
              </select>
              <button
                className="sign-in-button dev-preview-open"
                type="button"
                onClick={openDevelopmentPreview}
                disabled={isOpeningPreview}
              >
                {isOpeningPreview ? 'Opening preview…' : 'Open selected dashboard'}
                <span aria-hidden="true">↗</span>
              </button>
            </section>
          ) : null}

          {workspaces && workspaces.length > 1 ? (
            <div className="auth-form" aria-label="Choose school workspace">
              <p className="eyebrow">Select a school workspace</p>
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  className="sign-in-button"
                  disabled={isSubmitting}
                  onClick={() => void selectWorkspace(ws)}
                >
                  {ws.name}
                  {ws.workspaceMode !== 'active' ? ` (${ws.workspaceMode.replace('_', ' ')})` : ''}
                </button>
              ))}
            </div>
          ) : (
            <form className="auth-form" onSubmit={handleSubmit}>
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                placeholder="you@school.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={254}
                required
              />

              <div className="password-label-row">
                <label htmlFor="password">Password</label>
                <a className="forgot-password" href="/reset-password">
                  Forgot password?
                </a>
              </div>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                maxLength={1024}
                required
              />

              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}

              <button className="sign-in-button" type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Signing in…' : 'Sign in'}
                <span aria-hidden="true">↗</span>
              </button>
            </form>
          )}

          <p className="auth-help">Need access? Contact your school administrator.</p>
          <p className="auth-security">
            Your session is protected with a secure, httpOnly sign-in cookie.
          </p>
        </div>
      </section>
      <footer className="page-footer">
        <span>© {new Date().getFullYear()} Schoovanta</span>
        <span>School operations, made clearer.</span>
      </footer>
    </main>
  );
}
