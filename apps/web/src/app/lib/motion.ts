'use client';

import { useEffect, type DependencyList, type RefObject } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

let scrollTriggerRegistered = false;

function ensurePlugins() {
  if (typeof window === 'undefined') return;
  if (!scrollTriggerRegistered) {
    gsap.registerPlugin(ScrollTrigger);
    scrollTriggerRegistered = true;
  }
}

export const MOTION_TIMING = {
  buttonHover: 0.17,
  cardHover: 0.22,
  buttonPress: 0.12,
  dropdown: 0.2,
  modal: 0.28,
  modalBackdrop: 0.22,
  accordionOpen: 0.4,
  accordionClose: 0.3,
  pageExpand: 0.36,
  pageReveal: 0.26,
} as const;

export const MOTION_EASE = {
  out: 'power2.out',
  emphasis: 'power3.out',
  inOut: 'power3.inOut',
} as const;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Reusable GSAP entrance for modal dialogs and their backdrop overlays.
 */
export function useModalMotion(
  isOpen: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  backdropRef?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!isOpen || prefersReducedMotion()) return;
    const dialog = dialogRef.current;
    const backdrop = backdropRef?.current;
    if (!dialog && !backdrop) return;

    const ctx = gsap.context(() => {
      if (backdrop) {
        gsap.fromTo(
          backdrop,
          { opacity: 0 },
          {
            opacity: 1,
            duration: MOTION_TIMING.modalBackdrop,
            ease: MOTION_EASE.out,
            clearProps: 'opacity',
          },
        );
      }
      if (dialog) {
        gsap.fromTo(
          dialog,
          { opacity: 0, y: 12, scale: 0.982 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: MOTION_TIMING.modal,
            ease: MOTION_EASE.out,
            clearProps: 'transform,opacity',
          },
        );
      }
    });

    return () => ctx.revert();
  }, [isOpen, dialogRef, backdropRef]);
}

/**
 * Reusable GSAP entrance for dropdown menus and popovers.
 */
export function useDropdownMotion(isOpen: boolean, menuRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!isOpen || prefersReducedMotion()) return;
    const menu = menuRef.current;
    if (!menu) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        menu,
        { opacity: 0, y: -6 },
        {
          opacity: 1,
          y: 0,
          duration: MOTION_TIMING.dropdown,
          ease: MOTION_EASE.out,
          clearProps: 'transform,opacity',
        },
      );
    }, menu);

    return () => ctx.revert();
  }, [isOpen, menuRef]);
}

/**
 * Delegated, leak-free micro-interaction controller for interactive buttons and
 * genuinely clickable cards across the application. Never affects disabled
 * controls or non-clickable informational cards.
 */
export function useGlobalMicroInteractions() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const PRESS_SELECTOR = [
      'button:not(:disabled)',
      'a.nav-cta',
      'a.nav-login',
      'a.btn',
      'a.primary-button',
      'a.secondary-button',
      'a.overview-card',
      'a[class*="actionCard"]',
      'a[class*="quickCard"]',
    ].join(', ');

    const CARD_HOVER_SELECTOR = [
      'a.overview-card',
      'a[class*="actionCard"]',
      'a[class*="quickCard"]',
    ].join(', ');

    let activePressed: HTMLElement | null = null;
    let activeHoveredCard: HTMLElement | null = null;

    const releasePressed = () => {
      if (!activePressed) return;
      const el = activePressed;
      activePressed = null;
      gsap.killTweensOf(el, 'scale');
      gsap.to(el, {
        scale: 1,
        duration: MOTION_TIMING.buttonHover,
        ease: MOTION_EASE.out,
        clearProps: 'scale',
      });
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (prefersReducedMotion() || event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const el = target.closest<HTMLElement>(PRESS_SELECTOR);
      if (!el || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
        return;
      }
      if (activePressed && activePressed !== el) {
        releasePressed();
      }
      activePressed = el;
      gsap.killTweensOf(el, 'scale');
      gsap.to(el, {
        scale: 0.982,
        duration: MOTION_TIMING.buttonPress,
        ease: MOTION_EASE.out,
      });
    };

    const handlePointerOver = (event: PointerEvent) => {
      if (prefersReducedMotion() || event.pointerType === 'touch') return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const card = target.closest<HTMLElement>(CARD_HOVER_SELECTOR);
      if (!card || card === activeHoveredCard) return;

      if (activeHoveredCard) {
        const prev = activeHoveredCard;
        gsap.killTweensOf(prev, 'y');
        gsap.to(prev, {
          y: 0,
          duration: MOTION_TIMING.cardHover,
          ease: MOTION_EASE.out,
          clearProps: 'y',
        });
      }
      activeHoveredCard = card;
      gsap.killTweensOf(card, 'y');
      gsap.to(card, { y: -2, duration: MOTION_TIMING.cardHover, ease: MOTION_EASE.out });
    };

    const handlePointerOut = (event: PointerEvent) => {
      if (!activeHoveredCard) return;
      const related = event.relatedTarget;
      if (related instanceof Node && activeHoveredCard.contains(related)) return;
      const card = activeHoveredCard;
      activeHoveredCard = null;
      gsap.killTweensOf(card, 'y');
      gsap.to(card, {
        y: 0,
        duration: MOTION_TIMING.cardHover,
        ease: MOTION_EASE.out,
        clearProps: 'y',
      });
    };

    document.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.addEventListener('pointerup', releasePressed, { passive: true });
    document.addEventListener('pointercancel', releasePressed, { passive: true });
    document.addEventListener('pointerover', handlePointerOver, { passive: true });
    document.addEventListener('pointerout', handlePointerOut, { passive: true });

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointerup', releasePressed);
      document.removeEventListener('pointercancel', releasePressed);
      document.removeEventListener('pointerover', handlePointerOver);
      document.removeEventListener('pointerout', handlePointerOut);
      if (activePressed) gsap.killTweensOf(activePressed);
      if (activeHoveredCard) gsap.killTweensOf(activeHoveredCard);
    };
  }, []);
}

/**
 * Operate-mode motion: fast, non-blocking transitions (160–240ms) that settle
 * cards, panels, and progress fills without delaying user work.
 */
export function useOperateMotion(
  scopeRef: RefObject<HTMLElement | null>,
  deps: DependencyList = [],
) {
  useEffect(() => {
    const root = scopeRef.current;
    if (!root || typeof MutationObserver === 'undefined') return;

    const animateDialog = (el: HTMLElement) => {
      if (prefersReducedMotion()) return;
      const backdrop = el.classList.contains('platform-modal-backdrop')
        ? el
        : el.closest<HTMLElement>('.platform-modal-backdrop');
      const dialog =
        el.getAttribute('role') === 'dialog'
          ? el
          : el.querySelector<HTMLElement>('[role="dialog"]');

      if (backdrop) {
        gsap.fromTo(
          backdrop,
          { opacity: 0 },
          {
            opacity: 1,
            duration: MOTION_TIMING.modalBackdrop,
            ease: MOTION_EASE.out,
            clearProps: 'opacity',
          },
        );
      }
      if (dialog) {
        gsap.fromTo(
          dialog,
          { opacity: 0, y: 12, scale: 0.982 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: MOTION_TIMING.modal,
            ease: MOTION_EASE.out,
            clearProps: 'transform,opacity',
          },
        );
      }
    };

    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        record.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          if (
            node.getAttribute('role') === 'dialog' ||
            node.classList.contains('platform-modal-backdrop') ||
            node.querySelector('[role="dialog"]')
          ) {
            animateDialog(node);
          }
        });
      });
    });

    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [scopeRef]);

  useEffect(() => {
    const root = scopeRef.current;
    if (!root || prefersReducedMotion()) return;

    const ctx = gsap.context(() => {
      const cards = root.querySelectorAll<HTMLElement>('[data-motion="card"]');
      if (cards.length > 0) {
        gsap.fromTo(
          cards,
          { opacity: 0.72, y: 10 },
          {
            opacity: 1,
            y: 0,
            duration: 0.24,
            stagger: 0.035,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
          },
        );
      }

      const panels = root.querySelectorAll<HTMLElement>('[data-motion="panel"]');
      if (panels.length > 0) {
        gsap.fromTo(
          panels,
          { opacity: 0.8, y: 12 },
          {
            opacity: 1,
            y: 0,
            duration: 0.28,
            stagger: 0.045,
            delay: 0.04,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
          },
        );
      }

      const bars = root.querySelectorAll<HTMLElement>('[data-motion="bar"]');
      if (bars.length > 0) {
        gsap.fromTo(
          bars,
          { scaleX: 0, transformOrigin: 'left center' },
          {
            scaleX: 1,
            duration: 0.42,
            stagger: 0.03,
            ease: 'power3.out',
            clearProps: 'transform',
          },
        );
      }
    }, root);

    return () => ctx.revert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * Auth-surface motion: composed entrance for story + panel cards.
 */
export function useAuthMotion(scopeRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = scopeRef.current;
    if (!root || prefersReducedMotion()) return;

    const ctx = gsap.context(() => {
      const story = root.querySelectorAll<HTMLElement>('[data-motion="auth-story"]');
      const panel = root.querySelectorAll<HTMLElement>('[data-motion="auth-panel"]');

      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      if (story.length > 0) {
        tl.fromTo(
          story,
          { opacity: 0, y: 14 },
          { opacity: 1, y: 0, duration: 0.48, clearProps: 'transform,opacity' },
        );
      }
      if (panel.length > 0) {
        tl.fromTo(
          panel,
          { opacity: 0, y: 18, scale: 0.985 },
          { opacity: 1, y: 0, scale: 1, duration: 0.5, clearProps: 'transform,opacity' },
          story.length > 0 ? '-=0.32' : 0,
        );
      }
    }, root);

    return () => ctx.revert();
  }, [scopeRef]);
}

/**
 * Persuade-mode motion: rehearsed hero entrance + ScrollTrigger section reveals.
 */
export function useLandingMotion(scopeRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = scopeRef.current;
    if (!root || prefersReducedMotion()) return;
    ensurePlugins();

    const ctx = gsap.context(() => {
      const heroItems = root.querySelectorAll<HTMLElement>('[data-motion="hero-item"]');
      const preview = root.querySelector<HTMLElement>('[data-motion="hero-preview"]');

      const heroTl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      if (heroItems.length > 0) {
        heroTl.fromTo(
          heroItems,
          { opacity: 0, y: 12, filter: 'blur(3px)' },
          {
            opacity: 1,
            y: 0,
            filter: 'blur(0px)',
            duration: 0.82,
            stagger: 0.12,
            ease: 'power2.out',
            clearProps: 'transform,opacity,filter',
          },
        );
      }
      if (preview) {
        heroTl.fromTo(
          preview,
          { opacity: 0, y: 24, scale: 0.98 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.64,
            clearProps: 'transform,opacity',
          },
          '-=0.42',
        );
      }

      const heroFloatCards = root.querySelectorAll<HTMLElement>('[data-motion="hero-float"]');
      if (heroFloatCards.length > 0) {
        heroTl.fromTo(
          heroFloatCards,
          { opacity: 0, y: 16, scale: 0.96 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.58,
            stagger: 0.14,
            ease: 'power2.out',
            clearProps: 'opacity,scale',
            onComplete: () => {
              gsap.to(heroFloatCards, {
                y: (index) => (index === 0 ? -5 : 5),
                duration: 2.8,
                ease: 'sine.inOut',
                yoyo: true,
                repeat: -1,
                stagger: 0.35,
              });
            },
          },
          '-=0.3',
        );
      }

      const chapters = root.querySelectorAll<HTMLElement>('[data-motion="chapter"]');
      chapters.forEach((chapter) => {
        const children = chapter.querySelectorAll<HTMLElement>('[data-motion="chapter-item"]');
        const targets = children.length > 0 ? children : [chapter];
        gsap.fromTo(
          targets,
          { opacity: 0, y: 14, filter: 'blur(3px)' },
          {
            opacity: 1,
            y: 0,
            filter: 'blur(0px)',
            duration: 0.72,
            stagger: 0.1,
            ease: 'power2.out',
            clearProps: 'transform,opacity,filter',
            scrollTrigger: {
              trigger: chapter,
              start: 'top 86%',
              once: true,
            },
          },
        );
      });

      const trustCards = root.querySelectorAll<HTMLElement>('[data-motion="trust-card"]');
      if (trustCards.length > 0) {
        gsap.fromTo(
          trustCards,
          { opacity: 0, y: 18 },
          {
            opacity: 1,
            y: 0,
            duration: 0.62,
            stagger: 0.12,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
            scrollTrigger: { trigger: trustCards[0].parentElement, start: 'top 84%', once: true },
          },
        );
      }

      const roleChips = root.querySelectorAll<HTMLElement>('.role-chip');
      if (roleChips.length > 0) {
        gsap.fromTo(
          roleChips,
          { opacity: 0 },
          {
            opacity: 1,
            duration: 0.5,
            stagger: 0.1,
            ease: 'power1.out',
            clearProps: 'opacity',
            scrollTrigger: { trigger: '.role-orbit', start: 'top 78%', once: true },
          },
        );
      }

      const faqRows = root.querySelectorAll<HTMLElement>('.home-faq-list [data-faq-item]');
      if (faqRows.length > 0) {
        gsap.fromTo(
          faqRows,
          { opacity: 0, y: 12 },
          {
            opacity: 1,
            y: 0,
            duration: 0.5,
            stagger: 0.075,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
            scrollTrigger: { trigger: '.home-faq-list', start: 'top 86%', once: true },
          },
        );
      }
    }, root);

    return () => ctx.revert();
  }, [scopeRef]);
}
