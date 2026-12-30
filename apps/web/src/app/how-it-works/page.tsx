import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  Clock3,
  GraduationCap,
  Layers,
  LayoutDashboard,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { FaqAccordion } from '../components/faq-accordion';
import { MarketingShell } from '../components/marketing-shell';
import { HowItWorksExperience } from './how-it-works-motion';
import { RoleWalkthrough } from './role-walkthrough';
import styles from './how-it-works.module.css';

export const metadata: Metadata = {
  title: 'How Schoovanta Works | School Management Made Clear',
  description:
    'Explore how Schoovanta connects student records, attendance, fee tracking and staff responsibilities in one school management workspace.',
};

const journeyStages = [
  {
    id: 'stage-01',
    number: '01',
    label: 'Establish your school',
    title: 'Set up your institution structure and leadership',
    summary:
      'Once a school registration request is reviewed and approved, your institution workspace is created in onboarding-pending status until an invited School Owner accepts.',
    points: [
      'Institution profile with school timezone, locale, and INR currency',
      'Academic session configuration (such as April–March)',
      'Class levels and optional sections (or unsectioned classes)',
      'Authorized School Owner, Principal, Administrator, Accountant, and Teacher invitations',
    ],
    note: 'Onboarding requests are reviewed before provisioning; automated data migration or training services are not claimed as built-in.',
    mockTitle: 'Institution foundation',
    mockRows: [
      {
        title: 'School workspace',
        detail: 'Active after owner acceptance',
        badge: 'Verified',
        tone: 'green' as const,
      },
      {
        title: 'Academic session 2026–27',
        detail: '01 Apr 2026 – 31 Mar 2027',
        badge: 'Active',
        tone: 'green' as const,
      },
      {
        title: 'Classes & optional sections',
        detail: 'Nursery – Class 12 structure',
        badge: 'Configured',
        tone: 'neutral' as const,
      },
    ],
  },
  {
    id: 'stage-02',
    number: '02',
    label: 'Organize student records',
    title: 'Connect student profiles to academic enrolments',
    summary:
      'Each student is stored as a durable person record linked to effective-dated academic-session enrolments and class/section placements—preserving history across promotions, transfers, and withdrawals.',
    points: [
      'Searchable student directory with tenant-unique admission numbers',
      'Dedicated student profiles with personal and placement history',
      'Effective-dated promotions, Principal-approved section transfers, and withdrawals',
      'Staff-verified guardian contact relationships (without guardian logins)',
      'Staged CSV import with duplicate detection and reconciliation reporting',
    ],
    note: 'Guardian details remain school-managed administrative records; there are no parent or student self-service logins in V1.',
    mockTitle: 'Student record & enrolment',
    mockRows: [
      {
        title: 'Student profile',
        detail: 'Admission number · Session placement',
        badge: 'Enrolled',
        tone: 'green' as const,
      },
      {
        title: 'Guardian contact',
        detail: 'Verified by authorised school staff',
        badge: 'Verified',
        tone: 'green' as const,
      },
      {
        title: 'CSV import batch',
        detail: 'Staged, validated & reviewed',
        badge: 'Approved',
        tone: 'warm' as const,
      },
    ],
  },
  {
    id: 'stage-03',
    number: '03',
    label: 'Run daily attendance',
    title: 'Focused class registers with clear submission control',
    summary:
      'Teachers see only the classes assigned to their active schedule. Daily registers track Present (with an optional Late flag), Absent, Leave, and Excused—while keeping unmarked students explicit.',
    points: [
      'Teacher’s assigned classes and effective-dated active student rosters',
      'One daily class/section register per school-local date (excluding holidays)',
      'Register submission locks entries; unmarked students are never silently marked absent',
      'Principal-only reopening requires a mandatory reason and creates an audit log',
      'Authorized correction workflow preserving old value, new value, actor, and timestamp',
    ],
    note: 'Daily attendance supports one session per class/section per day; period-wise or half-day attendance is outside V1.',
    mockTitle: 'Daily class register',
    mockRows: [
      {
        title: 'Assigned class · Section A',
        detail: 'Present (Late flag), Absent, Leave',
        badge: 'Submitted',
        tone: 'green' as const,
      },
      {
        title: 'Unmarked students',
        detail: 'Tracked explicitly, never auto-absent',
        badge: 'Explicit',
        tone: 'neutral' as const,
      },
      {
        title: 'Reopen & correction',
        detail: 'Principal reason + full audit trail',
        badge: 'Audited',
        tone: 'warm' as const,
      },
    ],
  },
  {
    id: 'stage-04',
    number: '04',
    label: 'Keep fee records clear',
    title: 'Transparent charges and school-confirmed payment records',
    summary:
      'Authorized finance staff configure school-defined fee categories and accepted payment methods, post individual student fee charges, and record payments only after the school office confirms receipt.',
    points: [
      'School-defined fee categories and accepted payment methods (Cash, UPI, Bank)',
      'Individual student fee charges with expected amount and optional due date',
      'Recording of school-confirmed payments (including multiple partial payments per charge)',
      'Clear remaining student balances and school-wide charged, collected, and outstanding totals',
    ],
    note: 'Parents pay directly through the school’s chosen external method. Schoovanta records school-confirmed payments and is not an online payment gateway.',
    mockTitle: 'School fee ledger',
    mockRows: [
      {
        title: 'Individual student charge',
        detail: 'Category, expected INR amount & balance',
        badge: 'Posted',
        tone: 'neutral' as const,
      },
      {
        title: 'School-confirmed payment',
        detail: 'Recorded after office confirmation',
        badge: 'Confirmed',
        tone: 'green' as const,
      },
      {
        title: 'Remaining balance',
        detail: 'Cumulative charged minus paid',
        badge: 'Tracked',
        tone: 'warm' as const,
      },
    ],
  },
  {
    id: 'stage-05',
    number: '05',
    label: 'Maintain school-wide oversight',
    title: 'Role-scoped visibility without exposing unauthorized records',
    summary:
      'Each team member signs into a workspace shaped by their server-verified permissions. School leaders monitor operations without crossing role boundaries.',
    points: [
      'School Owner: school-wide operations, staff administration, fee summaries, and audit feed',
      'Principal: academic & attendance oversight, transfer approvals, and read-only fee totals',
      'School Administrator: daily student/staff setup, CSV staging, and read-only fee summary',
      'Accountant: fee categories, charges, confirmed payment recording, and collection totals',
      'Teacher: assigned classes, daily attendance, and assigned-class monthly summaries only',
    ],
    note: 'Every request derives tenant and permission scope on the server; hiding buttons in the browser is never treated as security.',
    mockTitle: 'Role-scoped dashboards',
    mockRows: [
      {
        title: 'Owner & Principal',
        detail: 'School-wide oversight & read-only/full fees',
        badge: 'Leadership',
        tone: 'green' as const,
      },
      {
        title: 'Admin & Accountant',
        detail: 'Dedicated operations & finance desks',
        badge: 'Scoped',
        tone: 'neutral' as const,
      },
      {
        title: 'Teacher',
        detail: 'Assigned classes only · No fee access',
        badge: 'Protected',
        tone: 'warm' as const,
      },
    ],
  },
] as const;

const connectedModules = [
  {
    icon: GraduationCap,
    title: 'Student management',
    description:
      'Central student directory, personal profiles, lifecycle actions, guardian verification, and staged CSV import.',
    connection: 'Connects student identity to enrolments, attendance rosters, and fee charges.',
  },
  {
    icon: BookOpen,
    title: 'Academic sessions & enrolments',
    description:
      'April–March or custom academic years with session-scoped student enrolments and preserved history.',
    connection: 'Keeps each school year’s roster and fee summary distinct from prior sessions.',
  },
  {
    icon: Layers,
    title: 'Class & section management',
    description:
      'Standard school class levels with optional sections, or unsectioned classes where schools prefer.',
    connection: 'Defines the rosters teachers mark and administrators assign.',
  },
  {
    icon: CalendarCheck2,
    title: 'Attendance',
    description:
      'Daily class/section registers, marking windows, late flags, locking, Principal reopenings, and monthly reports.',
    connection: 'Pulls active students from effective-dated enrolments and class placements.',
  },
  {
    icon: Wallet,
    title: 'Fee management',
    description:
      'School-defined fee categories, accepted payment methods, individual charges, and confirmed payment records.',
    connection: 'Links student records and academic sessions to transparent balance histories.',
  },
  {
    icon: Users,
    title: 'Staff management',
    description:
      'Staff profiles, email invitations, membership lifecycle, and effective-dated teacher class assignments.',
    connection: 'Determines which classes a teacher sees in attendance and student views.',
  },
  {
    icon: ShieldCheck,
    title: 'Role-based access',
    description:
      'Five school roles plus server-enforced tenant isolation and immutable audit trails for key actions.',
    connection: 'Governs every read and write across students, attendance, fees, and staff.',
  },
  {
    icon: LayoutDashboard,
    title: 'School dashboards',
    description:
      'Dedicated overview workspaces tailored to Owner, Principal, Administrator, Accountant, and Teacher.',
    connection: 'Surfaces daily operational health without exposing restricted records.',
  },
] as const;

const schoolDayMoments = [
  {
    time: 'Morning',
    title: 'Class registers open and submit',
    description:
      'A teacher signs into their Teaching overview, opens an assigned class register for today’s date, marks Present (or Late), Absent, Leave, or Excused, and submits the register.',
    role: 'Teacher · Attendance workflow',
  },
  {
    time: 'Office hours',
    title: 'School-confirmed fees are recorded',
    description:
      'After a parent pays via Cash, UPI, or bank transfer outside Schoovanta, the school office confirms receipt and the Accountant posts the payment against the student’s charge.',
    role: 'Accountant · Fee ledger workflow',
  },
  {
    time: 'Throughout the day',
    title: 'Student and staff records stay current',
    description:
      'The School Administrator updates student details, verifies guardian contacts, stages new CSV admissions, or updates teacher class assignments as schedules change.',
    role: 'School Administrator · Operations workflow',
  },
  {
    time: 'Leadership review',
    title: 'Oversight with clear boundaries',
    description:
      'The Principal checks today’s submitted and draft registers or reopens a register for correction, while the School Owner reviews attendance, fee totals, and recent school activity.',
    role: 'Principal & School Owner · Oversight workflow',
  },
] as const;

const faqs = [
  {
    question: 'How does a school get started with Schoovanta?',
    answer:
      'A school submits a registration request through the Register your school page with school and owner contact details. After review and approval, an institution workspace is provisioned and owner invitations are sent. The school workspace activates once an invited School Owner accepts.',
  },
  {
    question: 'Can different staff members have different access?',
    answer:
      'Yes. Schoovanta enforces five distinct school roles—School Owner, Principal, School Administrator, Accountant, and Teacher—on the server. Each person only sees modules and data covered by their assigned role permissions.',
  },
  {
    question: 'How does student enrolment work?',
    answer:
      'A student is created as a durable profile and placed into an academic session and class (with an optional section) via an effective-dated enrolment. Promotions, Principal-approved section transfers, and withdrawals preserve historical placements.',
  },
  {
    question: 'How is attendance managed?',
    answer:
      'Teachers open one daily register per assigned class or section for the school-local date, mark students as Present (with an optional Late flag), Absent, Leave, or Excused, and submit to lock the register. Only the Principal can reopen a submitted register, with a mandatory reason logged to the audit trail.',
  },
  {
    question: 'How are fee payments recorded?',
    answer:
      'Parents pay the school directly using the school’s accepted payment method. Once the school confirms receipt, the School Owner or Accountant records the payment against the student’s individual fee charge in Schoovanta, updating paid and remaining balances.',
  },
  {
    question: 'Can parents view fee information?',
    answer:
      'No. In V1, there are no parent or student logins, dashboards, or self-service portals. Guardian details are school-managed administrative records used by authorized school staff.',
  },
  {
    question: 'Does Schoovanta process online payments?',
    answer:
      'No. Schoovanta V1 is a school record-keeping workspace, not an online payment gateway. It does not initiate, collect, settle, or verify money transfers.',
  },
  {
    question: 'Can the school manage its own fee structure?',
    answer:
      'Schools configure their own fee categories (such as Tuition Fee or Lab Fee), accepted payment methods, and individual student fee charges in INR. Bulk/class-wide automatic fee generation and commercial billing policies should be discussed with the Schoovanta team.',
  },
  {
    question: 'How can our school register?',
    answer:
      'Visit the Register your school page to submit your school name, location, phone number, and School Owner contact details. Our team will review your request and discuss setup details with you.',
  },
] as const;

export default function HowItWorksPage() {
  return (
    <MarketingShell>
      <HowItWorksExperience railActiveClass={styles.railLinkActive}>
        <div className={styles.howPage}>
          {/* SECTION 1: Hero */}
          <section className={styles.hero} aria-labelledby="how-heading">
            <div className={styles.heroCopy}>
              <span className={styles.kicker} data-how-motion="hero">
                HOW SCHOOVANTA WORKS
              </span>
              <h1 id="how-heading" className={styles.heroTitle} data-how-motion="hero">
                From school setup <em>to the everyday.</em>
              </h1>
              <p className={styles.heroLead} data-how-motion="hero">
                Schoovanta brings student records, attendance, fee tracking and staff
                responsibilities into one connected school workspace.
              </p>
              <div className={styles.heroActions} data-how-motion="hero">
                <Link className="hero-primary" href="/register-school">
                  <span>Register your school</span>
                  <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
                </Link>
                <a className="hero-secondary" href="#school-journey">
                  <span>Explore the workflow</span>
                  <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
                </a>
              </div>
            </div>

            <div
              className={styles.heroVisual}
              data-how-motion="hero-visual"
              aria-label="Illustrative diagram of how Schoovanta connects school operations"
            >
              <div className={styles.workspaceMock}>
                <div className={styles.workspaceMockHead}>
                  <strong>Connected school workspace</strong>
                  <span className={styles.illustrativeTag}>Illustrative overview</span>
                </div>
                <div className={styles.workspaceMockBody}>
                  <div className={styles.workspaceHub}>
                    <div>
                      <strong>One school record · Academic session 2026–27</strong>
                      <small>Tenant-scoped &amp; role-verified on the server</small>
                    </div>
                    <span className={styles.workspaceHubBadge}>5 V1 roles</span>
                  </div>
                  <div className={styles.workspaceGrid}>
                    <div className={styles.workspaceNode} data-how-motion="hero-node">
                      <div className={styles.workspaceNodeTop}>
                        <span>01</span>
                        <Building2 size={15} strokeWidth={1.85} aria-hidden="true" />
                      </div>
                      <strong>School &amp; sessions</strong>
                      <small>Institution settings, classes &amp; sections</small>
                    </div>
                    <div className={styles.workspaceNode} data-how-motion="hero-node">
                      <div className={styles.workspaceNodeTop}>
                        <span>02</span>
                        <GraduationCap size={15} strokeWidth={1.85} aria-hidden="true" />
                      </div>
                      <strong>Student enrolments</strong>
                      <small>Profiles, placements &amp; CSV staging</small>
                    </div>
                    <div className={styles.workspaceNode} data-how-motion="hero-node">
                      <div className={styles.workspaceNodeTop}>
                        <span>03</span>
                        <CalendarCheck2 size={15} strokeWidth={1.85} aria-hidden="true" />
                      </div>
                      <strong>Daily attendance</strong>
                      <small>Assigned registers &amp; Principal reopenings</small>
                    </div>
                    <div className={styles.workspaceNode} data-how-motion="hero-node">
                      <div className={styles.workspaceNodeTop}>
                        <span>04</span>
                        <Wallet size={15} strokeWidth={1.85} aria-hidden="true" />
                      </div>
                      <strong>Confirmed fees</strong>
                      <small>Individual charges &amp; office-confirmed payments</small>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* SECTION 2: The Complete School Journey */}
          <section id="school-journey" className={styles.section} aria-labelledby="journey-heading">
            <div className={styles.sectionHead}>
              <span className={styles.kicker}>THE COMPLETE SCHOOL JOURNEY</span>
              <h2 id="journey-heading">
                Five connected stages from onboarding <em>to daily oversight.</em>
              </h2>
              <p>
                Each stage builds directly on the previous one, so student placements, teacher
                registers, fee ledgers, and leadership dashboards stay aligned.
              </p>
            </div>

            <div className={styles.journeyLayout}>
              <aside className={styles.journeyRail} aria-label="School journey stages">
                <p className={styles.railTitle}>Workflow stages</p>
                <div className={styles.railProgressTrack} aria-hidden="true">
                  <span className={styles.railProgressBar} data-how-motion="rail-bar" />
                </div>
                {journeyStages.map((stage, index) => (
                  <a
                    key={stage.id}
                    href={`#${stage.id}`}
                    data-how-rail-index={index}
                    className={`${styles.railLink} ${index === 0 ? styles.railLinkActive : ''}`}
                  >
                    <span className={styles.railNumber}>{stage.number}</span>
                    <span>{stage.label}</span>
                  </a>
                ))}
              </aside>

              <div className={styles.stagesColumn}>
                {journeyStages.map((stage) => (
                  <article
                    id={stage.id}
                    key={stage.id}
                    className={styles.stageCard}
                    data-how-motion="stage"
                  >
                    <div className={styles.stageInfo}>
                      <div className={styles.stageBadgeRow}>
                        <span className={styles.stageNumber}>Stage {stage.number}</span>
                        <span className={styles.stageTag}>{stage.label}</span>
                      </div>
                      <h3>{stage.title}</h3>
                      <p>{stage.summary}</p>
                      <ul className={styles.stagePoints}>
                        {stage.points.map((point) => (
                          <li key={point}>
                            <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
                            <span>{point}</span>
                          </li>
                        ))}
                      </ul>
                      <p className={styles.stageBoundaryNote}>{stage.note}</p>
                    </div>

                    <div
                      className={styles.stageMock}
                      aria-label={`${stage.mockTitle} illustrative preview`}
                    >
                      <div className={styles.stageMockHead}>
                        <strong>{stage.mockTitle}</strong>
                        <span className={styles.illustrativeTag}>Illustrative preview</span>
                      </div>
                      <div className={styles.stageMockRows}>
                        {stage.mockRows.map((row) => (
                          <div
                            className={styles.stageMockRow}
                            key={row.title}
                            data-how-motion="mock-row"
                          >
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
                      <p className={styles.stageMockFoot}>
                        Placeholder example illustrating V1 product structure, not live school data.
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>

          {/* SECTION 3: Interactive 5-Role Walkthrough */}
          <RoleWalkthrough />

          {/* SECTION 4: Connected Modules */}
          <section
            id="connected-modules"
            className={styles.section}
            aria-labelledby="connected-modules-heading"
          >
            <div className={styles.sectionHead}>
              <span className={styles.kicker}>CONNECTED MODULES</span>
              <h2 id="connected-modules-heading">
                Built as one V1 record, <em>not disconnected spreadsheets.</em>
              </h2>
              <p>
                A student record connects academic session enrolment with daily attendance rosters
                and fee balances—governed by role-based permissions.
              </p>
            </div>

            <div className={styles.modulesGrid}>
              {connectedModules.map((mod) => {
                const Icon = mod.icon;
                return (
                  <article className={styles.moduleCard} key={mod.title} data-how-motion="module">
                    <span className={styles.moduleIcon} aria-hidden="true">
                      <Icon size={18} strokeWidth={1.85} />
                    </span>
                    <h3>{mod.title}</h3>
                    <p>{mod.description}</p>
                    <span className={styles.moduleLinkNote}>{mod.connection}</span>
                  </article>
                );
              })}
            </div>
          </section>

          {/* SECTION 5: Practical School Day Timeline */}
          <section id="school-day" className={styles.section} aria-labelledby="school-day-heading">
            <div className={styles.sectionHead}>
              <span className={styles.kicker}>A DAY IN PRACTICE</span>
              <h2 id="school-day-heading">
                How a school day flows <em>inside Schoovanta.</em>
              </h2>
              <p>
                An illustrative walkthrough of how different school team members complete their
                responsibilities using one shared workspace.
              </p>
            </div>

            <div className={styles.timelineGrid}>
              {schoolDayMoments.map((moment) => (
                <article
                  className={styles.timelineCard}
                  key={moment.time}
                  data-how-motion="timeline"
                >
                  <span className={styles.timelineTime}>
                    <Clock3 size={13} strokeWidth={2} aria-hidden="true" />
                    <span>{moment.time}</span>
                  </span>
                  <h3>{moment.title}</h3>
                  <p>{moment.description}</p>
                  <span className={styles.timelineRole}>{moment.role}</span>
                </article>
              ))}
            </div>
            <p className={styles.timelineNote}>
              Illustrative workflow example showing how V1 roles interact; actions remain
              human-initiated and role-scoped rather than automated background tasks.
            </p>
          </section>

          {/* SECTION 6: Frequently Asked Questions */}
          <section id="faq" className={styles.section} aria-labelledby="how-faq-heading">
            <div className={styles.faqLayout}>
              <div className={styles.faqIntro}>
                <span className={styles.kicker}>FREQUENTLY ASKED QUESTIONS</span>
                <h2 id="how-faq-heading">Practical answers on V1 workflows.</h2>
                <p>
                  Straightforward details grounded in Schoovanta’s implemented V1 capabilities. Need
                  to confirm a school-specific setup? Reach out during registration or see our{' '}
                  <Link href="/pricing" style={{ color: 'var(--how-terracotta)', fontWeight: 600 }}>
                    pricing overview
                  </Link>
                  .
                </p>
              </div>

              <FaqAccordion items={faqs} motionTarget="how" />
            </div>
          </section>

          {/* SECTION 7: Final Conversion Section */}
          <section
            className={styles.closingCtaWrap}
            aria-labelledby="how-cta-heading"
            data-how-motion="cta"
          >
            <div className={`marketing-cta ${styles.closingCta}`}>
              <div>
                <h2 id="how-cta-heading">Bring your school&apos;s everyday work into sync.</h2>
                <p>
                  Give your team one connected workspace for the records and routines that matter.
                </p>
              </div>
              <div className="hero-actions">
                <Link className="hero-primary" href="/register-school">
                  <span>Register your school</span>
                  <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
                </Link>
                <Link className="hero-secondary" href="/pricing">
                  <span>Explore pricing</span>
                  <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </section>
        </div>
      </HowItWorksExperience>
    </MarketingShell>
  );
}
