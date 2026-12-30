'use client';

import { useEffect, useId, useRef, useState } from 'react';
import gsap from 'gsap';
import { CheckCircle2 } from 'lucide-react';
import { prefersReducedMotion } from '../lib/motion';
import styles from './how-it-works.module.css';

type RoleId = 'school_owner' | 'principal' | 'school_administrator' | 'accountant' | 'teacher';

type RoleProfile = {
  id: RoleId;
  label: string;
  workspace: string;
  responsibility: string;
  tasks: string[];
  monitors: string[];
  boundary: string;
  previewRows: Array<{
    title: string;
    detail: string;
    badge: string;
    tone: 'green' | 'neutral' | 'warm';
  }>;
};

const ROLES: readonly RoleProfile[] = [
  {
    id: 'school_owner',
    label: 'School Owner',
    workspace: 'School overview · /dashboard',
    responsibility:
      'Oversees the whole institution, manages staff memberships and roles, and monitors academic, attendance, and school fee positions.',
    tasks: [
      'Invite staff, assign roles, and manage active memberships',
      'Configure school profile, academic sessions, classes, and sections',
      'Approve and commit staged CSV student import batches',
      'Create individual student fee charges and record school-confirmed payments',
    ],
    monitors: [
      'Total enrolled students and active staff counts',
      'Today’s attendance present, absent, and unmarked figures',
      'Session fee charges, collected totals, and outstanding balance',
      'Recent school-wide operational audit activity',
    ],
    boundary:
      'Institution-scoped authority only. Platform-level governance and cross-tenant operations remain separate under the Platform Owner role.',
    previewRows: [
      {
        title: 'Academic session 2026–27',
        detail: 'Enrolments, classes & staff active',
        badge: 'Owner view',
        tone: 'green',
      },
      {
        title: 'Fee summary & ledger',
        detail: 'Charged, collected & outstanding totals',
        badge: 'Full access',
        tone: 'green',
      },
      {
        title: 'Recent school audit trail',
        detail: 'Staff, student & attendance events',
        badge: 'Audited',
        tone: 'neutral',
      },
    ],
  },
  {
    id: 'principal',
    label: 'Principal',
    workspace: 'Principal Control Center · /dashboard',
    responsibility:
      'Leads academic coordination, approves student section transfers and CSV imports, oversees attendance completion, and monitors school-wide health.',
    tasks: [
      'Approve or reject teacher-requested same-session section transfers',
      'Approve and commit validated CSV student import batches',
      'Reopen submitted attendance registers with a recorded reason and make corrections',
      'Manage academic sessions, class structure, and teacher class assignments',
    ],
    monitors: [
      'Daily register submission status (submitted, draft, reopened)',
      '7-day school-wide attendance trend across marked students',
      'Top class enrolment distribution and active sections',
      'Read-only school-wide fee summary when permitted',
    ],
    boundary:
      'Fee visibility is strictly read-only. Principals cannot create fee charges or record manual payments.',
    previewRows: [
      {
        title: 'Class attendance registers',
        detail: 'Submitted, draft & reopened status',
        badge: 'Can reopen',
        tone: 'green',
      },
      {
        title: 'Section transfer & CSV review',
        detail: 'Approval controls with audit trail',
        badge: 'Principal only',
        tone: 'warm',
      },
      {
        title: 'School fee totals',
        detail: 'Collected & outstanding figures',
        badge: 'Read-only',
        tone: 'neutral',
      },
    ],
  },
  {
    id: 'school_administrator',
    label: 'School Administrator',
    workspace: 'Administration overview · /dashboard',
    responsibility:
      'Keeps daily school operations structured across student records, guardian verification, academic setup, staff directory, and teacher class assignments.',
    tasks: [
      'Register students, update profiles, and verify guardian relationships',
      'Stage and validate student CSV imports for Principal or Owner approval',
      'Maintain staff records and create or end teacher class/section assignments',
      'Configure academic sessions, classes, sections, and school calendar settings',
    ],
    monitors: [
      'Active enrolled students, staff roster, and class/section counts',
      'Daily attendance pulse and pending register submissions',
      'Recent operational activity permitted by role scope',
      'Active fee plans and limited fee visibility where granted',
    ],
    boundary:
      'Can stage CSV imports but cannot approve/commit them, cannot reopen submitted attendance, and has read-only fee access.',
    previewRows: [
      {
        title: 'Student & guardian records',
        detail: 'Admissions, updates & verification',
        badge: 'Manage',
        tone: 'green',
      },
      {
        title: 'CSV student import staging',
        detail: 'Validate rows & review duplicates',
        badge: 'Stage only',
        tone: 'warm',
      },
      {
        title: 'Staff & teacher assignments',
        detail: 'Effective-dated class allocations',
        badge: 'Active',
        tone: 'neutral',
      },
    ],
  },
  {
    id: 'accountant',
    label: 'Accountant',
    workspace: 'Finance overview · /dashboard',
    responsibility:
      'Maintains school-defined fee categories, accepted payment methods, individual student fee charges, and school-confirmed manual payment records.',
    tasks: [
      'Define fee categories and accepted payment methods (such as Cash, UPI, or Bank)',
      'Create individual student fee charges for the active academic session',
      'Record payments only after the school office confirms receipt',
      'Review per-student fee balances and cumulative payment histories',
    ],
    monitors: [
      'Total billed, total collected, and remaining outstanding balances',
      'Collection progress percentage across recorded charges',
      'Individual student fee charge and payment history',
      'Limited aggregate daily attendance counts',
    ],
    boundary:
      'Scoped to financial workflows. Cannot administer staff memberships, approve student imports, or mark/edit class attendance.',
    previewRows: [
      {
        title: 'Fee categories & payment methods',
        detail: 'Tuition, Lab · Cash, UPI, Bank',
        badge: 'Configured',
        tone: 'green',
      },
      {
        title: 'Student fee charges & balances',
        detail: 'Individual charges & cumulative paid',
        badge: 'Ledger',
        tone: 'green',
      },
      {
        title: 'School-confirmed payment entry',
        detail: 'Recorded after office confirmation',
        badge: 'Verified',
        tone: 'warm',
      },
    ],
  },
  {
    id: 'teacher',
    label: 'Teacher',
    workspace: 'Teaching overview · /dashboard',
    responsibility:
      'Manages daily attendance for assigned classes and sections, submits registers, and requests student section transfers when needed.',
    tasks: [
      'Open daily attendance registers for assigned classes and effective dates',
      'Mark students Present (with optional Late flag), Absent, Leave, or Excused',
      'Submit completed registers and apply permitted corrections in assigned classes',
      'Submit same-session section transfer requests for Principal approval',
    ],
    monitors: [
      'Classes and sections assigned to their active teaching schedule',
      'Today’s register status (draft, submitted, or reopened)',
      'Monthly attendance summary scoped strictly to assigned classes',
    ],
    boundary:
      'Strictly class-scoped. Teachers have zero access to school fee records, staff administration, or other teachers’ classes.',
    previewRows: [
      {
        title: 'Assigned class roster',
        detail: 'Effective-dated active students only',
        badge: 'Assigned',
        tone: 'green',
      },
      {
        title: 'Daily attendance marking',
        detail: 'Present (+ Late), Absent, Leave, Excused',
        badge: 'Submittable',
        tone: 'green',
      },
      {
        title: 'Fee & school-wide records',
        detail: 'Excluded by server permissions',
        badge: 'No access',
        tone: 'neutral',
      },
    ],
  },
];

export function RoleWalkthrough() {
  const baseId = useId();
  const [selectedRole, setSelectedRole] = useState<RoleId>('school_owner');
  const panelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeRole = ROLES.find((role) => role.id === selectedRole) ?? ROLES[0];

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || prefersReducedMotion()) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        panel,
        { opacity: 0.72, y: 10 },
        {
          opacity: 1,
          y: 0,
          duration: 0.28,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        },
      );
    }, panel);

    return () => ctx.revert();
  }, [selectedRole]);

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % ROLES.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + ROLES.length) % ROLES.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = ROLES.length - 1;
    else return;

    event.preventDefault();
    const targetRole = ROLES[nextIndex];
    if (targetRole) {
      setSelectedRole(targetRole.id);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <section id="roles" className={styles.section} aria-labelledby="roles-walkthrough-heading">
      <div className={styles.sectionHead}>
        <span className={styles.kicker}>ONE SCHOOL, DIFFERENT RESPONSIBILITIES</span>
        <h2 id="roles-walkthrough-heading">
          Every person gets the workspace <em>their role requires.</em>
        </h2>
        <p>
          Permissions in Schoovanta are enforced on the server, not merely hidden in menus. Select
          any V1 school role below to see what that team member handles each day.
        </p>
      </div>

      <div className={styles.roleTabs} role="tablist" aria-label="Schoovanta school roles">
        {ROLES.map((role, index) => {
          const isSelected = role.id === selectedRole;
          return (
            <button
              key={role.id}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              id={`${baseId}-tab-${role.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`${baseId}-panel-${role.id}`}
              tabIndex={isSelected ? 0 : -1}
              className={`${styles.roleTab} ${isSelected ? styles.roleTabActive : ''}`}
              onClick={() => setSelectedRole(role.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              {role.label}
            </button>
          );
        })}
      </div>

      <div
        ref={panelRef}
        id={`${baseId}-panel-${activeRole.id}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeRole.id}`}
        className={styles.rolePanel}
      >
        <div className={styles.roleMain}>
          <div className={styles.roleHeader}>
            <h3>{activeRole.label}</h3>
            <span className={styles.roleWorkspacePill}>{activeRole.workspace}</span>
          </div>
          <p className={styles.roleSummary}>{activeRole.responsibility}</p>

          <div className={styles.roleColumns}>
            <div className={styles.roleListCard}>
              <h4>Relevant tasks</h4>
              <ul>
                {activeRole.tasks.map((task) => (
                  <li key={task}>
                    <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{task}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className={styles.roleListCard}>
              <h4>Information monitored</h4>
              <ul>
                {activeRole.monitors.map((item) => (
                  <li key={item}>
                    <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <aside className={styles.rolePreviewBox} aria-label={`${activeRole.label} workspace view`}>
          <div className={styles.stageMockHead}>
            <strong>{activeRole.label} workspace</strong>
            <span className={styles.illustrativeTag}>Illustrative role scope</span>
          </div>

          <div className={styles.stageMockRows}>
            {activeRole.previewRows.map((row) => (
              <div className={styles.stageMockRow} key={row.title}>
                <div>
                  <strong>{row.title}</strong>
                  <small>{row.detail}</small>
                </div>
                <span
                  className={
                    row.tone === 'green'
                      ? styles.mockPillGreen
                      : row.tone === 'warm'
                        ? styles.mockPillWarm
                        : styles.mockPillNeutral
                  }
                >
                  {row.badge}
                </span>
              </div>
            ))}
          </div>

          <div className={styles.roleBoundaryBox}>
            <strong>Permission boundary</strong>
            <span>{activeRole.boundary}</span>
          </div>
        </aside>
      </div>
    </section>
  );
}
