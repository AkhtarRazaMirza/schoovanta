'use client';

import { apiFetch } from '../../lib/api-client';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardSidebar } from '../../components/dashboard-sidebar';
import { WorkspaceLoading } from '../../components/workspace-loading';
import styles from './staff-page.module.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
type ApiResult<T> = { data?: T; error?: { message?: string } };
type Workspace = {
  user: { fullName: string; email: string };
  institution: { name: string; slug: string; roles: string[]; permissions: string[] };
};
type StaffRecord = {
  id: string;
  userId: string | null;
  fullName: string;
  designation: string | null;
  department: string | null;
  employmentStatus: string;
  phone: string | null;
};
type AvailableUser = { id: string; email: string; fullName: string };
type StaffInvitation = {
  id: string;
  invitedEmail: string;
  intendedRole: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
};
type InstitutionMembership = {
  id: string;
  userId: string;
  email: string;
  fullName: string;
  status: string;
  joinedAt: string | null;
  roles: string[];
};
type AcademicSession = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: string;
};
type ClassOffering = { id: string; offeringId: string; name: string; sectionsEnabled: boolean };
type SectionOffering = { id: string; label: string; classId: string; className: string };
type StaffSection = 'overview' | 'directory' | 'invitations' | 'memberships' | 'assignments';
type Assignment = {
  id: string;
  staffId: string;
  staffName: string;
  userId: string | null;
  designation: string | null;
  classOfferingId: string;
  className: string;
  academicSessionId: string;
  sectionOfferingId: string | null;
  sectionLabel: string | null;
  startsOn: string;
  endsOn: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  archivedAt: string | null;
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

export default function StaffPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [slug, setSlug] = useState('');
  const [staffRows, setStaffRows] = useState<StaffRecord[]>([]);
  const [staffSearch, setStaffSearch] = useState('');
  const [availableUsers, setAvailableUsers] = useState<AvailableUser[]>([]);
  const [invitations, setInvitations] = useState<StaffInvitation[]>([]);
  const [memberships, setMemberships] = useState<InstitutionMembership[]>([]);
  const [inviteForm, setInviteForm] = useState({
    invitedEmail: '',
    intendedRole: 'teacher',
  });
  const [membershipReason, setMembershipReason] = useState('');
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [assignmentListView, setAssignmentListView] = useState<'current' | 'history'>('current');
  const [cancellingAssignmentId, setCancellingAssignmentId] = useState('');
  const [cancellationReason, setCancellationReason] = useState('');
  const [academicSessions, setAcademicSessions] = useState<AcademicSession[]>([]);
  const [classes, setClasses] = useState<ClassOffering[]>([]);
  const [sections, setSections] = useState<SectionOffering[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [staffForm, setStaffForm] = useState({
    userId: '',
    fullName: '',
    designation: '',
    department: '',
    phone: '',
  });
  const [assignmentForm, setAssignmentForm] = useState({
    staffId: '',
    classOfferingId: '',
    sectionOfferingId: '',
    startsOn: today(),
    endsOn: '',
  });
  const [archiveDates, setArchiveDates] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isCreateFormOpen, setIsCreateFormOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<StaffSection>('overview');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const permissions = workspace?.institution.permissions ?? [];
  const canCreateStaff = permissions.includes('staff.create');
  const canUpdateStaff = permissions.includes('staff.update');
  const canArchiveStaff = permissions.includes('staff.archive');
  const canInviteStaff = permissions.includes('membership.invite');
  const canReadMemberships = permissions.includes('membership.read');
  const canManageMembershipStatus = permissions.includes('membership.status.manage');
  const canRevokeMembership = permissions.includes('membership.revoke');
  const canManageAssignments = permissions.includes('teacher_assignment.manage');
  const canReadAssignments = permissions.includes('teacher_assignment.read');
  const selectedClass = useMemo(
    () => classes.find((item) => item.offeringId === assignmentForm.classOfferingId),
    [classes, assignmentForm.classOfferingId],
  );
  const filteredSections = useMemo(
    () => sections.filter((section) => section.classId === selectedClass?.id),
    [sections, selectedClass],
  );
  const filteredStaff = useMemo(() => {
    const query = staffSearch.trim().toLocaleLowerCase();
    if (!query) return staffRows;
    return staffRows.filter((record) =>
      [record.fullName, record.designation, record.department, record.phone].some((value) =>
        value?.toLocaleLowerCase().includes(query),
      ),
    );
  }, [staffRows, staffSearch]);

  const conflictingAssignment = useMemo(() => {
    if (!assignmentForm.staffId || !assignmentForm.classOfferingId || !assignmentForm.startsOn) {
      return undefined;
    }
    const nextSectionId = selectedClass?.sectionsEnabled ? assignmentForm.sectionOfferingId : null;
    if (selectedClass?.sectionsEnabled && !nextSectionId) return undefined;
    const nextEnd = assignmentForm.endsOn || '9999-12-31';
    return assignments.find((assignment) => {
      if (
        assignment.cancelledAt ||
        assignment.staffId !== assignmentForm.staffId ||
        assignment.classOfferingId !== assignmentForm.classOfferingId ||
        assignment.sectionOfferingId !== nextSectionId
      ) {
        return false;
      }
      const existingEnd = assignment.endsOn || '9999-12-31';
      return assignmentForm.startsOn <= existingEnd && assignment.startsOn <= nextEnd;
    });
  }, [
    assignments,
    assignmentForm.classOfferingId,
    assignmentForm.endsOn,
    assignmentForm.sectionOfferingId,
    assignmentForm.staffId,
    assignmentForm.startsOn,
    selectedClass,
  ]);

  function assignmentStatus(
    assignment: Assignment,
  ): 'Upcoming' | 'Active' | 'Ended' | 'Cancelled' | 'Archived' {
    if (assignment.archivedAt) return 'Archived';
    if (assignment.cancelledAt) return 'Cancelled';
    const currentDate = today();
    if (assignment.startsOn > currentDate) return 'Upcoming';
    if (!assignment.endsOn || assignment.endsOn > currentDate) return 'Active';
    return 'Ended';
  }

  const visibleAssignments = useMemo(
    () =>
      assignments.filter((assignment) => {
        const status = assignmentStatus(assignment);
        return assignmentListView === 'current'
          ? status === 'Active' || status === 'Upcoming'
          : status === 'Ended' || status === 'Cancelled' || status === 'Archived';
      }),
    [assignments, assignmentListView],
  );

  async function reloadStaff(workspaceSlug: string) {
    const rows = await api<StaffRecord[]>('people/staff', workspaceSlug);
    setStaffRows(rows);
  }
  async function reloadAssignments(workspaceSlug: string) {
    const rows = await api<Assignment[]>('people/teacher-assignments', workspaceSlug);
    setAssignments(rows);
  }
  async function reloadInvitations(workspaceSlug: string) {
    const rows = await api<StaffInvitation[]>('people/invitations', workspaceSlug);
    setInvitations(rows);
  }
  async function reloadMemberships(workspaceSlug: string) {
    const rows = await api<InstitutionMembership[]>('institutions/memberships', workspaceSlug);
    setMemberships(rows);
  }
  async function loadSessionClasses(workspaceSlug: string, nextSessionId: string) {
    const [classRows, sectionRows] = await Promise.all([
      api<ClassOffering[]>(`school/classes?academicSessionId=${nextSessionId}`, workspaceSlug),
      api<SectionOffering[]>(`school/sections?academicSessionId=${nextSessionId}`, workspaceSlug),
    ]);
    setClasses(classRows.filter((item) => item.offeringId));
    setSections(sectionRows);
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
        const context = await api<Workspace>('auth/me', workspaceSlug);
        if (!active) return;
        setWorkspace(context);
        const jobs: Promise<unknown>[] = [];
        if (context.institution.permissions.includes('staff.read'))
          jobs.push(reloadStaff(workspaceSlug));
        if (
          context.institution.permissions.includes('membership.read') ||
          context.institution.permissions.includes('membership.invite')
        ) {
          jobs.push(reloadInvitations(workspaceSlug));
        }
        if (context.institution.permissions.includes('membership.read')) {
          jobs.push(reloadMemberships(workspaceSlug));
        }
        if (context.institution.permissions.includes('staff.create'))
          jobs.push(
            api<AvailableUser[]>('people/available-staff-users', workspaceSlug).then((rows) => {
              if (active) setAvailableUsers(rows);
            }),
          );
        if (context.institution.permissions.includes('teacher_assignment.read'))
          jobs.push(reloadAssignments(workspaceSlug));
        if (context.institution.permissions.includes('teacher_assignment.manage')) {
          jobs.push(
            api<AcademicSession[]>('school/academic-sessions', workspaceSlug).then(async (rows) => {
              if (!active) return;
              setAcademicSessions(rows);
              const current = rows.find((row) => row.status === 'active') ?? rows[0];
              if (current) {
                setSessionId(current.id);
                await loadSessionClasses(workspaceSlug, current.id);
              }
            }),
          );
        }
        await Promise.all(jobs);
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Unable to load staff workspace.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [router]);

  async function createStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<StaffRecord>('people/staff', slug, {
        method: 'POST',
        body: JSON.stringify({
          ...staffForm,
          userId: staffForm.userId || undefined,
          designation: staffForm.designation || undefined,
          department: staffForm.department || undefined,
          phone: staffForm.phone || undefined,
        }),
      });
      setStaffForm({ userId: '', fullName: '', designation: '', department: '', phone: '' });
      setIsCreateFormOpen(false);
      await Promise.all([
        reloadStaff(slug),
        api<AvailableUser[]>('people/available-staff-users', slug).then(setAvailableUsers),
      ]);
      setSuccess('Staff record created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create staff record.');
    } finally {
      setSaving(false);
    }
  }

  async function updateStaffUser(record: StaffRecord, userId: string) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<StaffRecord>(`people/staff/${record.id}`, slug, {
        method: 'PATCH',
        body: JSON.stringify({ userId: userId || null }),
      });
      await reloadStaff(slug);
      const users = await api<AvailableUser[]>('people/available-staff-users', slug);
      setAvailableUsers(users);
      setSuccess('Staff account link updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update staff account link.');
    } finally {
      setSaving(false);
    }
  }

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api('people/invitations', slug, {
        method: 'POST',
        body: JSON.stringify(inviteForm),
      });
      setInviteForm({ invitedEmail: '', intendedRole: 'teacher' });
      await reloadInvitations(slug);
      setSuccess('Invitation created and queued for delivery.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create invitation.');
    } finally {
      setSaving(false);
    }
  }

  async function mutateInvitation(invitation: StaffInvitation, action: 'revoke' | 'reissue') {
    if (
      action === 'revoke' &&
      typeof window !== 'undefined' &&
      !window.confirm(
        `Revoke the invitation for ${invitation.invitedEmail}? Its current link will stop working.`,
      )
    ) {
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`people/invitations/${invitation.id}/${action}`, slug, { method: 'POST' });
      await reloadInvitations(slug);
      setSuccess(
        action === 'revoke' ? 'Invitation revoked.' : 'A new invitation was queued for delivery.',
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update invitation.');
    } finally {
      setSaving(false);
    }
  }

  function prepareMembershipReinvitation(membership: InstitutionMembership) {
    setInviteForm((current) => ({ ...current, invitedEmail: membership.email }));
    setActiveSection('invitations');
    setError('');
    setSuccess(
      'Choose the appropriate school role and send a new invitation. Access will return after the invitation is accepted.',
    );
  }

  async function changeMembershipStatus(
    membership: InstitutionMembership,
    action: 'suspend' | 'reactivate' | 'revoke',
  ) {
    if (
      action === 'revoke' &&
      typeof window !== 'undefined' &&
      !window.confirm(
        membership.roles.includes('school_owner')
          ? `Permanently revoke ${membership.fullName}'s School Owner access? This may vacate the owner seat and restrict the institution.`
          : `Permanently revoke ${membership.fullName}'s school access? This cannot be reactivated.`,
      )
    ) {
      return;
    }
    if (membershipReason.trim().length < 3) {
      setError('Enter a reason of at least 3 characters before changing membership access.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`institutions/memberships/${membership.id}/status`, slug, {
        method: 'POST',
        body: JSON.stringify({ action, reason: membershipReason.trim() }),
      });
      setMembershipReason('');
      await reloadMemberships(slug);
      setSuccess(
        `Membership ${action === 'suspend' ? 'suspended' : action === 'reactivate' ? 'reactivated' : 'revoked'}.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update membership.');
    } finally {
      setSaving(false);
    }
  }

  async function archiveStaff(record: StaffRecord) {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `Archive ${record.fullName}? Active teaching assignments will end and linked school access will be suspended.`,
      )
    ) {
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<StaffRecord>(`people/staff/${record.id}/archive`, slug, {
        method: 'POST',
        body: JSON.stringify({ effectiveDate: archiveDates[record.id] || today() }),
      });
      await Promise.all([
        reloadStaff(slug),
        reloadAssignments(slug),
        ...(canReadMemberships ? [reloadMemberships(slug)] : []),
      ]);
      setSuccess(
        `${record.fullName} archived, teaching assignments ended, and linked school access suspended where applicable.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to archive staff member.');
    } finally {
      setSaving(false);
    }
  }

  async function createAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conflictingAssignment) {
      setError(
        `${conflictingAssignment.staffName} is already assigned to ${conflictingAssignment.className}${conflictingAssignment.sectionLabel ? ` · Section ${conflictingAssignment.sectionLabel}` : ''} from ${conflictingAssignment.startsOn} to ${conflictingAssignment.endsOn ?? 'an open-ended date'}. Choose a different date range or teaching scope.`,
      );
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api<Assignment>('people/teacher-assignments', slug, {
        method: 'POST',
        body: JSON.stringify({
          staffId: assignmentForm.staffId,
          classOfferingId: assignmentForm.classOfferingId,
          sectionOfferingId: selectedClass?.sectionsEnabled
            ? assignmentForm.sectionOfferingId
            : null,
          startsOn: assignmentForm.startsOn,
          endsOn: assignmentForm.endsOn || undefined,
        }),
      });
      setAssignmentForm((current) => ({ ...current, sectionOfferingId: '', endsOn: '' }));
      await reloadAssignments(slug);
      setSuccess('Teacher assignment created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create teacher assignment.');
    } finally {
      setSaving(false);
    }
  }

  async function endAssignment(assignment: Assignment) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`people/teacher-assignments/${assignment.id}/end`, slug, {
        method: 'POST',
        body: JSON.stringify({ endsOn: today() }),
      });
      await reloadAssignments(slug);
      setSuccess('Teaching assignment ended.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to end teacher assignment.');
    } finally {
      setSaving(false);
    }
  }

  async function cancelAssignment(assignment: Assignment) {
    const reason = cancellationReason.trim();
    if (reason.length < 3) {
      setError('Enter a cancellation reason of at least 3 characters.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`people/teacher-assignments/${assignment.id}/cancel`, slug, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setCancellingAssignmentId('');
      setCancellationReason('');
      setAssignmentListView('history');
      await reloadAssignments(slug);
      setSuccess('Upcoming teaching assignment cancelled. Its history has been preserved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to cancel teacher assignment.');
    } finally {
      setSaving(false);
    }
  }

  async function archiveAssignment(assignment: Assignment) {
    if (
      !window.confirm(
        'Archive this teaching assignment? It will remain available in assignment history and audit records.',
      )
    )
      return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await api(`people/teacher-assignments/${assignment.id}/archive`, slug, { method: 'POST' });
      await reloadAssignments(slug);
      setSuccess('Teaching assignment archived. It remains available in history.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to archive teacher assignment.');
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

  if (loading && !workspace) return <WorkspaceLoading label="Opening staff workspace" />;
  if (!workspace)
    return (
      <main className="dashboard-loading">{error || 'No school workspace is available.'}</main>
    );
  return (
    <main className={`dashboard-page ${styles.staffPage}`}>
      <DashboardSidebar
        user={workspace.user}
        institution={workspace.institution}
        activePath="/dashboard/staff"
        onSignOut={signOut}
      />

      <section id="workspace-main" className="dashboard-main staff-main">
        <header className="dashboard-topbar">
          <div>
            <span className="topbar-label">{workspace.institution.name}</span>
            <h1>Staff & teachers</h1>
          </div>
          <div className="topbar-meta">
            {academicSessions.find((session) => session.id === sessionId) ? (
              <span className="session-chip">
                {academicSessions.find((session) => session.id === sessionId)?.name}
              </span>
            ) : null}
            <span className="role-chip">
              {workspace.institution.roles.join(' · ').replaceAll('_', ' ')}
            </span>
          </div>
        </header>
        <div className={styles.pageHeading}>
          <div>
            <p className="eyebrow">PEOPLE MANAGEMENT</p>
            <h2>
              {activeSection === 'overview'
                ? 'Staff overview'
                : activeSection === 'directory'
                  ? 'Staff directory'
                  : activeSection === 'invitations'
                    ? 'Staff invitations'
                    : activeSection === 'memberships'
                      ? 'School memberships'
                      : 'Teaching assignments'}
            </h2>
            <p>
              {activeSection === 'overview'
                ? 'A clear view of your school team, access and teaching responsibilities.'
                : activeSection === 'directory'
                  ? 'Manage staff records, account links and employment status.'
                  : activeSection === 'invitations'
                    ? 'Invite staff members and track their invitation status.'
                    : activeSection === 'memberships'
                      ? 'Review school accounts and manage access according to your permissions.'
                      : 'Manage teacher assignments across academic sessions, classes and sections.'}
            </p>
          </div>
          <div className={styles.headingActions}>
            <span className="fee-card-count">{staffRows.length} staff records</span>
            {activeSection === 'directory' && canCreateStaff ? (
              <button
                className={styles.createToggle}
                type="button"
                aria-expanded={isCreateFormOpen}
                aria-controls="staff-create-form-panel"
                onClick={() => setIsCreateFormOpen((open) => !open)}
              >
                <span aria-hidden="true">{isCreateFormOpen ? '−' : '+'}</span>
                {isCreateFormOpen ? 'Close form' : 'Create staff member'}
              </button>
            ) : null}
          </div>
        </div>
        <nav className={styles.sectionNav} aria-label="Staff management sections">
          <button
            type="button"
            aria-current={activeSection === 'overview' ? 'page' : undefined}
            className={activeSection === 'overview' ? styles.activeNav : ''}
            onClick={() => {
              setActiveSection('overview');
              setIsCreateFormOpen(false);
            }}
          >
            Overview
          </button>
          <button
            type="button"
            aria-current={activeSection === 'directory' ? 'page' : undefined}
            className={activeSection === 'directory' ? styles.activeNav : ''}
            onClick={() => setActiveSection('directory')}
          >
            Staff directory
          </button>
          {canInviteStaff || canReadMemberships ? (
            <button
              type="button"
              aria-current={activeSection === 'invitations' ? 'page' : undefined}
              className={activeSection === 'invitations' ? styles.activeNav : ''}
              onClick={() => setActiveSection('invitations')}
            >
              Invitations{' '}
              <span>{invitations.filter((item) => item.status === 'pending').length || ''}</span>
            </button>
          ) : null}
          {canReadMemberships ? (
            <button
              type="button"
              aria-current={activeSection === 'memberships' ? 'page' : undefined}
              className={activeSection === 'memberships' ? styles.activeNav : ''}
              onClick={() => setActiveSection('memberships')}
            >
              Memberships
            </button>
          ) : null}
          {canManageAssignments || canReadAssignments ? (
            <button
              type="button"
              aria-current={activeSection === 'assignments' ? 'page' : undefined}
              className={activeSection === 'assignments' ? styles.activeNav : ''}
              onClick={() => setActiveSection('assignments')}
            >
              Teaching assignments
            </button>
          ) : null}
        </nav>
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

        {activeSection === 'overview' ? (
          <section className={styles.overviewGrid} aria-label="Staff overview metrics">
            <article className={styles.overviewCard}>
              <span>Total staff</span>
              <strong>{staffRows.length}</strong>
              <small>All staff records in this school</small>
            </article>
            <article className={styles.overviewCard}>
              <span>Active staff</span>
              <strong>{staffRows.filter((row) => row.employmentStatus === 'active').length}</strong>
              <small>Currently active staff records</small>
            </article>
            <article className={styles.overviewCard}>
              <span>Linked accounts</span>
              <strong>{staffRows.filter((row) => row.userId).length}</strong>
              <small>Staff connected to school logins</small>
            </article>
            <article className={styles.overviewCard}>
              <span>Pending invitations</span>
              <strong>{invitations.filter((row) => row.status === 'pending').length}</strong>
              <small>Awaiting staff acceptance</small>
            </article>
            <article className={styles.overviewCard}>
              <span>School memberships</span>
              <strong>{memberships.length}</strong>
              <small>Accounts with school access records</small>
            </article>
            <article className={styles.overviewCard}>
              <span>Active teaching assignments</span>
              <strong>{assignments.filter((row) => !row.endsOn).length}</strong>
              <small>Assignments without an end date</small>
            </article>
            <article className={styles.overviewActions}>
              <div>
                <p className="eyebrow">QUICK ACTIONS</p>
                <h3>Manage your team</h3>
                <p>Jump straight to the task you need to complete.</p>
              </div>
              <div className={styles.quickActions}>
                {canCreateStaff ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSection('directory');
                      setIsCreateFormOpen(true);
                    }}
                  >
                    + Add staff member
                  </button>
                ) : null}
                {canInviteStaff ? (
                  <button type="button" onClick={() => setActiveSection('invitations')}>
                    Invite staff
                  </button>
                ) : null}
                {canReadMemberships ? (
                  <button type="button" onClick={() => setActiveSection('memberships')}>
                    Review memberships
                  </button>
                ) : null}
                {canManageAssignments || canReadAssignments ? (
                  <button type="button" onClick={() => setActiveSection('assignments')}>
                    Manage teaching assignments
                  </button>
                ) : null}
              </div>
            </article>
          </section>
        ) : null}
        {activeSection === 'directory' ? (
          <>
            {canCreateStaff && isCreateFormOpen ? (
              <section
                id="staff-create-form-panel"
                className={`student-form-card staff-create-panel ${styles.createPanel}`}
              >
                <div className="form-card-heading">
                  <div>
                    <p className="eyebrow">NEW STAFF MEMBER</p>
                    <h3>Create staff record</h3>
                  </div>
                </div>
                <form className="staff-create-form" onSubmit={createStaff}>
                  <label>
                    Full name
                    <input
                      value={staffForm.fullName}
                      onChange={(event) =>
                        setStaffForm({ ...staffForm, fullName: event.target.value })
                      }
                      required
                      minLength={2}
                      maxLength={180}
                      placeholder="Teacher full name"
                    />
                  </label>
                  <label>
                    Designation
                    <input
                      value={staffForm.designation}
                      onChange={(event) =>
                        setStaffForm({ ...staffForm, designation: event.target.value })
                      }
                      maxLength={100}
                      placeholder="Class teacher"
                    />
                  </label>
                  <label>
                    Department
                    <input
                      value={staffForm.department}
                      onChange={(event) =>
                        setStaffForm({ ...staffForm, department: event.target.value })
                      }
                      maxLength={100}
                      placeholder="Primary section"
                    />
                  </label>
                  <label>
                    Phone
                    <input
                      value={staffForm.phone}
                      onChange={(event) =>
                        setStaffForm({ ...staffForm, phone: event.target.value })
                      }
                      maxLength={32}
                      placeholder="Optional contact number"
                    />
                  </label>
                  <label className="staff-account-field">
                    Link school account{' '}
                    <span className="optional-label">
                      Required before assigning teaching classes
                    </span>
                    <select
                      value={staffForm.userId}
                      onChange={(event) => {
                        const user = availableUsers.find((row) => row.id === event.target.value);
                        setStaffForm({
                          ...staffForm,
                          userId: event.target.value,
                          fullName: staffForm.fullName || user?.fullName || '',
                        });
                      }}
                    >
                      <option value="">Create without login account</option>
                      {availableUsers.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.fullName} · {user.email}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className={styles.formActions}>
                    <button
                      className={styles.cancelButton}
                      type="button"
                      onClick={() => setIsCreateFormOpen(false)}
                      disabled={saving}
                    >
                      Cancel
                    </button>
                    <button className="primary-action" type="submit" disabled={saving}>
                      {saving ? 'Creating…' : 'Create staff record'}
                    </button>
                  </div>
                </form>
              </section>
            ) : null}

            <section className="student-form-card staff-directory-panel">
              <div className="form-card-heading">
                <div>
                  <p className="eyebrow">STAFF</p>
                  <h3>School directory</h3>
                </div>
                <span className="fee-card-count">{filteredStaff.length} shown</span>
              </div>
              <div className="staff-directory-toolbar">
                <label htmlFor="staff-directory-search">Search staff</label>
                <input
                  id="staff-directory-search"
                  type="search"
                  value={staffSearch}
                  onChange={(event) => setStaffSearch(event.target.value)}
                  placeholder="Name, role, department or phone"
                />
              </div>
              {filteredStaff.map((record) => (
                <article className="staff-directory-row" key={record.id}>
                  <div className="staff-directory-person">
                    <span className="staff-avatar">
                      {record.fullName.slice(0, 1).toUpperCase()}
                    </span>
                    <span>
                      <strong>{record.fullName}</strong>
                      <small>
                        {record.designation ?? 'Staff'}
                        {record.department ? ` · ${record.department}` : ''}
                      </small>
                      <small>
                        {record.userId ? 'School account linked' : 'No login account linked'}
                      </small>
                    </span>
                  </div>
                  <div className="staff-directory-actions">
                    <span
                      className={`student-status ${record.employmentStatus === 'active' ? 'status-active' : 'status-inactive'}`}
                    >
                      {record.employmentStatus}
                    </span>
                    {canUpdateStaff && !record.userId ? (
                      <select
                        aria-label={`Link account for ${record.fullName}`}
                        defaultValue=""
                        disabled={saving}
                        onChange={(event) => void updateStaffUser(record, event.target.value)}
                      >
                        <option value="">Link account…</option>
                        {availableUsers.map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.email}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {canArchiveStaff && record.employmentStatus === 'active' ? (
                      <>
                        <input
                          aria-label={`Archive effective date for ${record.fullName}`}
                          type="date"
                          value={archiveDates[record.id] || today()}
                          onChange={(event) =>
                            setArchiveDates((current) => ({
                              ...current,
                              [record.id]: event.target.value,
                            }))
                          }
                        />
                        <button
                          className="secondary-button"
                          onClick={() => void archiveStaff(record)}
                          disabled={saving}
                        >
                          Archive
                        </button>
                      </>
                    ) : null}
                  </div>
                </article>
              ))}
              {!staffRows.length ? <p className="fee-muted">No staff records yet.</p> : null}
              {staffRows.length > 0 && !filteredStaff.length ? (
                <p className="fee-muted">
                  No staff members match “{staffSearch}”. Try another search.
                </p>
              ) : null}
            </section>
          </>
        ) : null}

        {activeSection === 'invitations' && (canInviteStaff || canReadMemberships) ? (
          <section className="student-form-card staff-directory-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">ACCESS MANAGEMENT</p>
                <h3>Staff invitations</h3>
                <p>Invite school staff and review the state of existing invitations.</p>
              </div>
              <span className="fee-card-count">{invitations.length} invitations</span>
            </div>
            {canInviteStaff ? (
              <form className="staff-create-form" onSubmit={createInvitation}>
                <label>
                  Staff email
                  <input
                    type="email"
                    value={inviteForm.invitedEmail}
                    onChange={(event) =>
                      setInviteForm({ ...inviteForm, invitedEmail: event.target.value })
                    }
                    required
                    maxLength={254}
                    placeholder="staff@school.edu"
                  />
                </label>
                <label>
                  School role
                  <select
                    value={inviteForm.intendedRole}
                    onChange={(event) =>
                      setInviteForm({ ...inviteForm, intendedRole: event.target.value })
                    }
                  >
                    {workspace.institution.roles.includes('school_owner') ? (
                      <option value="principal">Principal</option>
                    ) : null}
                    <option value="school_administrator">School administrator</option>
                    <option value="accountant">Accountant</option>
                    <option value="teacher">Teacher</option>
                  </select>
                </label>
                <button className="primary-action" type="submit" disabled={saving}>
                  {saving ? 'Sending…' : 'Create invitation'}
                </button>
              </form>
            ) : null}
            <div className="teacher-assignment-list">
              {invitations.map((invitation) => {
                const canManageInvitation =
                  workspace.institution.roles.includes('school_owner') ||
                  (workspace.institution.roles.includes('principal') &&
                    invitation.intendedRole !== 'principal');
                return (
                  <article className="teacher-assignment-row" key={invitation.id}>
                    <div>
                      <strong>{invitation.invitedEmail}</strong>
                      <small>{invitation.intendedRole.replaceAll('_', ' ')}</small>
                      <small>Expires {new Date(invitation.expiresAt).toLocaleString()}</small>
                    </div>
                    <div className="staff-directory-actions">
                      <span
                        className={`student-status ${
                          invitation.status === 'pending' || invitation.status === 'accepted'
                            ? 'status-active'
                            : 'status-inactive'
                        }`}
                      >
                        {invitation.status}
                      </span>
                      {canInviteStaff && canManageInvitation && invitation.status === 'pending' ? (
                        <button
                          className="secondary-button"
                          type="button"
                          onClick={() => void mutateInvitation(invitation, 'revoke')}
                          disabled={saving}
                        >
                          Revoke
                        </button>
                      ) : null}
                      {canInviteStaff &&
                      canManageInvitation &&
                      (invitation.status === 'expired' || invitation.status === 'revoked') ? (
                        <button
                          className="secondary-button"
                          type="button"
                          onClick={() => void mutateInvitation(invitation, 'reissue')}
                          disabled={saving}
                        >
                          Reissue
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
              {!invitations.length ? <p className="fee-muted">No invitations yet.</p> : null}
            </div>
          </section>
        ) : null}

        {activeSection === 'memberships' && canReadMemberships ? (
          <section className="student-form-card staff-directory-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">SCHOOL ACCESS</p>
                <h3>Memberships</h3>
                <p>Review school accounts and manage access according to your permissions.</p>
              </div>
              <span className="fee-card-count">{memberships.length} memberships</span>
            </div>
            {canManageMembershipStatus || canRevokeMembership ? (
              <label className="staff-account-field">
                Reason for access change
                <input
                  value={membershipReason}
                  onChange={(event) => setMembershipReason(event.target.value)}
                  minLength={3}
                  maxLength={500}
                  placeholder="Enter a clear reason (required)"
                />
              </label>
            ) : null}
            <div className="teacher-assignment-list">
              {memberships.map((membership) => (
                <article className="teacher-assignment-row" key={membership.id}>
                  <div>
                    <strong>{membership.fullName}</strong>
                    <small>{membership.email}</small>
                    <small>
                      {membership.roles.map((role) => role.replaceAll('_', ' ')).join(' · ') ||
                        'No active role'}
                    </small>
                  </div>
                  <div className="staff-directory-actions">
                    <span
                      className={`student-status ${
                        membership.status === 'active' ? 'status-active' : 'status-inactive'
                      }`}
                    >
                      {membership.status}
                    </span>
                    {canManageMembershipStatus && membership.status === 'active' ? (
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => void changeMembershipStatus(membership, 'suspend')}
                        disabled={saving || membershipReason.trim().length < 3}
                      >
                        Suspend
                      </button>
                    ) : null}
                    {canManageMembershipStatus && membership.status === 'suspended' ? (
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => void changeMembershipStatus(membership, 'reactivate')}
                        disabled={saving || membershipReason.trim().length < 3}
                      >
                        Reactivate
                      </button>
                    ) : null}
                    {canInviteStaff && membership.status === 'revoked' ? (
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => prepareMembershipReinvitation(membership)}
                      >
                        Invite again
                      </button>
                    ) : null}
                    {canRevokeMembership && membership.status !== 'revoked' ? (
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => void changeMembershipStatus(membership, 'revoke')}
                        disabled={saving || membershipReason.trim().length < 3}
                      >
                        Revoke access
                      </button>
                    ) : null}
                  </div>
                </article>
              ))}
              {!memberships.length ? <p className="fee-muted">No memberships found.</p> : null}
            </div>
          </section>
        ) : null}

        {activeSection === 'assignments' && (canManageAssignments || canReadAssignments) ? (
          <section className="student-form-card teacher-assignment-panel">
            <div className="form-card-heading">
              <div>
                <p className="eyebrow">TEACHING SCOPE</p>
                <h3>Teacher assignments</h3>
              </div>
            </div>
            {canManageAssignments ? (
              <form className="teacher-assignment-form" onSubmit={createAssignment}>
                <label>
                  Teacher
                  <select
                    value={assignmentForm.staffId}
                    onChange={(event) =>
                      setAssignmentForm({ ...assignmentForm, staffId: event.target.value })
                    }
                    required
                  >
                    <option value="">Select linked teacher</option>
                    {staffRows
                      .filter((record) => record.userId && record.employmentStatus === 'active')
                      .map((record) => (
                        <option key={record.id} value={record.id}>
                          {record.fullName}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Academic session
                  <select
                    value={sessionId}
                    onChange={(event) => {
                      setSessionId(event.target.value);
                      void loadSessionClasses(slug, event.target.value).catch((cause: unknown) =>
                        setError(
                          cause instanceof Error
                            ? cause.message
                            : 'Unable to load class offerings.',
                        ),
                      );
                    }}
                    required
                  >
                    <option value="">Select session</option>
                    {academicSessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Class
                  <select
                    value={assignmentForm.classOfferingId}
                    onChange={(event) =>
                      setAssignmentForm({
                        ...assignmentForm,
                        classOfferingId: event.target.value,
                        sectionOfferingId: '',
                      })
                    }
                    required
                  >
                    <option value="">Select class</option>
                    {classes.map((item) => (
                      <option key={item.offeringId} value={item.offeringId}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedClass?.sectionsEnabled ? (
                  <label>
                    Section
                    <select
                      value={assignmentForm.sectionOfferingId}
                      onChange={(event) =>
                        setAssignmentForm({
                          ...assignmentForm,
                          sectionOfferingId: event.target.value,
                        })
                      }
                      required
                    >
                      <option value="">Select section</option>
                      {filteredSections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {section.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label>
                  Starts on
                  <input
                    type="date"
                    value={assignmentForm.startsOn}
                    onChange={(event) =>
                      setAssignmentForm({ ...assignmentForm, startsOn: event.target.value })
                    }
                    required
                  />
                </label>
                <label>
                  Ends on <span className="optional-label">Optional</span>
                  <input
                    type="date"
                    value={assignmentForm.endsOn}
                    onChange={(event) =>
                      setAssignmentForm({ ...assignmentForm, endsOn: event.target.value })
                    }
                  />
                </label>
                {conflictingAssignment ? (
                  <p className="workspace-error" role="alert" style={{ gridColumn: '1 / -1' }}>
                    <strong>Assignment already exists.</strong> {conflictingAssignment.staffName} is
                    assigned to {conflictingAssignment.className}
                    {conflictingAssignment.sectionLabel
                      ? ` · Section ${conflictingAssignment.sectionLabel}`
                      : ''}{' '}
                    from {conflictingAssignment.startsOn} to{' '}
                    {conflictingAssignment.endsOn ?? 'an open-ended date'}. Change the teacher,
                    class, section or dates to avoid an overlap.
                  </p>
                ) : null}
                <button
                  className="primary-action"
                  type="submit"
                  disabled={
                    saving ||
                    !assignmentForm.staffId ||
                    !assignmentForm.classOfferingId ||
                    Boolean(conflictingAssignment)
                  }
                >
                  Create assignment
                </button>
              </form>
            ) : null}
            <div
              className={styles.assignmentHistoryTabs}
              role="group"
              aria-label="Assignment list filter"
            >
              <button
                type="button"
                aria-pressed={assignmentListView === 'current'}
                className={assignmentListView === 'current' ? styles.assignmentHistoryActive : ''}
                onClick={() => setAssignmentListView('current')}
              >
                Current assignments
                <span>
                  {
                    assignments.filter((item) =>
                      ['Active', 'Upcoming'].includes(assignmentStatus(item)),
                    ).length
                  }
                </span>
              </button>
              <button
                type="button"
                aria-pressed={assignmentListView === 'history'}
                className={assignmentListView === 'history' ? styles.assignmentHistoryActive : ''}
                onClick={() => setAssignmentListView('history')}
              >
                History
                <span>
                  {
                    assignments.filter((item) =>
                      ['Ended', 'Cancelled', 'Archived'].includes(assignmentStatus(item)),
                    ).length
                  }
                </span>
              </button>
            </div>
            <div className="teacher-assignment-list">
              {visibleAssignments.map((assignment) => {
                const status = assignmentStatus(assignment);
                return (
                  <article className="teacher-assignment-row" key={assignment.id}>
                    <div>
                      <strong>{assignment.staffName}</strong>
                      <small>
                        {assignment.className}
                        {assignment.sectionLabel
                          ? ` · ${assignment.sectionLabel}`
                          : ' · Whole class'}{' '}
                        ·{' '}
                        {academicSessions.find(
                          (session) => session.id === assignment.academicSessionId,
                        )?.name ?? 'Academic session'}
                      </small>
                      <small>
                        {assignment.startsOn} – {assignment.endsOn ?? 'No end date'}
                      </small>
                      {status === 'Archived' ? (
                        <small>Archived from the assignment list; retained in history.</small>
                      ) : null}
                      {status === 'Cancelled' && assignment.cancellationReason ? (
                        <small>Cancellation reason: {assignment.cancellationReason}</small>
                      ) : null}
                    </div>
                    {status === 'Active' ? (
                      <button
                        className="secondary-button"
                        onClick={() => void endAssignment(assignment)}
                        disabled={saving}
                      >
                        End today
                      </button>
                    ) : status === 'Upcoming' ? (
                      cancellingAssignmentId === assignment.id ? (
                        <div className={styles.assignmentCancelForm}>
                          <label>
                            Cancellation reason
                            <input
                              value={cancellationReason}
                              maxLength={500}
                              onChange={(event) => setCancellationReason(event.target.value)}
                              placeholder="Why is this assignment being cancelled?"
                            />
                          </label>
                          <div>
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() => {
                                setCancellingAssignmentId('');
                                setCancellationReason('');
                              }}
                              disabled={saving}
                            >
                              Keep assignment
                            </button>
                            <button
                              type="button"
                              className={styles.assignmentCancelButton}
                              onClick={() => void cancelAssignment(assignment)}
                              disabled={saving || cancellationReason.trim().length < 3}
                            >
                              {saving ? 'Cancelling…' : 'Confirm cancellation'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          className={styles.assignmentCancelButton}
                          onClick={() => {
                            setCancellingAssignmentId(assignment.id);
                            setCancellationReason('');
                            setError('');
                          }}
                          disabled={saving}
                        >
                          Cancel assignment
                        </button>
                      )
                    ) : (
                      <div className={styles.assignmentHistoryActions}>
                        <span className="student-status status-inactive">{status}</span>
                        {status !== 'Archived' ? (
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => void archiveAssignment(assignment)}
                            disabled={saving}
                          >
                            Archive
                          </button>
                        ) : null}
                      </div>
                    )}
                  </article>
                );
              })}
              {!visibleAssignments.length ? (
                <p className="fee-muted">
                  {assignmentListView === 'current'
                    ? 'No active or upcoming teacher assignments.'
                    : 'No ended, cancelled or archived assignments in the history yet.'}
                </p>
              ) : null}
            </div>
          </section>
        ) : null}
      </section>
    </main>
  );
}
