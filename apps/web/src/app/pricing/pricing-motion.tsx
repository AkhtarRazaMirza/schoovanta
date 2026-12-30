'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { prefersReducedMotion } from '../lib/motion';

let pricingScrollTriggerRegistered = false;

function ensurePricingScrollTrigger() {
  if (typeof window === 'undefined') return;
  if (!pricingScrollTriggerRegistered) {
    gsap.registerPlugin(ScrollTrigger);
    pricingScrollTriggerRegistered = true;
  }
}

/**
 * Isolates GSAP entrance and ScrollTrigger choreography for `/pricing`
 * so the route entry page can remain a Server Component.
 */
export function PricingExperience({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    ensurePricingScrollTrigger();

    const ctx = gsap.context(() => {
      const heroItems = root.querySelectorAll<HTMLElement>('[data-pricing-motion="hero"]');
      const planCards = root.querySelectorAll<HTMLElement>('[data-pricing-motion="plan-card"]');
      const featuredCard = root.querySelector<HTMLElement>('[data-pricing-motion="plan-featured"]');

      const heroTl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      if (heroItems.length > 0) {
        heroTl.from(heroItems, {
          opacity: 0,
          y: 16,
          duration: 0.56,
          stagger: 0.08,
          clearProps: 'transform,opacity',
        });
      }

      if (planCards.length > 0) {
        heroTl.from(
          planCards,
          {
            opacity: 0,
            y: 18,
            duration: 0.5,
            stagger: 0.1,
            clearProps: 'transform,opacity',
          },
          '-=0.28',
        );
      }

      if (featuredCard) {
        heroTl.fromTo(
          featuredCard,
          { scale: 0.992 },
          {
            scale: 1,
            duration: 0.42,
            ease: 'power2.out',
            clearProps: 'transform',
          },
          '-=0.3',
        );
      }

      const calcBlock = root.querySelector<HTMLElement>('[data-pricing-motion="calculator"]');
      if (calcBlock) {
        gsap.from(calcBlock, {
          opacity: 0,
          y: 20,
          duration: 0.52,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: calcBlock,
            start: 'top 86%',
            once: true,
          },
        });
      }

      const comparisonBlock = root.querySelector<HTMLElement>('[data-pricing-motion="comparison"]');
      if (comparisonBlock) {
        gsap.from(comparisonBlock, {
          opacity: 0,
          y: 20,
          duration: 0.52,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: comparisonBlock,
            start: 'top 92%',
            once: true,
          },
        });
      }

      const faqItems = root.querySelectorAll<HTMLElement>('[data-pricing-motion="faq-item"]');
      if (faqItems.length > 0) {
        gsap.from(faqItems, {
          opacity: 0,
          y: 14,
          duration: 0.45,
          stagger: 0.06,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: faqItems[0].parentElement ?? faqItems[0],
            start: 'top 92%',
            once: true,
          },
        });
      }

      const closingCta = root.querySelector<HTMLElement>('[data-pricing-motion="cta"]');
      if (closingCta) {
        gsap.from(closingCta, {
          opacity: 0,
          y: 18,
          duration: 0.52,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: closingCta,
            start: 'top 96%',
            once: true,
          },
        });
      }
    }, root);

    return () => ctx.revert();
  }, []);

  return (
    <main ref={rootRef} className="pricing-page-root">
      {children}
    </main>
  );
}
