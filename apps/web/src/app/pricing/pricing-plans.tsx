'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import gsap from 'gsap';
import { ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { prefersReducedMotion } from '../lib/motion';
import styles from './pricing.module.css';

export const V1_INCLUDED_FEATURES = [
  'Student directory, admissions & guardian verification',
  'Academic session & class/section enrolment management',
  'Daily class/section attendance & monthly summaries',
  'School fee categories, charges & confirmed payment tracking',
  'Staff directory, invitations & teacher class assignments',
  'Role-based access across five school roles',
  'Role-scoped school overview dashboards',
] as const;

type BillingDisplay = 'rate' | 'annualized';

const MONTHLY_RATE_INR = 12;
const MONTHLY_ANNUAL_EQUIVALENT_INR = 144; // ₹12 × 12
const YEARLY_RATE_INR = 50;
const ANNUAL_SAVING_PER_STUDENT_INR = 94; // ₹144 − ₹50

function formatInr(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function PricingPlans() {
  const [displayMode, setDisplayMode] = useState<BillingDisplay>('rate');
  const monthlyPriceRef = useRef<HTMLElement>(null);
  const numRef = useRef({ monthly: MONTHLY_RATE_INR });
  const targetMonthly = displayMode === 'rate' ? MONTHLY_RATE_INR : MONTHLY_ANNUAL_EQUIVALENT_INR;

  useEffect(() => {
    const el = monthlyPriceRef.current;
    if (!el || prefersReducedMotion()) {
      numRef.current.monthly = targetMonthly;
      if (el) el.textContent = formatInr(targetMonthly);
      return;
    }

    const tween = gsap.to(numRef.current, {
      monthly: targetMonthly,
      duration: 0.32,
      ease: 'power2.out',
      onUpdate: () => {
        if (monthlyPriceRef.current) {
          monthlyPriceRef.current.textContent = formatInr(Math.round(numRef.current.monthly));
        }
      },
    });

    return () => {
      tween.kill();
    };
  }, [targetMonthly]);

  return (
    <section className={styles.section} aria-labelledby="pricing-plans-heading">
      <div className={styles.sectionHead}>
        <div className={styles.sectionHeadText}>
          <span className={styles.kicker}>PROPOSED PLANS</span>
          <h2 id="pricing-plans-heading">Two billing options. Same school workspace.</h2>
          <p>
            Every core V1 capability is included under both plans. Choose only between monthly
            flexibility and yearly billing savings.
          </p>
        </div>
        <div
          className={styles.billingToggle}
          role="group"
          aria-label="Choose price comparison view"
        >
          <button
            type="button"
            className={`${styles.billingToggleBtn} ${displayMode === 'rate' ? styles.billingToggleBtnActive : ''}`}
            aria-pressed={displayMode === 'rate'}
            onClick={() => setDisplayMode('rate')}
          >
            Per billing cycle
          </button>
          <button
            type="button"
            className={`${styles.billingToggleBtn} ${displayMode === 'annualized' ? styles.billingToggleBtnActive : ''}`}
            aria-pressed={displayMode === 'annualized'}
            onClick={() => setDisplayMode('annualized')}
          >
            12-month comparison
          </button>
        </div>
      </div>

      <div className={styles.plansGrid}>
        <article className={styles.planCard} data-pricing-motion="plan-card">
          <div>
            <div className={styles.planHeader}>
              <div>
                <h3 className={styles.planName}>Monthly plan</h3>
                <p className={styles.planTagline}>Flexible month-to-month billing frequency</p>
              </div>
              <span className={styles.cadencePill}>Monthly billing</span>
            </div>

            <div className={styles.priceBlock}>
              <div className={styles.priceRow}>
                <strong ref={monthlyPriceRef} className={styles.priceAmount}>
                  {formatInr(targetMonthly)}
                </strong>
                <span className={styles.priceUnit}>
                  {displayMode === 'rate' ? 'per student / month' : 'per student / year (₹12 × 12)'}
                </span>
              </div>
              <p className={styles.priceSubnote}>
                {displayMode === 'rate'
                  ? 'Annual equivalent: ₹144 per student / year (₹12 × 12 months).'
                  : 'Billed at ₹12 per student each month across 12 months.'}
              </p>
            </div>

            <ul className={styles.featureList} aria-label="Monthly plan included features">
              {V1_INCLUDED_FEATURES.map((feature) => (
                <li key={feature}>
                  <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>

          <Link className={styles.planCtaSecondary} href="/register-school">
            <span>Register your school</span>
            <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
          </Link>
        </article>

        <article
          className={`${styles.planCard} ${styles.planCardFeatured}`}
          data-pricing-motion="plan-card"
        >
          <div data-pricing-motion="plan-featured">
            <div className={styles.planHeader}>
              <div>
                <h3 className={styles.planName}>Yearly plan</h3>
                <p className={styles.planTagline}>Annual billing for predictable school budgets</p>
              </div>
              <span className={styles.bestValuePill}>Best value</span>
            </div>

            <div className={styles.priceBlock}>
              <div className={styles.priceRow}>
                <strong className={styles.priceAmount}>{formatInr(YEARLY_RATE_INR)}</strong>
                <span className={styles.priceUnit}>per student / year</span>
              </div>
              <p className={styles.priceSubnote}>
                Compared with ₹144/student/year on monthly billing (₹12 × 12).
              </p>
              <div className={styles.savingsCallout}>
                <span>
                  Save {formatInr(ANNUAL_SAVING_PER_STUDENT_INR)}/student/year (~65.3% vs monthly)
                </span>
              </div>
            </div>

            <ul className={styles.featureList} aria-label="Yearly plan included features">
              {V1_INCLUDED_FEATURES.map((feature) => (
                <li key={feature}>
                  <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>

          <Link className={styles.planCtaPrimary} href="/register-school">
            <span>Register your school</span>
            <ArrowUpRight size={16} strokeWidth={2} aria-hidden="true" />
          </Link>
        </article>
      </div>

      <p className={styles.plansDisclaimer}>
        Proposed pricing rates only. Submitting a school registration request does not initiate
        checkout or billing; please contact the Schoovanta team to confirm applicable terms.
      </p>
    </section>
  );
}
