import Link from 'next/link';
import { SchoovantaMark } from './components/schoovanta-mark';
import { ThemeToggle } from './components/theme-toggle';

const features = [
  {
    number: '01',
    title: 'Student records',
    description:
      'Keep admissions, class placement and guardian contacts organized in one dependable student register.',
    mark: '↗',
  },
  {
    number: '02',
    title: 'Fee operations',
    description:
      'Set fee plans, record payments confirmed by the school and review outstanding balances in one clear register.',
    mark: '₹',
  },
  {
    number: '03',
    title: 'Daily attendance',
    description:
      'Give teachers a focused class register and keep submitted attendance accountable and traceable.',
    mark: '◷',
  },
];

const steps = [
  {
    number: '01',
    title: 'Bring your school together',
    description:
      'Set up your school workspace, academic session, classes and the people who need access.',
  },
  {
    number: '02',
    title: 'Keep everyday work clear',
    description:
      'Manage student information, record school-received payments and complete daily attendance.',
  },
  {
    number: '03',
    title: 'Stay in control',
    description:
      'Use role-based access, clear histories and structured records to support responsible decisions.',
  },
];

export default function HomePage() {
  return (
    <main className="marketing-page">
      <div className="marketing-glow marketing-glow-one" aria-hidden="true" />
      <div className="marketing-glow marketing-glow-two" aria-hidden="true" />
      <header className="marketing-nav-wrap">
        <nav className="marketing-nav" aria-label="Main navigation">
          <Link className="brand" href="/" aria-label="Schoovanta home">
            <SchoovantaMark className="brand-mark" />
            <span>Schoovanta</span>
          </Link>
          <div className="marketing-nav-links">
            <a href="#platform">Platform</a>
            <a href="#how-it-works">How it works</a>
            <a href="#principles">Our approach</a>
          </div>
          <div className="marketing-nav-actions">
            <ThemeToggle className="marketing-theme-toggle" />
            <Link className="nav-login" href="/login">
              Sign in
            </Link>
            <Link className="nav-login" href="/register-school">
              Register your school
            </Link>
            <Link className="nav-cta" href="/register-school">
              Register your school <span>↗</span>
            </Link>
          </div>
        </nav>
      </header>

      <section className="marketing-hero">
        <div className="hero-copy">
          <p className="marketing-eyebrow">
            <span className="status-dot" /> SCHOOL OPERATIONS, MADE CLEARER
          </p>
          <h1>
            Give your school
            <br />
            room to <em>flourish.</em>
          </h1>
          <p className="hero-description">
            A calmer way to manage student records, school fees and daily attendance — together in
            one thoughtful workspace.
          </p>
          <div className="hero-actions">
            <Link className="hero-primary" href="/login">
              Sign in to your school <span>↗</span>
            </Link>
            <a className="hero-secondary" href="#platform">
              Explore the platform <span>↓</span>
            </a>
          </div>
          <div className="hero-trust">
            <span className="trust-icon">✳</span>
            <span>Designed around the everyday work of independent schools.</span>
          </div>
        </div>

        <div className="hero-visual" aria-label="Illustration of a school operations dashboard">
          <div className="visual-orbit visual-orbit-a" />
          <div className="visual-orbit visual-orbit-b" />
          <div className="preview-window">
            <div className="preview-topbar">
              <div className="preview-brand">
                <SchoovantaMark className="preview-mark" />
                <strong>Schoovanta</strong>
              </div>
              <span className="preview-workspace">
                SCHOOL WORKSPACE <i />
              </span>
            </div>
            <div className="preview-content">
              <div className="preview-heading">
                <div>
                  <span className="preview-kicker">MONDAY · SCHOOL OVERVIEW</span>
                  <h2>A good day to begin.</h2>
                  <p>Your school at a glance.</p>
                </div>
                <span className="preview-date">2026 – 27</span>
              </div>
              <div className="preview-stats">
                <article>
                  <span>STUDENTS</span>
                  <strong>—</strong>
                  <small>Student register</small>
                </article>
                <article>
                  <span>FEE RECORDS</span>
                  <strong>—</strong>
                  <small>Financial overview</small>
                </article>
                <article>
                  <span>ATTENDANCE</span>
                  <strong>—</strong>
                  <small>Daily register</small>
                </article>
              </div>
              <div className="preview-lower">
                <div className="preview-chart">
                  <div className="preview-section-title">
                    <strong>School operations</strong>
                    <span>Workspace modules</span>
                  </div>
                  <div className="preview-bars">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </div>
                  <div className="preview-chart-labels">
                    <span>MON</span>
                    <span>WED</span>
                    <span>FRI</span>
                    <span>SUN</span>
                  </div>
                </div>
                <div className="preview-activity">
                  <strong>Workspace health</strong>
                  <div>
                    <i /> Secure access
                  </div>
                  <div>
                    <i /> Role permissions
                  </div>
                  <div>
                    <i /> Activity history
                  </div>
                </div>
              </div>
            </div>
            <div className="preview-foot">
              <span>
                <i /> A focused school workspace
              </span>
              <span>Thoughtfully organized</span>
            </div>
          </div>
          <div className="visual-note visual-note-top">
            <span>✳</span>
            <div>
              <strong>One clear workspace</strong>
              <small>Less scattered administration</small>
            </div>
          </div>
          <div className="visual-note visual-note-bottom">
            <span className="note-check">✓</span>
            <div>
              <strong>Access with purpose</strong>
              <small>Roles for every school team</small>
            </div>
          </div>
        </div>
      </section>

      <section className="marketing-proof" id="principles">
        <div>
          <span className="proof-number">01</span>
          <p>Clear student records</p>
        </div>
        <div>
          <span className="proof-number">02</span>
          <p>Traceable fee operations</p>
        </div>
        <div>
          <span className="proof-number">03</span>
          <p>Accountable attendance</p>
        </div>
        <div>
          <span className="proof-number">04</span>
          <p>Role-based access</p>
        </div>
      </section>

      <section className="marketing-section" id="platform">
        <div className="section-intro">
          <p className="marketing-eyebrow">THE ESSENTIALS, IN ONE PLACE</p>
          <h2>
            School work should
            <br />
            feel <em>more manageable.</em>
          </h2>
          <p>
            Bring the daily essentials into a connected workspace, without turning school
            administration into another complicated task.
          </p>
        </div>
        <div className="feature-grid">
          {features.map((feature) => (
            <article className="feature-card" key={feature.number}>
              <div className="feature-card-top">
                <span>{feature.number}</span>
                <i>{feature.mark}</i>
              </div>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
              <span className="feature-rule" />
            </article>
          ))}
        </div>
      </section>

      <section className="how-section" id="how-it-works">
        <div className="how-heading">
          <p className="marketing-eyebrow">A SIMPLE WAY FORWARD</p>
          <h2>
            From busywork to
            <br />
            <em>better rhythm.</em>
          </h2>
        </div>
        <div className="how-steps">
          {steps.map((step) => (
            <article key={step.number}>
              <span>{step.number}</span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="marketing-cta">
        <div>
          <p className="marketing-eyebrow">YOUR SCHOOL, YOUR WORKSPACE</p>
          <h2>
            Make space for
            <br />
            <em>what matters.</em>
          </h2>
          <p>Sign in with the account provided by your school administrator.</p>
        </div>
        <Link href="/login" className="hero-primary">
          Go to school sign in <span>↗</span>
        </Link>
      </section>

      <footer className="marketing-footer">
        <Link className="brand" href="/">
          <SchoovantaMark className="brand-mark" />
          <span>Schoovanta</span>
        </Link>
        <p>School operations, made clearer.</p>
        <div>
          <a href="#platform">Platform</a>
          <Link href="/login">Sign in</Link>
        </div>
        <small>© {new Date().getFullYear()} Schoovanta. All rights reserved.</small>
      </footer>
    </main>
  );
}
