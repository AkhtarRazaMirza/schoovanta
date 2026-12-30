import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { FaqAccordion } from '../components/faq-accordion';
import { MarketingShell } from '../components/marketing-shell';
import { PricingCalculator } from './pricing-calculator';
import { PricingExperience } from './pricing-motion';
import { PricingPlans } from './pricing-plans';
import styles from './pricing.module.css';

export const metadata: Metadata = {
  title: 'Pricing | Schoovanta',
  description:
    'Simple per-student pricing for Schoovanta: ₹12 per student per month or ₹50 per student per year with approximately 65.3% annual savings.',
};

const comparisonRows = [
  {
    feature: 'Proposed rate',
    monthly: '₹12 / student / month',
    yearly: '₹50 / student / year',
    isIncludedFlag: false,
  },
  {
    feature: 'Annualized per-student cost',
    monthly: '₹144 / student / year (₹12 × 12)',
    yearly: '₹50 / student / year (Save ₹94 / ~65.3%)',
    isIncludedFlag: false,
  },
  {
    feature: 'Billing frequency',
    monthly: 'Monthly',
    yearly: 'Yearly',
    isIncludedFlag: false,
  },
  {
    feature: 'Student directory, profiles & guardian verification',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'Academic sessions, classes & optional sections',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'Session enrolments, promotions, transfers & withdrawals',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'Staged CSV student import & reconciliation report',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'Daily class attendance & monthly reports',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'Fee categories, charges & school-confirmed payments',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'Staff directory, invitations & teacher assignments',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'Role-scoped dashboards & permission boundaries',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
  {
    feature: 'School profile, working days & holiday calendar',
    monthly: 'Included',
    yearly: 'Included',
    isIncludedFlag: true,
  },
] as const;

const faqs = [
  {
    question: 'How is Schoovanta pricing calculated?',
    answer:
      'Pricing is based on per-student rates across two proposed billing options: ₹12 per student per month on monthly billing, or ₹50 per student per year on yearly billing. Both options include the same V1 school-operations workspace.',
  },
  {
    question: 'What is the difference between monthly and yearly billing?',
    answer:
      'Only the billing frequency and per-student rate differ. Monthly billing is proposed at ₹12 per student per month with flexible monthly payment duration, while yearly billing is proposed at ₹50 per student per year. Feature availability is identical in both plans.',
  },
  {
    question: 'How much can my school save with yearly billing?',
    answer:
      'Twelve months of monthly billing equals ₹144 per student per year (₹12 × 12). Yearly billing is ₹50 per student per year—an annual saving of ₹94 per student per year, or approximately 65.3%.',
  },
  {
    question: 'Can our school change its billing frequency?',
    answer:
      'Billing-change terms are not finalized on the public website. Please contact the Schoovanta team to confirm the applicable terms for switching between monthly and yearly billing.',
  },
  {
    question: 'How are student numbers calculated?',
    answer:
      'Exact student-count rules—such as how mid-cycle admissions or withdrawals are counted—are confirmed during onboarding. Please contact the Schoovanta team to confirm the applicable terms for your institution.',
  },
  {
    question: 'Are staff accounts included?',
    answer:
      'Pricing is structured per student rather than per staff seat, with role-scoped access for School Owner, Principal, School Administrator, Accountant, and Teacher accounts. Please contact the Schoovanta team to confirm the applicable terms for your school.',
  },
  {
    question: 'Are taxes or additional charges applicable?',
    answer:
      'The ₹12/student/month and ₹50/student/year amounts are proposed base rates. Any applicable taxes or additional charges are not listed here—please contact the Schoovanta team to confirm the applicable terms.',
  },
  {
    question: 'How can our school get started?',
    answer:
      'Submit a registration request through the Register your school page with your school details. Requests are reviewed before a workspace is provisioned—please contact the Schoovanta team to confirm setup scope and applicable terms.',
  },
] as const;

export default function PricingPage() {
  return (
    <MarketingShell>
      <PricingExperience>
        <div className={styles.pricingPage}>
          {/* Section A: Pricing Hero */}
          <section className={styles.hero} aria-labelledby="pricing-heading">
            <div className={styles.heroCopy}>
              <span className={styles.kicker} data-pricing-motion="hero">
                TRANSPARENT PER-STUDENT PRICING
              </span>
              <h1 id="pricing-heading" className={styles.heroTitle} data-pricing-motion="hero">
                Simple pricing. <em>A better way to run your school.</em>
              </h1>
              <p className={styles.heroLead} data-pricing-motion="hero">
                Everything your school needs to manage everyday operations, with straightforward
                per-student pricing. Choose flexible monthly billing or save with yearly
                billing—both give your team the full Schoovanta V1 workspace.
              </p>
            </div>

            <aside
              className={styles.heroSummaryCard}
              aria-label="Proposed billing options summary"
              data-pricing-motion="hero"
            >
              <span className={styles.heroSummaryLabel}>Two proposed billing options</span>
              <div className={styles.heroSummaryGrid}>
                <div className={styles.heroSummaryItem}>
                  <span>Monthly billing</span>
                  <strong>₹12</strong>
                  <small>Per student / month</small>
                </div>
                <div className={styles.heroSummaryItem}>
                  <span>Yearly billing</span>
                  <strong>₹50</strong>
                  <small>Per student / year</small>
                </div>
              </div>
              <p className={styles.heroSummaryFoot}>
                Save ₹94 per student/year (~65.3%) with yearly billing compared to ₹144/year
                monthly.
              </p>
            </aside>
          </section>

          {/* Section B: Pricing Plans */}
          <PricingPlans />

          {/* Section C: Interactive Pricing Calculator */}
          <PricingCalculator />

          {/* Section D: Feature Comparison */}
          <section className={styles.section} aria-labelledby="pricing-comparison-heading">
            <div className={styles.sectionHead}>
              <div className={styles.sectionHeadText}>
                <span className={styles.kicker}>PLAN COMPARISON</span>
                <h2 id="pricing-comparison-heading">Same capabilities across both plans.</h2>
                <p>
                  Monthly and yearly billing differ only in rate and billing frequency—every
                  implemented V1 workflow is included in both.
                </p>
              </div>
            </div>

            <div className={styles.comparisonCard} data-pricing-motion="comparison">
              <table className={styles.comparisonTable}>
                <thead>
                  <tr>
                    <th scope="col">Capability</th>
                    <th scope="col">Monthly plan</th>
                    <th scope="col">Yearly plan</th>
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map((row) => (
                    <tr key={row.feature}>
                      <th scope="row">{row.feature}</th>
                      <td data-plan-label="Monthly plan">
                        {row.isIncludedFlag ? (
                          <span className={styles.includedCell}>
                            <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
                            <span>{row.monthly}</span>
                          </span>
                        ) : (
                          row.monthly
                        )}
                      </td>
                      <td data-plan-label="Yearly plan">
                        {row.isIncludedFlag ? (
                          <span className={styles.includedCell}>
                            <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
                            <span>{row.yearly}</span>
                          </span>
                        ) : (
                          row.yearly
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={styles.comparisonCaption}>
              Features shown reflect implemented Schoovanta V1 workflows. Schoovanta records
              school-confirmed fee payments and does not operate as an online payment gateway.
            </p>
          </section>

          {/* Section E: Frequently Asked Questions */}
          <section className={styles.section} aria-labelledby="pricing-faq-heading">
            <div className={styles.faqLayout}>
              <div className={styles.faqIntro}>
                <span className={styles.kicker}>PRICING QUESTIONS</span>
                <h2 id="pricing-faq-heading">Clear answers before you decide.</h2>
                <p>
                  Practical details on how the proposed per-student rates work. Where a commercial
                  policy is not yet finalized, our team confirms terms directly with your school.
                </p>
              </div>

              <FaqAccordion items={faqs} motionTarget="pricing" />
            </div>
          </section>

          {/* Section F: Final CTA */}
          <section
            className={styles.closingCtaWrap}
            aria-labelledby="pricing-cta-heading"
            data-pricing-motion="cta"
          >
            <div className={`marketing-cta ${styles.closingCta}`}>
              <div>
                <h2 id="pricing-cta-heading">Give your school a clearer way forward.</h2>
                <p>
                  Bring student records, attendance, fee tracking and staff responsibilities
                  together in one connected workspace.
                </p>
              </div>
              <div className="hero-actions">
                <Link className="hero-primary" href="/register-school">
                  <span>Register your school</span>
                  <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </section>
        </div>
      </PricingExperience>
    </MarketingShell>
  );
}
