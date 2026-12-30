'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { prefersReducedMotion } from '../lib/motion';

let howScrollTriggerRegistered = false;

function ensureHowScrollTrigger() {
  if (typeof window === 'undefined') return;
  if (!howScrollTriggerRegistered) {
    gsap.registerPlugin(ScrollTrigger);
    howScrollTriggerRegistered = true;
  }
}

type HowItWorksExperienceProps = {
  children: ReactNode;
  railActiveClass: string;
};

/**
 * Isolates GSAP entrance, ScrollTrigger stage progress tracking, and section
 * reveals for `/how-it-works` while keeping page.tsx as a Server Component.
 */
export function HowItWorksExperience({ children, railActiveClass }: HowItWorksExperienceProps) {
  const rootRef = useRef<HTMLElement>(null);
  const [activeStageIndex, setActiveStageIndex] = useState(0);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const railLinks = Array.from(root.querySelectorAll<HTMLElement>('[data-how-rail-index]'));
    railLinks.forEach((link, idx) => {
      const isActive = idx === activeStageIndex;
      link.classList.toggle(railActiveClass, isActive);
      link.dataset.active = isActive ? 'true' : 'false';
    });
  }, [activeStageIndex, railActiveClass]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    ensureHowScrollTrigger();

    const ctx = gsap.context(() => {
      const heroItems = root.querySelectorAll<HTMLElement>('[data-how-motion="hero"]');
      const heroVisual = root.querySelector<HTMLElement>('[data-how-motion="hero-visual"]');
      const heroNodes = root.querySelectorAll<HTMLElement>('[data-how-motion="hero-node"]');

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
      if (heroVisual) {
        heroTl.from(
          heroVisual,
          {
            opacity: 0,
            y: 18,
            scale: 0.98,
            duration: 0.58,
            clearProps: 'transform,opacity',
          },
          '-=0.38',
        );
      }
      if (heroNodes.length > 0) {
        heroTl.from(
          heroNodes,
          {
            opacity: 0,
            y: 10,
            duration: 0.38,
            stagger: 0.06,
            clearProps: 'transform,opacity',
          },
          '-=0.3',
        );
      }

      const stageCards = root.querySelectorAll<HTMLElement>('[data-how-motion="stage"]');
      const progressBar = root.querySelector<HTMLElement>('[data-how-motion="rail-bar"]');

      if (stageCards.length > 0 && progressBar) {
        gsap.set(progressBar, { scaleX: 0.2 });
      }

      stageCards.forEach((stage, idx) => {
        const mockRows = stage.querySelectorAll<HTMLElement>('[data-how-motion="mock-row"]');
        const stageTl = gsap.timeline({
          scrollTrigger: {
            trigger: stage,
            start: 'top 84%',
            once: true,
          },
        });

        stageTl.from(stage, {
          opacity: 0,
          y: 20,
          duration: 0.5,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });

        if (mockRows.length > 0) {
          stageTl.from(
            mockRows,
            {
              opacity: 0,
              y: 10,
              duration: 0.34,
              stagger: 0.05,
              ease: 'power2.out',
              clearProps: 'transform,opacity',
            },
            '-=0.25',
          );
        }

        ScrollTrigger.create({
          trigger: stage,
          start: 'top 52%',
          end: 'bottom 48%',
          onEnter: () => {
            setActiveStageIndex(idx);
            if (progressBar) {
              gsap.to(progressBar, {
                scaleX: (idx + 1) / stageCards.length,
                duration: 0.35,
                ease: 'power2.out',
              });
            }
          },
          onEnterBack: () => {
            setActiveStageIndex(idx);
            if (progressBar) {
              gsap.to(progressBar, {
                scaleX: (idx + 1) / stageCards.length,
                duration: 0.35,
                ease: 'power2.out',
              });
            }
          },
        });
      });

      const moduleCards = root.querySelectorAll<HTMLElement>('[data-how-motion="module"]');
      if (moduleCards.length > 0) {
        gsap.from(moduleCards, {
          opacity: 0,
          y: 16,
          duration: 0.44,
          stagger: 0.045,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: moduleCards[0].parentElement ?? moduleCards[0],
            start: 'top 88%',
            once: true,
          },
        });
      }

      const timelineCards = root.querySelectorAll<HTMLElement>('[data-how-motion="timeline"]');
      if (timelineCards.length > 0) {
        gsap.from(timelineCards, {
          opacity: 0,
          y: 18,
          duration: 0.48,
          stagger: 0.08,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: timelineCards[0].parentElement ?? timelineCards[0],
            start: 'top 88%',
            once: true,
          },
        });
      }

      const faqItems = root.querySelectorAll<HTMLElement>('[data-how-motion="faq"]');
      if (faqItems.length > 0) {
        gsap.from(faqItems, {
          opacity: 0,
          y: 12,
          duration: 0.42,
          stagger: 0.055,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: faqItems[0].parentElement ?? faqItems[0],
            start: 'top 90%',
            once: true,
          },
        });
      }

      const cta = root.querySelector<HTMLElement>('[data-how-motion="cta"]');
      if (cta) {
        gsap.from(cta, {
          opacity: 0,
          y: 18,
          duration: 0.5,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: cta,
            start: 'top 95%',
            once: true,
          },
        });
      }
    }, root);

    return () => ctx.revert();
  }, []);

  return (
    <main ref={rootRef} className="how-it-works-root">
      {children}
    </main>
  );
}
