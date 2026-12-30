'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { SchoovantaMark } from '../components/schoovanta-mark';
import { ThemeToggle } from '../components/theme-toggle';
import { apiFetch } from '../lib/api-client';
import { useAuthMotion } from '../lib/motion';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type ApiResult<T> = { data?: T; error?: { message?: string } };

export default function RegisterSchoolPage() {
  const rootRef = useRef<HTMLElement>(null);
  const [schoolName, setSchoolName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [secondOwnerEmail, setSecondOwnerEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useAuthMotion(rootRef);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`${API_URL}/api/v1/school-registration`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          schoolName,
          ownerName,
          ownerEmail,
          ...(secondOwnerEmail.trim() ? { secondOwnerEmail } : {}),
          phone,
          location,
          ...(message.trim() ? { message } : {}),
        }),
      });
      const body = (await response.json()) as ApiResult<{ requestId: string; status: string }>;
      if (!response.ok || !body.data)
        throw new Error(body.error?.message ?? 'Unable to submit your request.');
      setSubmitted(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to submit your request.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main ref={rootRef} className="auth-page">
      <div className="auth-layout">
        <section className="auth-story" data-motion="auth-story">
          <div className="auth-brand-row">
            <Link className="brand" href="/" aria-label="Schoovanta home">
              <SchoovantaMark className="brand-mark" />
              <span>Schoovanta</span>
            </Link>
            <ThemeToggle />
          </div>
          <div className="story-copy">
            <h1>Bring your school into a calmer workspace.</h1>
            <p className="story-description">
              Share a few details and the Schoovanta Platform Owner will review your registration
              request. An institution workspace is created only after approval.
            </p>
          </div>
          <p className="story-footnote">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        </section>
        <section className="auth-panel" data-motion="auth-panel">
          {submitted ? (
            <div role="status">
              <div className="auth-panel-heading">
                <CheckCircle2
                  size={28}
                  strokeWidth={1.8}
                  style={{ color: 'var(--color-success)', marginBottom: 12 }}
                  aria-hidden="true"
                />
                <h2>Thank you for registering.</h2>
                <p>
                  Your school registration request has been submitted for review. If approved, an
                  invitation will be sent to the School Owner email address you provided.
                </p>
              </div>
              <div style={{ marginTop: 24 }}>
                <Link className="sign-in-button" href="/">
                  <ArrowLeft size={16} strokeWidth={2} aria-hidden="true" />
                  <span>Back to Schoovanta</span>
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="auth-panel-heading">
                <h2>Register your school</h2>
                <p>All fields except the optional second owner email and notes are required.</p>
              </div>
              <form className="auth-form" onSubmit={submit}>
                <label htmlFor="school-name">School name</label>
                <input
                  id="school-name"
                  required
                  minLength={2}
                  maxLength={180}
                  placeholder="Example Public School"
                  value={schoolName}
                  onChange={(event) => setSchoolName(event.target.value)}
                />
                <label htmlFor="owner-name">School Owner full name</label>
                <input
                  id="owner-name"
                  required
                  minLength={2}
                  maxLength={160}
                  autoComplete="name"
                  placeholder="Full legal name"
                  value={ownerName}
                  onChange={(event) => setOwnerName(event.target.value)}
                />
                <label htmlFor="owner-email">First School Owner email</label>
                <input
                  id="owner-email"
                  required
                  type="email"
                  maxLength={254}
                  autoComplete="email"
                  placeholder="owner@school.edu"
                  value={ownerEmail}
                  onChange={(event) => setOwnerEmail(event.target.value)}
                />
                <label htmlFor="second-owner-email">Second School Owner email (optional)</label>
                <input
                  id="second-owner-email"
                  type="email"
                  maxLength={254}
                  placeholder="co-owner@school.edu"
                  value={secondOwnerEmail}
                  onChange={(event) => setSecondOwnerEmail(event.target.value)}
                />
                <label htmlFor="school-phone">Phone number</label>
                <input
                  id="school-phone"
                  required
                  type="tel"
                  minLength={7}
                  maxLength={32}
                  autoComplete="tel"
                  placeholder="+91 98765 43210"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
                <label htmlFor="school-location">School location</label>
                <input
                  id="school-location"
                  required
                  minLength={2}
                  maxLength={240}
                  autoComplete="street-address"
                  placeholder="City, State"
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                />
                <label htmlFor="school-message">Additional information (optional)</label>
                <textarea
                  className="registration-textarea"
                  id="school-message"
                  maxLength={1200}
                  rows={3}
                  placeholder="Approximate student strength or onboarding notes"
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                />
                {error ? (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                ) : null}
                <button className="sign-in-button" type="submit" disabled={busy}>
                  <span>{busy ? 'Submitting…' : 'Submit registration request'}</span>
                  <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </form>
              <p className="auth-help">
                Submitting this form does not create an account or activate a school immediately.
              </p>
            </>
          )}
        </section>
      </div>
      <footer className="page-footer">
        <span>© {new Date().getFullYear()} Schoovanta</span>
        <span>School operations, made clearer.</span>
      </footer>
    </main>
  );
}
