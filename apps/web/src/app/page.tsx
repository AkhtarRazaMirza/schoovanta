'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import gsap from 'gsap';
import {
  ArrowDown,
  ArrowUpRight,
  BookOpenCheck,
  CalendarCheck2,
  ClipboardCheck,
  Clock3,
  CheckCircle2,
  Compass,
  GraduationCap,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { SchoovantaMark } from './components/schoovanta-mark';
import { MarketingShell } from './components/marketing-shell';
import { FaqAccordion, type FaqAccordionItemData } from './components/faq-accordion';
import { MOTION_EASE, prefersReducedMotion, useLandingMotion } from './lib/motion';

const homeFaqs: readonly FaqAccordionItemData[] = [
  {
    question: 'Does Schoovanta collect fee payments online?',
    answer:
      'No. In the current workflow, parents pay through the school’s chosen method and the authorised school office records the payment after it has been received. Schoovanta is not presented as a payment gateway.',
  },
  {
    question: 'Can every staff member access all school information?',
    answer:
      'No. Access is shaped by the staff member’s role and permissions. The aim is to give each person the information needed for their responsibilities, rather than expose every school record to everyone.',
  },
  {
    question: 'What can our school manage in Schoovanta?',
    answer:
      'The core workspace brings together student records, academic enrolments, fee tracking, attendance and staff responsibilities. The available workflows depend on the school’s configured setup and assigned permissions.',
  },
  {
    question: 'Are the numbers in the homepage preview real school data?',
    answer:
      'No. The homepage preview uses illustrative sample data to demonstrate the interface. It is not connected to a school account or live records.',
  },
  {
    question: 'How do we understand pricing and setup?',
    answer:
      'Send a school registration request with the details you have. The required setup and pricing can then be discussed with your school before you proceed.',
  },
];

type PreviewTab = 'overview' | 'students' | 'fees' | 'attendance' | 'staff';

const previewTabs: Array<{ id: PreviewTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'students', label: 'Students' },
  { id: 'fees', label: 'Fee ledger' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'staff', label: 'Staff' },
];

const features = [
  {
    id: 'students',
    icon: GraduationCap,
    title: 'A dependable student record',
    description:
      'Keep admissions, session enrolments, section placements, and verified guardian contacts structured in one dependable register with bulk CSV staging.',
    highlights: [
      'Session-scoped enrolments',
      'Auditable CSV import staging',
      'Guardian verification log',
    ],
  },
  {
    id: 'fees',
    icon: Wallet,
    title: 'A clearer fee picture',
    description:
      'Publish versioned fee plans, post individual charges, record payments confirmed by the school office, and reconcile daily collections by method.',
    highlights: ['Versioned academic fee plans', 'Partial payment tracking'],
  },
  {
    id: 'attendance',
    icon: CalendarCheck2,
    title: 'Attendance with accountability',
    description:
      'Give teachers a focused class register for assigned classes while principals monitor submission status and audit every reopened correction.',
    highlights: ['Class-scoped teacher registers', 'Reason-tracked reopenings'],
  },
];

export default function HomePage() {
  const rootRef = useRef<HTMLElement>(null);
  const previewContentRef = useRef<HTMLDivElement>(null);
  const hasMountedPreviewRef = useRef(false);
  const [activeTab, setActiveTab] = useState<PreviewTab>('overview');
  const [isPreviewPaused, setIsPreviewPaused] = useState(false);
  useLandingMotion(rootRef);

  useEffect(() => {
    if (!hasMountedPreviewRef.current) {
      hasMountedPreviewRef.current = true;
      return;
    }
    const content = previewContentRef.current;
    if (!content || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        content,
        { opacity: 0.78, y: 5 },
        {
          opacity: 1,
          y: 0,
          duration: 0.22,
          ease: MOTION_EASE.out,
          clearProps: 'transform,opacity',
        },
      );
    }, content);
    return () => ctx.revert();
  }, [activeTab]);

  useEffect(() => {
    if (isPreviewPaused) return;
    const timer = window.setInterval(() => {
      setActiveTab((current) => {
        const currentIndex = previewTabs.findIndex((tab) => tab.id === current);
        return previewTabs[(currentIndex + 1) % previewTabs.length].id;
      });
    }, 4600);
    return () => window.clearInterval(timer);
  }, [isPreviewPaused]);

  const handleMagneticMove = (event: React.PointerEvent<HTMLAnchorElement>) => {
    if (event.pointerType === 'touch') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    event.currentTarget.style.setProperty('--magnetic-x', `${x * 9}px`);
    event.currentTarget.style.setProperty('--magnetic-y', `${y * 7}px`);
    event.currentTarget.style.setProperty('--magnetic-text-x', `${x * 3}px`);
    event.currentTarget.style.setProperty('--magnetic-text-y', `${y * 3}px`);
    event.currentTarget.style.setProperty('--magnetic-tilt-x', `${-y * 5}deg`);
    event.currentTarget.style.setProperty('--magnetic-tilt-y', `${x * 7}deg`);
  };

  const handleShowcaseMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    event.currentTarget.style.setProperty('--showcase-rotate-x', `${-y * 3.2}deg`);
    event.currentTarget.style.setProperty('--showcase-rotate-y', `${x * 4.2}deg`);
    event.currentTarget.style.setProperty('--showcase-glow-x', `${(x + 0.5) * 100}%`);
    event.currentTarget.style.setProperty('--showcase-glow-y', `${(y + 0.5) * 100}%`);
  };

  const resetShowcase = (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.style.setProperty('--showcase-rotate-x', '0deg');
    event.currentTarget.style.setProperty('--showcase-rotate-y', '0deg');
    event.currentTarget.style.setProperty('--showcase-glow-x', '50%');
    event.currentTarget.style.setProperty('--showcase-glow-y', '50%');
  };

  const resetMagnetic = (event: React.PointerEvent<HTMLAnchorElement>) => {
    event.currentTarget.style.setProperty('--magnetic-x', '0px');
    event.currentTarget.style.setProperty('--magnetic-y', '0px');
    event.currentTarget.style.setProperty('--magnetic-text-x', '0px');
    event.currentTarget.style.setProperty('--magnetic-text-y', '0px');
    event.currentTarget.style.setProperty('--magnetic-tilt-x', '0deg');
    event.currentTarget.style.setProperty('--magnetic-tilt-y', '0deg');
  };

  return (
    <MarketingShell>
      <main ref={rootRef}>
        <section className="marketing-hero">
          <div className="hero-copy">
            <div className="hero-eyebrow" data-motion="hero-item">
              <span className="hero-eyebrow-dot" aria-hidden="true" />
              SCHOOL OPERATIONS, IN ONE PLACE
            </div>
            <h1 data-motion="hero-item">
              A better rhythm
              <br />
              for <em>every school day.</em>
            </h1>
            <p className="hero-description" data-motion="hero-item">
              The people, records and routines that keep a school moving — brought together in one
              thoughtful workspace. Less chasing information. More time for the work that matters.
            </p>
          </div>

          <div
            className="hero-visual"
            data-motion="hero-preview"
            aria-label="Interactive preview of the Schoovanta school workspace"
          >
            <div className="hero-visual-glow" aria-hidden="true" />
            <div className="hero-float-card hero-float-attendance" data-motion="hero-float">
              <span className="hero-float-icon">
                <CalendarCheck2 size={17} strokeWidth={1.9} aria-hidden="true" />
              </span>
              <span className="hero-float-copy">
                <small>Attendance today</small>
                <strong>
                  96% <i>On track</i>
                </strong>
              </span>
            </div>
            <div className="hero-float-card hero-float-fees" data-motion="hero-float">
              <span className="hero-float-icon hero-float-icon-warm">
                <Wallet size={17} strokeWidth={1.9} aria-hidden="true" />
              </span>
              <span className="hero-float-copy">
                <small>Fee ledger</small>
                <strong>
                  Up to date <i>Verified</i>
                </strong>
              </span>
            </div>
            <div
              className="preview-window"
              onPointerMove={handleShowcaseMove}
              onPointerLeave={(event) => {
                resetShowcase(event);
                setIsPreviewPaused(false);
              }}
              onMouseEnter={() => setIsPreviewPaused(true)}
              onMouseLeave={() => setIsPreviewPaused(false)}
              onFocusCapture={() => setIsPreviewPaused(true)}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setIsPreviewPaused(false);
              }}
            >
              <div className="preview-topbar">
                <div className="preview-brand">
                  <SchoovantaMark className="preview-mark" />
                  <strong>Schoovanta</strong>
                </div>
                <div
                  className="preview-tab-group"
                  role="tablist"
                  aria-label="Workspace preview modules"
                >
                  {previewTabs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === item.id}
                      className={`preview-tab-btn${activeTab === item.id ? ' active' : ''}`}
                      onClick={() => setActiveTab(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                ref={previewContentRef}
                className="preview-content"
                key={activeTab}
                data-preview-state={activeTab}
              >
                <div className="preview-heading">
                  <div>
                    <h2>
                      {activeTab === 'overview'
                        ? 'School operations overview'
                        : activeTab === 'students'
                          ? 'Student directory & enrolments'
                          : activeTab === 'fees'
                            ? 'Academic session fee ledger'
                            : activeTab === 'attendance'
                              ? 'Daily attendance registers'
                              : 'Staff & role assignments'}
                    </h2>
                    <p>Sample workspace · Illustrative data, not live school records</p>
                  </div>
                  <span className="preview-date">2026–27</span>
                </div>

                {activeTab === 'overview' ? (
                  <>
                    <div className="preview-stats">
                      <article>
                        <span>Students</span>
                        <strong>842</strong>
                        <small>Active enrolments</small>
                      </article>
                      <article>
                        <span>Fee collection</span>
                        <strong>84%</strong>
                        <small>Confirmed receipts</small>
                      </article>
                      <article>
                        <span>Registers</span>
                        <strong>18 / 20</strong>
                        <small>Submitted today</small>
                      </article>
                    </div>
                    <div className="preview-lower">
                      <div className="preview-chart">
                        <div className="preview-section-title">
                          <strong>7-day attendance rate</strong>
                          <span>School-wide</span>
                        </div>
                        <div className="preview-bars" aria-hidden="true">
                          <i style={{ height: '78%' }} />
                          <i style={{ height: '86%' }} />
                          <i style={{ height: '91%' }} />
                          <i style={{ height: '84%' }} />
                          <i style={{ height: '94%' }} />
                          <i style={{ height: '89%' }} />
                          <i style={{ height: '92%' }} />
                        </div>
                        <div className="preview-chart-labels">
                          <span>MON</span>
                          <span>TUE</span>
                          <span>WED</span>
                          <span>THU</span>
                          <span>FRI</span>
                          <span>SAT</span>
                          <span>TODAY</span>
                        </div>
                      </div>
                      <div className="preview-activity">
                        <strong>Role boundaries</strong>
                        <div>
                          <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                          <span>Server-enforced permissions</span>
                        </div>
                        <div>
                          <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                          <span>Tenant-scoped ledgers</span>
                        </div>
                        <div>
                          <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                          <span>Auditable register edits</span>
                        </div>
                      </div>
                    </div>
                  </>
                ) : activeTab === 'students' ? (
                  <div className="preview-data-screen">
                    <div className="preview-screen-toolbar">
                      <div>
                        <strong>Student directory</strong>
                        <small>Browse active session enrolments</small>
                      </div>
                      <span className="preview-screen-action">+ Add student</span>
                    </div>
                    <div className="preview-screen-metrics">
                      <span>
                        <strong>842</strong>Active students
                      </span>
                      <span>
                        <strong>24</strong>New this month
                      </span>
                      <span>
                        <strong>12</strong>Pending review
                      </span>
                    </div>
                    <div className="preview-table">
                      <div className="preview-table-head">
                        <span>STUDENT</span>
                        <span>CLASS</span>
                        <span>STATUS</span>
                      </div>
                      <div>
                        <strong>Aditya Sharma</strong>
                        <span>Class 8 · A</span>
                        <i>Active</i>
                      </div>
                      <div>
                        <strong>Ananya Verma</strong>
                        <span>Class 6 · B</span>
                        <i>Active</i>
                      </div>
                      <div>
                        <strong>Arjun Singh</strong>
                        <span>Class 9 · A</span>
                        <i className="preview-status-review">Review</i>
                      </div>
                    </div>
                  </div>
                ) : activeTab === 'fees' ? (
                  <div className="preview-data-screen">
                    <div className="preview-screen-toolbar">
                      <div>
                        <strong>Fee collection</strong>
                        <small>School-confirmed payment records</small>
                      </div>
                      <span className="preview-screen-action">View ledger ↗</span>
                    </div>
                    <div className="preview-screen-metrics">
                      <span>
                        <strong>₹8.4L</strong>Collected
                      </span>
                      <span>
                        <strong>₹1.6L</strong>Remaining
                      </span>
                      <span>
                        <strong>84%</strong>Collection rate
                      </span>
                    </div>
                    <div className="preview-ledger-rows">
                      <div className="preview-ledger-row">
                        <div>
                          <strong>Tuition Fee · Term 1</strong>
                          <small>Confirmed via UPI · Receipt SV-1042</small>
                        </div>
                        <span className="student-status">Paid</span>
                      </div>
                      <div className="preview-ledger-row">
                        <div>
                          <strong>Science &amp; Lab Fee</strong>
                          <small>Partial payment posted · ₹1,200 remaining</small>
                        </div>
                        <span className="student-status status-inactive">Partial</span>
                      </div>
                      <div className="preview-ledger-row">
                        <div>
                          <strong>Daily Counter Reconciliation</strong>
                          <small>Cash &amp; bank transfers balanced</small>
                        </div>
                        <span className="student-status">Balanced</span>
                      </div>
                    </div>
                  </div>
                ) : activeTab === 'attendance' ? (
                  <div className="preview-data-screen">
                    <div className="preview-screen-toolbar">
                      <div>
                        <strong>Attendance registers</strong>
                        <small>Daily class submission overview</small>
                      </div>
                      <span className="preview-screen-action">Today · 30 Dec</span>
                    </div>
                    <div className="preview-screen-metrics">
                      <span>
                        <strong>96%</strong>Present today
                      </span>
                      <span>
                        <strong>18/20</strong>Submitted
                      </span>
                      <span>
                        <strong>2</strong>Awaiting
                      </span>
                    </div>
                    <div className="preview-ledger-rows">
                      <div className="preview-ledger-row">
                        <div>
                          <strong>Class 6 · Section A</strong>
                          <small>38 present · 2 absent · Submitted 09:15</small>
                        </div>
                        <span className="student-status">Submitted</span>
                      </div>
                      <div className="preview-ledger-row">
                        <div>
                          <strong>Class 8 · Section B</strong>
                          <small>34 present · 1 leave · Reopened with note</small>
                        </div>
                        <span className="student-status status-inactive">Reopened</span>
                      </div>
                      <div className="preview-ledger-row">
                        <div>
                          <strong>Class 10 · Section A</strong>
                          <small>41 present · 0 unmarked · Submitted 09:05</small>
                        </div>
                        <span className="student-status">Submitted</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="preview-data-screen">
                    <div className="preview-screen-toolbar">
                      <div>
                        <strong>Staff directory</strong>
                        <small>People and school responsibilities</small>
                      </div>
                      <span className="preview-screen-action">Team overview ↗</span>
                    </div>
                    <div className="preview-screen-metrics">
                      <span>
                        <strong>48</strong>Team members
                      </span>
                      <span>
                        <strong>6</strong>Role groups
                      </span>
                      <span>
                        <strong>3</strong>Invitations
                      </span>
                    </div>
                    <div className="preview-table">
                      <div className="preview-table-head">
                        <span>TEAM MEMBER</span>
                        <span>RESPONSIBILITY</span>
                        <span>STATUS</span>
                      </div>
                      <div>
                        <strong>Priya Mehta</strong>
                        <span>Teacher</span>
                        <i>Active</i>
                      </div>
                      <div>
                        <strong>Rahul Gupta</strong>
                        <span>Accountant</span>
                        <i>Active</i>
                      </div>
                      <div>
                        <strong>Neha Khan</strong>
                        <span>Administrator</span>
                        <i className="preview-status-review">Invited</i>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="preview-foot">
                <span>Dedicated workspaces for each school role</span>
                <span className="preview-live-state">
                  <i /> {isPreviewPaused ? 'Preview paused' : 'Live preview'}
                </span>
              </div>
            </div>
          </div>
          <div className="hero-below-preview" data-motion="hero-item">
            <div className="hero-actions">
              <Link
                className="hero-primary hero-magnetic"
                href="/login"
                onPointerMove={handleMagneticMove}
                onPointerLeave={resetMagnetic}
                onPointerCancel={resetMagnetic}
              >
                <span className="hero-magnetic-label">Sign in to your school</span>
                <span className="hero-magnetic-arrow" aria-hidden="true">
                  <ArrowUpRight size={16} strokeWidth={2} />
                </span>
              </Link>
              <a
                className="hero-secondary hero-magnetic hero-magnetic-outline"
                href="#platform"
                onPointerMove={handleMagneticMove}
                onPointerLeave={resetMagnetic}
                onPointerCancel={resetMagnetic}
              >
                <span className="hero-magnetic-label">Explore the platform</span>
                <span className="hero-magnetic-arrow" aria-hidden="true">
                  <ArrowDown size={16} strokeWidth={2} />
                </span>
              </a>
            </div>
            <div className="hero-trust">
              <Compass size={15} strokeWidth={1.85} aria-hidden="true" />
              <span>Made for the everyday rhythm of independent schools.</span>
            </div>
            <div className="hero-capabilities" aria-label="Core capabilities">
              <span>Student records</span>
              <i />
              <span>Fee tracking</span>
              <i />
              <span>Attendance</span>
            </div>
          </div>
        </section>

        <section className="marketing-proof" id="principles" data-motion="chapter">
          <div data-motion="chapter-item">
            <GraduationCap size={18} strokeWidth={1.85} aria-hidden="true" />
            <p>Clear student records</p>
          </div>
          <div data-motion="chapter-item">
            <Wallet size={18} strokeWidth={1.85} aria-hidden="true" />
            <p>Traceable fee operations</p>
          </div>
          <div data-motion="chapter-item">
            <CalendarCheck2 size={18} strokeWidth={1.85} aria-hidden="true" />
            <p>Accountable attendance</p>
          </div>
          <div data-motion="chapter-item">
            <ShieldCheck size={18} strokeWidth={1.85} aria-hidden="true" />
            <p>Role-based governance</p>
          </div>
        </section>

        <section
          className="day-in-sync"
          data-motion="chapter"
          aria-labelledby="day-in-sync-heading"
        >
          <div className="day-in-sync-intro" data-motion="chapter-item">
            <span className="section-kicker">THE DAY, WITHOUT THE DISCONNECT</span>
            <h2 id="day-in-sync-heading">
              From the first bell to the last update, <em>stay in sync.</em>
            </h2>
            <p>
              School operations are a chain of small, important moments. Schoovanta gives each one a
              clear place to happen.
            </p>
          </div>
          <div className="day-flow" aria-label="A school day in three stages">
            <article className="day-flow-card" data-motion="chapter-item">
              <div className="day-flow-top">
                <span>01 / PREPARE</span>
                <Clock3 size={18} strokeWidth={1.8} aria-hidden="true" />
              </div>
              <div className="day-flow-art day-flow-art-register">
                <span className="day-flow-paper-line" />
                <span className="day-flow-paper-line" />
                <span className="day-flow-paper-line short" />
                <i>
                  <CheckCircle2 size={15} />
                </i>
              </div>
              <h3>Start with a clear register.</h3>
              <p>
                Keep student details, class placements and guardian information organised for the
                session.
              </p>
            </article>
            <article className="day-flow-card day-flow-card-featured" data-motion="chapter-item">
              <div className="day-flow-top">
                <span>02 / KEEP MOVING</span>
                <ClipboardCheck size={18} strokeWidth={1.8} aria-hidden="true" />
              </div>
              <div className="day-flow-art day-flow-art-attendance">
                <div>
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                <strong>Daily attendance</strong>
                <small>Class register · Updated</small>
              </div>
              <h3>Make daily work visible.</h3>
              <p>
                Teachers submit attendance while school leaders can follow what has been completed.
              </p>
            </article>
            <article className="day-flow-card" data-motion="chapter-item">
              <div className="day-flow-top">
                <span>03 / CLOSE THE LOOP</span>
                <BookOpenCheck size={18} strokeWidth={1.8} aria-hidden="true" />
              </div>
              <div className="day-flow-art day-flow-art-ledger">
                <span>Fee ledger</span>
                <strong>₹ 12,400</strong>
                <small>Recorded by school office</small>
                <i>
                  <CheckCircle2 size={14} /> Reconciled
                </i>
              </div>
              <h3>Finish with a reliable record.</h3>
              <p>
                Record school-confirmed fee payments and keep the financial picture easy to follow.
              </p>
            </article>
          </div>
        </section>

        <section className="marketing-section" id="platform" data-motion="chapter">
          <div className="section-intro" data-motion="chapter-item">
            <span className="section-kicker">THE SCHOOVANTA APPROACH</span>
            <h2>
              Less scattered work.
              <br />
              <em>More room to lead.</em>
            </h2>
            <p>
              Student information, fee records and attendance belong in the same picture. Give your
              team a practical workspace that keeps the important details close and the next step
              clear.
            </p>
          </div>
          <div className="feature-grid-architectural">
            {features.map((feature, index) => {
              const Icon = feature.icon;
              return (
                <article
                  className={`feature-card${index === 0 ? ' feature-card-lead' : ''}`}
                  key={feature.id}
                  data-motion="chapter-item"
                >
                  <div className="feature-card-top">
                    <span className="feature-icon-box">
                      <Icon size={20} strokeWidth={1.85} aria-hidden="true" />
                    </span>
                    <Users
                      size={15}
                      strokeWidth={1.6}
                      className="feature-subtle-mark"
                      aria-hidden="true"
                    />
                  </div>
                  <div>
                    <h3>{feature.title}</h3>
                    <p>{feature.description}</p>
                  </div>
                  <ul className="feature-highlights">
                    {feature.highlights.map((item) => (
                      <li key={item}>
                        <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        </section>

        <section className="role-section" data-motion="chapter" aria-labelledby="role-heading">
          <div className="role-section-heading" data-motion="chapter-item">
            <span className="section-kicker">ONE SCHOOL, SHARED CONTEXT</span>
            <h2 id="role-heading">
              Everyone sees what they need. <em>Nothing outside their role.</em>
            </h2>
            <p>
              Different responsibilities, one connected school workspace. Each role gets a focused
              view of its work, with access shaped by responsibility.
            </p>
          </div>
          <div className="role-orbit" data-motion="chapter-item">
            <div className="role-orbit-core">
              <SchoovantaMark className="role-orbit-mark" />
              <strong>One school</strong>
              <span>One connected record</span>
            </div>
            <article className="role-chip role-chip-owner">
              <span>01</span>
              <strong>School Owner</strong>
              <small>Institution-wide oversight</small>
            </article>
            <article className="role-chip role-chip-principal">
              <span>02</span>
              <strong>Principal</strong>
              <small>Academic coordination</small>
            </article>
            <article className="role-chip role-chip-admin">
              <span>03</span>
              <strong>Administrator</strong>
              <small>Daily school operations</small>
            </article>
            <article className="role-chip role-chip-accountant">
              <span>04</span>
              <strong>Accountant</strong>
              <small>Fee records &amp; receipts</small>
            </article>
            <article className="role-chip role-chip-teacher">
              <span>05</span>
              <strong>Teacher</strong>
              <small>Assigned class registers</small>
            </article>
          </div>
        </section>

        <section
          className="home-trust-section"
          data-motion="chapter"
          aria-labelledby="home-trust-heading"
        >
          <div className="home-trust-intro" data-motion="chapter-item">
            <span className="section-kicker">BUILT AROUND REAL SCHOOL ROUTINES</span>
            <h2 id="home-trust-heading">
              Clarity in the details. <em>Confidence in the routine.</em>
            </h2>
            <p>
              Good school software should make everyday responsibilities easier to understand—not
              add another layer of confusion.
            </p>
          </div>
          <div className="home-trust-grid">
            <article className="home-trust-card" data-motion="trust-card">
              <span className="home-trust-number">01</span>
              <ShieldCheck size={21} strokeWidth={1.8} aria-hidden="true" />
              <h3>Access follows responsibility.</h3>
              <p>
                School roles work within defined permissions, so staff can focus on the records and
                tasks relevant to their responsibilities.
              </p>
            </article>
            <article className="home-trust-card" data-motion="trust-card">
              <span className="home-trust-number">02</span>
              <Wallet size={21} strokeWidth={1.8} aria-hidden="true" />
              <h3>Fee records stay transparent.</h3>
              <p>
                Record payments after the school confirms they have been received. Schoovanta keeps
                the fee picture organised; it is not a payment gateway.
              </p>
            </article>
            <article className="home-trust-card" data-motion="trust-card">
              <span className="home-trust-number">03</span>
              <GraduationCap size={21} strokeWidth={1.8} aria-hidden="true" />
              <h3>Student records keep their context.</h3>
              <p>
                Organise student profiles around academic sessions, enrolments and class placements
                instead of relying on scattered lists.
              </p>
            </article>
          </div>
        </section>

        <section
          className="home-faq-section"
          data-motion="chapter"
          aria-labelledby="home-faq-heading"
        >
          <div className="home-faq-intro" data-motion="chapter-item">
            <span className="section-kicker">A FEW THINGS WORTH KNOWING</span>
            <h2 id="home-faq-heading">Before you bring your school on board.</h2>
            <p>
              Clear answers to the practical questions school teams may have before getting started.
            </p>
          </div>
          <FaqAccordion
            className="home-faq-list"
            data-motion="faq-list"
            items={homeFaqs}
            motionTarget="home"
          />
        </section>

        <section className="marketing-cta" data-motion="chapter">
          <div data-motion="chapter-item">
            <h2>
              Make space for
              <br />
              <em>what matters.</em>
            </h2>
            <p>
              Bring your school&apos;s everyday operations into one clear, dependable workspace.
              Start with a school registration request.
            </p>
          </div>
          <div className="hero-actions" data-motion="chapter-item">
            <Link href="/login" className="hero-primary">
              Go to school sign in <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
            </Link>
            <Link
              href="/register-school"
              className="hero-secondary hero-register-cta"
              onPointerMove={handleMagneticMove}
              onPointerLeave={resetMagnetic}
              onPointerCancel={resetMagnetic}
            >
              <span className="hero-register-label">Register your school</span>
              <span className="hero-register-arrow" aria-hidden="true">
                <ArrowUpRight size={16} strokeWidth={2} />
              </span>
            </Link>
          </div>
        </section>
      </main>
    </MarketingShell>
  );
}
