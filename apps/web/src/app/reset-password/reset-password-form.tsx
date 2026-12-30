'use client';

import { apiFetch } from '../lib/api-client';
import { type FormEvent, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { SchoovantaMark } from '../components/schoovanta-mark';
import { ThemeToggle } from '../components/theme-toggle';
import { useAuthMotion } from '../lib/motion';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function ResetPasswordForm({ token }: { token: string }) {
  const rootRef = useRef<HTMLElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const isConfirming = token.length > 0;

  useAuthMotion(rootRef);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setError('');
    if (isConfirming && password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const response = await apiFetch(
        `${API_URL}/api/v1/auth/password-reset/${isConfirming ? 'confirm' : 'request'}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(isConfirming ? { token, newPassword: password } : { email }),
        },
      );
      const result = (await response.json()) as {
        data?: { message?: string; passwordUpdated?: boolean };
        error?: { message?: string };
      };
      if (!response.ok) {
        setError(result.error?.message ?? 'We could not complete that request.');
        return;
      }
      setMessage(
        isConfirming
          ? 'Your password has been updated. All previous sessions have been signed out.'
          : (result.data?.message ??
              'If an active account matches that email, a reset link will be sent.'),
      );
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
          <h1>{isConfirming ? 'Choose a new password' : 'Reset your password'}</h1>
          <p>
            {isConfirming
              ? 'Use a strong password you have not used before.'
              : 'Enter your account email. If it matches an active account, we will send a secure reset link.'}
          </p>
        </div>
        <form className="auth-form" onSubmit={handleSubmit}>
          {isConfirming ? (
            <>
              <label htmlFor="new-password">New password</label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={1024}
                placeholder="At least 12 characters"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <label htmlFor="confirm-password">Confirm new password</label>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={1024}
                placeholder="Enter the password again"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </>
          ) : (
            <>
              <label htmlFor="reset-email">Email address</label>
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                maxLength={254}
                placeholder="you@school.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </>
          )}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? (
            <p className="form-success" role="status">
              {message}
            </p>
          ) : null}
          <button className="sign-in-button" type="submit" disabled={submitting}>
            <span>
              {submitting ? 'Please wait…' : isConfirming ? 'Update password' : 'Send reset link'}
            </span>
            <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </form>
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
      </section>
    </main>
  );
}
