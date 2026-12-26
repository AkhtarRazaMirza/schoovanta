'use client';

import Link from 'next/link';
import { useState } from 'react';
import { apiFetch } from '../lib/api-client';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

type ApiResult<T> = { data?: T; error?: { message?: string } };

export default function RegisterSchoolPage() {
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
    <main className="auth-page">
      <div className="auth-orb auth-orb-one" aria-hidden="true" />
      <div className="auth-orb auth-orb-two" aria-hidden="true" />
      <div className="auth-layout">
        <section className="auth-story">
          <div className="auth-brand-row">
            <Link className="brand" href="/">
              Schoovanta
            </Link>
          </div>
          <Link className="brand" href="/">
            Schoovanta
          </Link>
          <div>
            <p className="eyebrow">SCHOOL ONBOARDING</p>
            <h1>Bring your school into a calmer workspace.</h1>
            <p className="story-description">
              Share a few details and the Schoovanta Platform Owner will review your registration
              request. An institution is created only after approval.
            </p>
          </div>
          <p className="story-footnote">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        </section>
        <section className="auth-panel">
          {submitted ? (
            <div role="status">
              <p className="eyebrow">REQUEST RECEIVED</p>
              <h2>Thank you for registering.</h2>
              <p>
                Your school registration request has been submitted for review. If it is approved,
                an invitation will be sent to the School Owner email address you provided.
              </p>
              <Link className="sign-in-button" href="/">
                Back to Schoovanta
              </Link>
            </div>
          ) : (
            <>
              <p className="eyebrow">GET STARTED</p>
              <div className="auth-panel-heading">
                <h2>Register your school</h2>
              </div>
              <p className="story-description">All fields marked required must be completed.</p>
              <form className="auth-form" onSubmit={submit}>
                <label htmlFor="school-name">School name</label>
                <input
                  id="school-name"
                  required
                  minLength={2}
                  maxLength={180}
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
                  value={ownerEmail}
                  onChange={(event) => setOwnerEmail(event.target.value)}
                />
                <label htmlFor="second-owner-email">Second School Owner email (optional)</label>
                <input
                  id="second-owner-email"
                  type="email"
                  maxLength={254}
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
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                />
                <label htmlFor="school-message">Additional information (optional)</label>
                <textarea
                  className="registration-textarea"
                  id="school-message"
                  maxLength={1200}
                  rows={3}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                />
                {error ? (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                ) : null}
                <button className="sign-in-button" type="submit" disabled={busy}>
                  {busy ? 'Submitting…' : 'Submit registration request'}
                </button>
              </form>
              <p className="story-footnote">
                Submitting this form does not create an account or activate a school.
              </p>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
