'use client';

import { apiFetch } from '../lib/api-client';
import { type FormEvent, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { SchoovantaMark } from '../components/schoovanta-mark';
import { ThemeToggle } from '../components/theme-toggle';
import { useAuthMotion } from '../lib/motion';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function AcceptInvitationForm({ token }: { token: string }) {
  const router = useRouter();
  const rootRef = useRef<HTMLElement>(null);
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [accepted, setAccepted] = useState(false);

  useAuthMotion(rootRef);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!token || token.length < 40) {
      setError(
        'This invitation link is missing or invalid. Ask your school administrator to send a new invitation.',
      );
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const response = await apiFetch(`${API_URL}/api/v1/auth/invitations/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, fullName: fullName.trim(), newPassword: password }),
      });
      const result = (await response.json()) as {
        data?: { invitationAccepted?: boolean; accountCreated?: boolean };
        error?: { message?: string; code?: string };
      };
      if (!response.ok || !result.data?.invitationAccepted) {
        setError(
          result.error?.message ??
            'We could not accept this invitation. Please try again or request a new link.',
        );
        return;
      }
      setAccepted(true);
    } catch {
      setError('Could not connect to Schoovanta. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main ref={rootRef} className="auth-page reset-page">
      <section className="reset-panel" data-motion="auth-panel">
        <div className="auth-brand-row" style={{ marginBottom: 24 }}>
          <Link className="brand" href="/login">
            <SchoovantaMark className="brand-mark" />
            <span>Schoovanta</span>
          </Link>
          <ThemeToggle />
        </div>
        <div className="auth-panel-heading reset-heading">
          <h1>{accepted ? 'Invitation accepted' : 'Join your school on Schoovanta'}</h1>
          <p>
            {accepted
              ? 'Your account is ready. Sign in to continue to your school workspace.'
              : 'Create your account to accept this invitation. Use a strong password with at least 12 characters.'}
          </p>
        </div>
        {accepted ? (
          <div className="auth-form">
            <p className="form-success" role="status">
              Your invitation has been accepted successfully.
            </p>
            <button className="sign-in-button" type="button" onClick={() => router.push('/login')}>
              <span>Continue to sign in</span>
              <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        ) : !token || token.length < 40 ? (
          <div className="auth-form">
            <p className="form-error" role="alert">
              This invitation link is missing or invalid. Please ask your school administrator for a
              new invitation.
            </p>
            <Link
              className="back-to-signin"
              href="/login"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
              <span>Back to sign in</span>
            </Link>
          </div>
        ) : (
          <form className="auth-form" onSubmit={handleSubmit}>
            <label htmlFor="invitation-full-name">Your full name</label>
            <input
              id="invitation-full-name"
              type="text"
              autoComplete="name"
              maxLength={160}
              placeholder="Enter your full name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              required
            />
            <label htmlFor="invitation-password">Create password</label>
            <input
              id="invitation-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={1024}
              placeholder="At least 12 characters"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <label htmlFor="invitation-confirm-password">Confirm password</label>
            <input
              id="invitation-confirm-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={1024}
              placeholder="Enter the password again"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
            />
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
            <button className="sign-in-button" type="submit" disabled={submitting}>
              <span>{submitting ? 'Accepting invitation…' : 'Accept invitation'}</span>
              <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </form>
        )}
        {!accepted ? (
          <div style={{ marginTop: 18 }}>
            <Link
              className="back-to-signin"
              href="/login"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
              <span>Back to sign in</span>
            </Link>
          </div>
        ) : null}
      </section>
    </main>
  );
}
