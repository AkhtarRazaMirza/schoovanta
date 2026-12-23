'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../components/workspace-loading';
import { apiFetch } from '../../lib/api-client';
import styles from './settings.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const WEEKDAYS = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
];

type CurrentContext = {
  user: { id: string; email: string; fullName: string };
  institution: {
    id: string;
    name: string;
    slug: string;
    status?: string;
    roles: string[];
    permissions: string[];
  };
};

type CalendarHoliday = { date: string; name: string };

type InstitutionWorkspace = {
  institution: {
    id: string;
    name: string;
    slug: string;
    status: string;
    timezone: string;
    locale: string;
    currency: string;
  };
  settings: {
    attendancePolicy: {
      markingWindow?: { opensAt?: string; closesAt?: string };
      lateCutoff?: string | null;
      holidays?: { weekdays?: number[]; dates?: string[] };
      leaveStatuses?: string[];
      excusedEnabled?: boolean;
      halfDayEnabled?: boolean;
    };
    calendarPolicy: {
      workingDays?: number[];
      holidays?: CalendarHoliday[];
    };
  };
};

type ApiResponse<T> = {
  data?: T;
  error?: {
    code?: string;
    message?: string;
    details?: Array<{ path?: Array<string | number>; message?: string }>;
  };
};

type FormState = {
  name: string;
  timezone: string;
  locale: string;
  currency: string;
  opensAt: string;
  closesAt: string;
  lateCutoff: string;
  attendanceHolidayWeekdays: number[];
  attendanceHolidayDates: string;
  leaveStatuses: string;
  excusedEnabled: boolean;
  halfDayEnabled: boolean;
  workingDays: number[];
  calendarHolidays: CalendarHoliday[];
};

function toFormState(workspace: InstitutionWorkspace): FormState {
  const attendance = workspace.settings.attendancePolicy ?? {};
  const calendar = workspace.settings.calendarPolicy ?? {};
  return {
    name: workspace.institution.name,
    timezone: workspace.institution.timezone,
    locale: workspace.institution.locale,
    currency: workspace.institution.currency,
    opensAt: attendance.markingWindow?.opensAt ?? '',
    closesAt: attendance.markingWindow?.closesAt ?? '',
    lateCutoff: attendance.lateCutoff ?? '',
    attendanceHolidayWeekdays: [...(attendance.holidays?.weekdays ?? [])].sort((a, b) => a - b),
    attendanceHolidayDates: (attendance.holidays?.dates ?? []).join(', '),
    leaveStatuses: (attendance.leaveStatuses ?? []).join(', '),
    excusedEnabled: Boolean(attendance.excusedEnabled),
    halfDayEnabled: Boolean(attendance.halfDayEnabled),
    workingDays: [...(calendar.workingDays ?? [1, 2, 3, 4, 5, 6])].sort((a, b) => a - b),
    calendarHolidays: (calendar.holidays ?? []).map((item) => ({
      date: item.date,
      name: item.name,
    })),
  };
}

function parseCsvList(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export default function SettingsPage() {
  const router = useRouter();
  const [context, setContext] = useState<CurrentContext>();
  const [loaded, setLoaded] = useState<InstitutionWorkspace>();
  const [baseline, setBaseline] = useState<FormState>();
  const [form, setForm] = useState<FormState>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  const loadSettings = useCallback(async () => {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) {
      router.replace('/login');
      return;
    }
    try {
      const meRes = await apiFetch(`${API_URL}/api/v1/auth/me`, {
        credentials: 'include',
        headers: { 'x-institution-slug': slug },
        cache: 'no-store',
      });
      const meBody = (await meRes.json()) as ApiResponse<CurrentContext>;
      if (!meRes.ok || !meBody.data?.institution) {
        sessionStorage.removeItem('schoovanta_institution_slug');
        router.replace('/login');
        return;
      }
      setContext(meBody.data);

      if (meBody.data.institution.status === 'onboarding_pending') {
        router.replace('/dashboard');
        return;
      }

      if (!meBody.data.institution.permissions.includes('institution.read')) {
        setError('Your role does not have permission to view institution settings.');
        return;
      }

      const instRes = await apiFetch(`${API_URL}/api/v1/school/institution`, {
        credentials: 'include',
        headers: { 'x-institution-slug': slug },
        cache: 'no-store',
      });
      const instBody = (await instRes.json()) as ApiResponse<InstitutionWorkspace>;
      if (!instRes.ok || !instBody.data) {
        setError(instBody.error?.message ?? 'Unable to load institution settings.');
        return;
      }
      const initial = toFormState(instBody.data);
      setLoaded(instBody.data);
      setBaseline(initial);
      setForm(initial);
    } catch {
      setError('Unable to reach the server while loading settings.');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    let active = true;
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    if (!slug) {
      router.replace('/login');
      return () => {
        active = false;
      };
    }
    void apiFetch(`${API_URL}/api/v1/auth/me`, {
      credentials: 'include',
      headers: { 'x-institution-slug': slug },
      cache: 'no-store',
    })
      .then(async (meRes) => {
        const meBody = (await meRes.json()) as ApiResponse<CurrentContext>;
        if (!active) return;
        if (!meRes.ok || !meBody.data?.institution) {
          sessionStorage.removeItem('schoovanta_institution_slug');
          router.replace('/login');
          return;
        }
        setContext(meBody.data);
        if (meBody.data.institution.status === 'onboarding_pending') {
          router.replace('/dashboard');
          return;
        }
        if (!meBody.data.institution.permissions.includes('institution.read')) {
          setError('Your role does not have permission to view institution settings.');
          return;
        }
        const instRes = await apiFetch(`${API_URL}/api/v1/school/institution`, {
          credentials: 'include',
          headers: { 'x-institution-slug': slug },
          cache: 'no-store',
        });
        const instBody = (await instRes.json()) as ApiResponse<InstitutionWorkspace>;
        if (!active) return;
        if (!instRes.ok || !instBody.data) {
          setError(instBody.error?.message ?? 'Unable to load institution settings.');
          return;
        }
        const initial = toFormState(instBody.data);
        setLoaded(instBody.data);
        setBaseline(initial);
        setForm(initial);
      })
      .catch(() => {
        if (active) setError('Unable to reach the server while loading settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  async function signOut() {
    const slug = sessionStorage.getItem('schoovanta_institution_slug');
    try {
      await apiFetch(`${API_URL}/api/v1/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: slug ? { 'x-institution-slug': slug } : {},
      });
    } finally {
      sessionStorage.removeItem('schoovanta_institution_slug');
      router.replace('/login');
    }
  }

  const isSchoolOwner = context?.institution.roles.includes('school_owner') ?? false;
  const canUpdateAny = context?.institution.permissions.includes('institution.update') ?? false;
  const canEditIdentityRegional = canUpdateAny && isSchoolOwner;

  const changedPayload = useMemo(() => {
    if (!form || !baseline) return null;
    const payload: Record<string, unknown> = {};

    if (canEditIdentityRegional) {
      if (form.name.trim() !== baseline.name.trim()) payload.name = form.name.trim();
      if (form.timezone.trim() !== baseline.timezone.trim())
        payload.timezone = form.timezone.trim();
      if (form.locale.trim() !== baseline.locale.trim()) payload.locale = form.locale.trim();
      if (form.currency.trim().toUpperCase() !== baseline.currency.trim().toUpperCase()) {
        payload.currency = form.currency.trim().toUpperCase();
      }
    }

    const attendanceDiff: Record<string, unknown> = {};
    if (form.opensAt !== baseline.opensAt || form.closesAt !== baseline.closesAt) {
      const mw: Record<string, string> = {};
      if (form.opensAt.trim()) mw.opensAt = form.opensAt.trim();
      if (form.closesAt.trim()) mw.closesAt = form.closesAt.trim();
      attendanceDiff.markingWindow = mw;
    }
    if (form.lateCutoff !== baseline.lateCutoff) {
      attendanceDiff.lateCutoff = form.lateCutoff.trim() ? form.lateCutoff.trim() : null;
    }
    if (
      JSON.stringify(form.attendanceHolidayWeekdays) !==
        JSON.stringify(baseline.attendanceHolidayWeekdays) ||
      form.attendanceHolidayDates !== baseline.attendanceHolidayDates
    ) {
      attendanceDiff.holidays = {
        weekdays: form.attendanceHolidayWeekdays,
        dates: parseCsvList(form.attendanceHolidayDates),
      };
    }
    if (form.leaveStatuses !== baseline.leaveStatuses) {
      attendanceDiff.leaveStatuses = parseCsvList(form.leaveStatuses);
    }
    if (form.excusedEnabled !== baseline.excusedEnabled) {
      attendanceDiff.excusedEnabled = form.excusedEnabled;
    }
    if (form.halfDayEnabled !== baseline.halfDayEnabled) {
      attendanceDiff.halfDayEnabled = form.halfDayEnabled;
    }
    if (Object.keys(attendanceDiff).length > 0) {
      payload.attendancePolicy = attendanceDiff;
    }

    const calendarDiff: Record<string, unknown> = {};
    if (JSON.stringify(form.workingDays) !== JSON.stringify(baseline.workingDays)) {
      calendarDiff.workingDays = form.workingDays;
    }
    if (JSON.stringify(form.calendarHolidays) !== JSON.stringify(baseline.calendarHolidays)) {
      calendarDiff.holidays = form.calendarHolidays.map((h) => ({
        date: h.date.trim(),
        name: h.name.trim(),
      }));
    }
    if (Object.keys(calendarDiff).length > 0) {
      payload.calendarPolicy = calendarDiff;
    }

    return payload;
  }, [baseline, canEditIdentityRegional, form]);

  const hasChanges = Boolean(changedPayload && Object.keys(changedPayload).length > 0);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!form || !changedPayload || !hasChanges || saving) return;

    const nextFieldErrors: Record<string, string> = {};
    if (canEditIdentityRegional && form.name.trim().length < 2) {
      nextFieldErrors.name = 'Institution name must be at least 2 characters.';
    }
    if (canEditIdentityRegional && !/^[A-Z]{3}$/.test(form.currency.trim().toUpperCase())) {
      nextFieldErrors.currency = 'Currency must be a 3-letter ISO 4217 code (e.g. INR).';
    }
    if (form.opensAt && form.closesAt && form.opensAt >= form.closesAt) {
      nextFieldErrors['attendancePolicy.markingWindow.closesAt'] =
        'Closing time must be later than opening time.';
    }
    if (form.workingDays.length === 0) {
      nextFieldErrors['calendarPolicy.workingDays'] = 'Select at least one working day.';
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError('Please fix the highlighted fields before saving.');
      setNotice('');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');
    setFieldErrors({});
    try {
      const slug = sessionStorage.getItem('schoovanta_institution_slug');
      const res = await apiFetch(`${API_URL}/api/v1/school/settings`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          ...(slug ? { 'x-institution-slug': slug } : {}),
        },
        body: JSON.stringify(changedPayload),
        cache: 'no-store',
      });
      const body = (await res.json()) as ApiResponse<InstitutionWorkspace>;
      if (!res.ok || !body.data) {
        const mapped: Record<string, string> = {};
        for (const detail of body.error?.details ?? []) {
          const key = (detail.path ?? []).join('.');
          if (key && detail.message) mapped[key] = detail.message;
        }
        setFieldErrors(mapped);
        setError(body.error?.message ?? 'Unable to save institution settings.');
        return;
      }

      const refreshed = toFormState(body.data);
      setLoaded(body.data);
      setBaseline(refreshed);
      setForm(refreshed);
      setNotice('Settings saved and synced.');
    } catch {
      setError('Network error while saving settings. Your edits are preserved.');
    } finally {
      setSaving(false);
    }
  }

  function toggleWeekday(list: number[], day: number): number[] {
    return list.includes(day)
      ? list.filter((item) => item !== day)
      : [...list, day].sort((a, b) => a - b);
  }

  if (loading) return <WorkspaceLoading label="Loading institution settings" />;

  if (!context) {
    return (
      <main className="dashboard-loading">
        <p>{error || 'Unable to load workspace.'}</p>
        <button className="secondary-button" onClick={() => void loadSettings()}>
          Retry
        </button>
      </main>
    );
  }

  return (
    <main className="dashboard-page">
      <DashboardSidebar
        user={context.user}
        institution={context.institution}
        activePath="/dashboard/settings"
        onSignOut={() => void signOut()}
      />
      <section id="workspace-main" className="dashboard-main">
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{context.institution.name}</span>
            <h1>Institution Settings</h1>
          </div>
          <div className="topbar-meta">
            <span className="role-chip">
              {context.institution.roles.join(' · ').replaceAll('_', ' ')}
            </span>
          </div>
        </header>

        {error ? (
          <div className={styles.bannerError} role="alert">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className={styles.bannerSuccess} role="status">
            {notice}
          </div>
        ) : null}

        {!canUpdateAny ? (
          <div className={styles.badgeMuted}>Read-only access for your assigned role.</div>
        ) : !isSchoolOwner ? (
          <div className={styles.badgeMuted}>
            Limited authority: General and Regional settings require a School Owner. Attendance and
            Calendar policies are editable.
          </div>
        ) : null}

        {form && loaded ? (
          <form className={styles.sectionsGrid} onSubmit={(e) => void handleSave(e)} noValidate>
            <section className={styles.sectionCard} aria-labelledby="general-heading">
              <div className={styles.sectionHeader}>
                <div>
                  <h2 id="general-heading">General information</h2>
                  <p>Core institution identity and lifecycle status.</p>
                </div>
                <span className={styles.badgeMuted}>Status: {loaded.institution.status}</span>
              </div>
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor="inst-name">Institution name</label>
                  <input
                    id="inst-name"
                    type="text"
                    value={form.name}
                    disabled={!canEditIdentityRegional || saving}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                  {fieldErrors.name ? (
                    <span className={styles.fieldError}>{fieldErrors.name}</span>
                  ) : null}
                </div>
                <div className={styles.field}>
                  <label htmlFor="inst-slug">Institution slug</label>
                  <input id="inst-slug" type="text" value={loaded.institution.slug} readOnly />
                  <span className={styles.fieldHint}>Slug is read-only after creation.</span>
                </div>
              </div>
            </section>

            <section className={styles.sectionCard} aria-labelledby="regional-heading">
              <div className={styles.sectionHeader}>
                <div>
                  <h2 id="regional-heading">Regional settings</h2>
                  <p>IANA timezone, BCP 47 locale, and ISO 4217 currency.</p>
                </div>
              </div>
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor="inst-timezone">Timezone</label>
                  <input
                    id="inst-timezone"
                    type="text"
                    list="schoovanta-timezones"
                    value={form.timezone}
                    disabled={!canEditIdentityRegional || saving}
                    onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                  />
                  <datalist id="schoovanta-timezones">
                    <option value="Asia/Kolkata" />
                    <option value="UTC" />
                    <option value="Europe/London" />
                    <option value="America/New_York" />
                    <option value="Asia/Dubai" />
                    <option value="Asia/Singapore" />
                  </datalist>
                  {fieldErrors.timezone ? (
                    <span className={styles.fieldError}>{fieldErrors.timezone}</span>
                  ) : null}
                </div>
                <div className={styles.field}>
                  <label htmlFor="inst-locale">Locale</label>
                  <input
                    id="inst-locale"
                    type="text"
                    value={form.locale}
                    disabled={!canEditIdentityRegional || saving}
                    onChange={(e) => setForm({ ...form, locale: e.target.value })}
                  />
                  {fieldErrors.locale ? (
                    <span className={styles.fieldError}>{fieldErrors.locale}</span>
                  ) : null}
                </div>
                <div className={styles.field}>
                  <label htmlFor="inst-currency">Currency</label>
                  <input
                    id="inst-currency"
                    type="text"
                    maxLength={3}
                    value={form.currency}
                    disabled={!canEditIdentityRegional || saving}
                    onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })}
                  />
                  {fieldErrors.currency ? (
                    <span className={styles.fieldError}>{fieldErrors.currency}</span>
                  ) : null}
                </div>
              </div>
            </section>

            <section className={styles.sectionCard} aria-labelledby="attendance-heading">
              <div className={styles.sectionHeader}>
                <div>
                  <h2 id="attendance-heading">Attendance settings</h2>
                  <p>Marking window, cutoffs, holidays, and supported statuses.</p>
                </div>
              </div>
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor="att-opens">Marking window opens (HH:MM)</label>
                  <input
                    id="att-opens"
                    type="time"
                    value={form.opensAt}
                    disabled={!canUpdateAny || saving}
                    onChange={(e) => setForm({ ...form, opensAt: e.target.value })}
                  />
                  {fieldErrors['attendancePolicy.markingWindow.opensAt'] ? (
                    <span className={styles.fieldError}>
                      {fieldErrors['attendancePolicy.markingWindow.opensAt']}
                    </span>
                  ) : null}
                </div>
                <div className={styles.field}>
                  <label htmlFor="att-closes">Marking window closes (HH:MM)</label>
                  <input
                    id="att-closes"
                    type="time"
                    value={form.closesAt}
                    disabled={!canUpdateAny || saving}
                    onChange={(e) => setForm({ ...form, closesAt: e.target.value })}
                  />
                  {fieldErrors['attendancePolicy.markingWindow.closesAt'] ? (
                    <span className={styles.fieldError}>
                      {fieldErrors['attendancePolicy.markingWindow.closesAt']}
                    </span>
                  ) : null}
                </div>
                <div className={styles.field}>
                  <label htmlFor="att-late">Late cutoff (HH:MM)</label>
                  <input
                    id="att-late"
                    type="time"
                    value={form.lateCutoff}
                    disabled={!canUpdateAny || saving}
                    onChange={(e) => setForm({ ...form, lateCutoff: e.target.value })}
                  />
                  {fieldErrors['attendancePolicy.lateCutoff'] ? (
                    <span className={styles.fieldError}>
                      {fieldErrors['attendancePolicy.lateCutoff']}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className={styles.field}>
                <label>Weekly attendance holidays</label>
                <div className={styles.checkboxRow}>
                  {WEEKDAYS.map((day) => (
                    <label className={styles.checkboxChip} key={`att-day-${day.value}`}>
                      <input
                        type="checkbox"
                        checked={form.attendanceHolidayWeekdays.includes(day.value)}
                        disabled={!canUpdateAny || saving}
                        onChange={() =>
                          setForm({
                            ...form,
                            attendanceHolidayWeekdays: toggleWeekday(
                              form.attendanceHolidayWeekdays,
                              day.value,
                            ),
                          })
                        }
                      />
                      <span>{day.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor="att-holiday-dates">
                    Specific holiday dates (YYYY-MM-DD, comma-separated)
                  </label>
                  <input
                    id="att-holiday-dates"
                    type="text"
                    placeholder="2026-01-26, 2026-08-15"
                    value={form.attendanceHolidayDates}
                    disabled={!canUpdateAny || saving}
                    onChange={(e) => setForm({ ...form, attendanceHolidayDates: e.target.value })}
                  />
                  {fieldErrors['attendancePolicy.holidays.dates'] ? (
                    <span className={styles.fieldError}>
                      {fieldErrors['attendancePolicy.holidays.dates']}
                    </span>
                  ) : null}
                </div>
                <div className={styles.field}>
                  <label htmlFor="att-leave-statuses">Leave statuses (comma-separated)</label>
                  <input
                    id="att-leave-statuses"
                    type="text"
                    placeholder="sick, casual, authorized"
                    value={form.leaveStatuses}
                    disabled={!canUpdateAny || saving}
                    onChange={(e) => setForm({ ...form, leaveStatuses: e.target.value })}
                  />
                </div>
              </div>

              <div className={styles.toggleRow}>
                <label className={styles.checkboxChip}>
                  <input
                    type="checkbox"
                    checked={form.excusedEnabled}
                    disabled={!canUpdateAny || saving}
                    onChange={(e) => setForm({ ...form, excusedEnabled: e.target.checked })}
                  />
                  <span>Excused attendance enabled</span>
                </label>
                <label className={styles.checkboxChip}>
                  <input
                    type="checkbox"
                    checked={form.halfDayEnabled}
                    disabled={!canUpdateAny || saving}
                    onChange={(e) => setForm({ ...form, halfDayEnabled: e.target.checked })}
                  />
                  <span>Half-day attendance enabled</span>
                </label>
              </div>
            </section>

            <section className={styles.sectionCard} aria-labelledby="calendar-heading">
              <div className={styles.sectionHeader}>
                <div>
                  <h2 id="calendar-heading">Calendar settings</h2>
                  <p>School working days and declared calendar holidays.</p>
                </div>
              </div>
              <div className={styles.field}>
                <label>Working days</label>
                <div className={styles.checkboxRow}>
                  {WEEKDAYS.map((day) => (
                    <label className={styles.checkboxChip} key={`cal-day-${day.value}`}>
                      <input
                        type="checkbox"
                        checked={form.workingDays.includes(day.value)}
                        disabled={!canUpdateAny || saving}
                        onChange={() =>
                          setForm({
                            ...form,
                            workingDays: toggleWeekday(form.workingDays, day.value),
                          })
                        }
                      />
                      <span>{day.label}</span>
                    </label>
                  ))}
                </div>
                {fieldErrors['calendarPolicy.workingDays'] ? (
                  <span className={styles.fieldError}>
                    {fieldErrors['calendarPolicy.workingDays']}
                  </span>
                ) : null}
              </div>

              <div className={styles.field}>
                <label>Calendar holidays</label>
                <div className={styles.holidayList}>
                  {form.calendarHolidays.map((holiday, idx) => (
                    <div className={styles.holidayRow} key={`cal-holiday-${idx}`}>
                      <input
                        type="date"
                        aria-label={`Holiday ${idx + 1} date`}
                        value={holiday.date}
                        disabled={!canUpdateAny || saving}
                        onChange={(e) => {
                          const next = [...form.calendarHolidays];
                          next[idx] = { ...next[idx], date: e.target.value };
                          setForm({ ...form, calendarHolidays: next });
                        }}
                      />
                      <input
                        type="text"
                        placeholder="Holiday name"
                        aria-label={`Holiday ${idx + 1} name`}
                        value={holiday.name}
                        disabled={!canUpdateAny || saving}
                        onChange={(e) => {
                          const next = [...form.calendarHolidays];
                          next[idx] = { ...next[idx], name: e.target.value };
                          setForm({ ...form, calendarHolidays: next });
                        }}
                      />
                      {canUpdateAny ? (
                        <button
                          type="button"
                          className={styles.ghostBtn}
                          disabled={saving}
                          onClick={() =>
                            setForm({
                              ...form,
                              calendarHolidays: form.calendarHolidays.filter((_, i) => i !== idx),
                            })
                          }
                        >
                          Remove
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
                {canUpdateAny ? (
                  <div>
                    <button
                      type="button"
                      className={styles.ghostBtn}
                      disabled={saving}
                      onClick={() =>
                        setForm({
                          ...form,
                          calendarHolidays: [...form.calendarHolidays, { date: '', name: '' }],
                        })
                      }
                    >
                      + Add calendar holiday
                    </button>
                  </div>
                ) : null}
              </div>
            </section>

            {canUpdateAny ? (
              <div className={styles.actionsBar}>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={!hasChanges || saving}
                  onClick={() => {
                    if (baseline) setForm(baseline);
                    setFieldErrors({});
                    setError('');
                    setNotice('');
                  }}
                >
                  Reset changes
                </button>
                <button
                  type="submit"
                  className={styles.primaryBtn}
                  disabled={!hasChanges || saving}
                >
                  {saving ? 'Saving settings…' : 'Save settings'}
                </button>
              </div>
            ) : null}
          </form>
        ) : null}
      </section>
    </main>
  );
}
