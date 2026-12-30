'use client';

import { memo, useEffect, useId, useRef, useState } from 'react';
import gsap from 'gsap';
import { prefersReducedMotion } from '../lib/motion';
import styles from './faq-accordion.module.css';

export interface FaqAccordionItemData {
  readonly question: string;
  readonly answer: string;
}

export type FaqMotionTarget = 'home' | 'pricing' | 'how';

interface FaqAccordionProps {
  items: readonly FaqAccordionItemData[];
  className?: string;
  motionTarget?: FaqMotionTarget;
  'data-motion'?: string;
}

function getMotionDataAttributes(motionTarget?: FaqMotionTarget): Record<string, string> {
  if (motionTarget === 'home') return { 'data-faq-item': '' };
  if (motionTarget === 'pricing') return { 'data-pricing-motion': 'faq-item' };
  if (motionTarget === 'how') return { 'data-how-motion': 'faq' };
  return {};
}

interface FaqRowProps {
  item: FaqAccordionItemData;
  motionTarget?: FaqMotionTarget;
}

const FaqRow = memo(function FaqRow({ item, motionTarget }: FaqRowProps) {
  const [isOpen, setIsOpen] = useState(false);
  const hasInteractedRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLSpanElement>(null);
  const barVRef = useRef<HTMLSpanElement>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);

  const baseId = useId();
  const buttonId = `${baseId}-button`;
  const panelId = `${baseId}-panel`;
  const motionAttrs = getMotionDataAttributes(motionTarget);

  useEffect(() => {
    return () => {
      timelineRef.current?.kill();
      timelineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!hasInteractedRef.current) return;

    const panel = panelRef.current;
    const inner = innerRef.current;
    const icon = iconRef.current;
    const barV = barVRef.current;
    if (!panel || !inner || !icon || !barV) return;

    timelineRef.current?.kill();
    timelineRef.current = null;

    if (prefersReducedMotion()) {
      if (isOpen) {
        gsap.set(panel, { display: 'block', height: 'auto', opacity: 1, clearProps: 'overflow' });
        gsap.set(icon, { rotation: 180 });
        gsap.set(barV, { opacity: 0, scaleY: 0.15 });
      } else {
        gsap.set(panel, { display: 'none', height: 0, opacity: 0, clearProps: 'overflow' });
        gsap.set(icon, { rotation: 0 });
        gsap.set(barV, { opacity: 1, scaleY: 1 });
      }
      return;
    }

    if (isOpen) {
      const wasHidden = getComputedStyle(panel).display === 'none';
      const startHeight = wasHidden ? 0 : panel.offsetHeight;
      const startOpacity = wasHidden ? 0 : Number(getComputedStyle(panel).opacity || 0);

      panel.style.display = 'block';
      panel.style.overflow = 'hidden';
      panel.style.height = `${startHeight}px`;

      const targetHeight = inner.offsetHeight;

      const tl = gsap.timeline({
        onComplete: () => {
          gsap.set(panel, { height: 'auto', clearProps: 'overflow' });
          timelineRef.current = null;
        },
      });

      tl.fromTo(
        panel,
        { height: startHeight, opacity: startOpacity },
        {
          height: targetHeight,
          opacity: 1,
          duration: 0.4,
          ease: 'power2.out',
        },
        0,
      )
        .to(
          icon,
          {
            rotation: 180,
            duration: 0.38,
            ease: 'power2.out',
          },
          0,
        )
        .to(
          barV,
          {
            opacity: 0,
            scaleY: 0.15,
            duration: 0.28,
            ease: 'power2.out',
          },
          0,
        );

      timelineRef.current = tl;
      return;
    }

    const startHeight = panel.offsetHeight;
    const startOpacity = Number(getComputedStyle(panel).opacity || 1);
    panel.style.overflow = 'hidden';

    const tl = gsap.timeline({
      onComplete: () => {
        gsap.set(panel, { display: 'none', height: 0, opacity: 0, clearProps: 'overflow' });
        timelineRef.current = null;
      },
    });

    tl.fromTo(
      panel,
      { height: startHeight, opacity: startOpacity },
      {
        height: 0,
        opacity: 0,
        duration: 0.3,
        ease: 'power2.out',
      },
      0,
    )
      .to(
        icon,
        {
          rotation: 0,
          duration: 0.28,
          ease: 'power2.out',
        },
        0,
      )
      .to(
        barV,
        {
          opacity: 1,
          scaleY: 1,
          duration: 0.26,
          ease: 'power2.out',
        },
        0,
      );

    timelineRef.current = tl;
  }, [isOpen]);

  function handleToggle() {
    hasInteractedRef.current = true;
    setIsOpen((prev) => !prev);
  }

  return (
    <div className={styles.item} {...motionAttrs}>
      <button
        type="button"
        id={buttonId}
        className={styles.trigger}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={handleToggle}
      >
        <span className={styles.questionText}>{item.question}</span>
        <span ref={iconRef} className={styles.icon} aria-hidden="true">
          <span className={styles.iconBarH} />
          <span ref={barVRef} className={styles.iconBarV} />
        </span>
      </button>

      <div
        ref={panelRef}
        id={panelId}
        role="region"
        aria-labelledby={buttonId}
        aria-hidden={!isOpen}
        className={styles.panel}
      >
        <div ref={innerRef} className={styles.panelInner}>
          <p className={styles.answer}>{item.answer}</p>
        </div>
      </div>
    </div>
  );
});

/**
 * Shared accessible FAQ accordion with smooth GSAP height/opacity and icon
 * animations across marketing pages. Allows multiple items to be open at once.
 */
export function FaqAccordion({
  items,
  className,
  motionTarget,
  'data-motion': dataMotion,
}: FaqAccordionProps) {
  const rootClassName = className ? `${styles.list} ${className}` : styles.list;

  return (
    <div className={rootClassName} data-motion={dataMotion}>
      {items.map((item) => (
        <FaqRow key={item.question} item={item} motionTarget={motionTarget} />
      ))}
    </div>
  );
}
