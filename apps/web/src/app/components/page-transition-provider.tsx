'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import gsap from 'gsap';
import {
  MOTION_EASE,
  MOTION_TIMING,
  prefersReducedMotion,
  useGlobalMicroInteractions,
} from '../lib/motion';
import styles from './page-transition.module.css';

const EXACT_TRANSITION_ROUTES = new Set([
  '/',
  '/pricing',
  '/how-it-works',
  '/login',
  '/register-school',
  '/accept-invitation',
  '/reset-password',
  '/dashboard',
  '/dashboard/students',
  '/dashboard/staff',
  '/dashboard/academics',
  '/dashboard/fees',
  '/dashboard/attendance',
  '/dashboard/settings',
  '/platform',
  '/platform/setup',
]);

const ROUTE_LABELS: Record<string, string> = {
  '/': 'Home',
  '/pricing': 'Pricing',
  '/how-it-works': 'How it works',
  '/login': 'Sign in',
  '/register-school': 'Register your school',
  '/accept-invitation': 'Accept invitation',
  '/reset-password': 'Reset password',
  '/dashboard': 'Dashboard',
  '/dashboard/students': 'Students',
  '/dashboard/staff': 'Staff',
  '/dashboard/academics': 'Academics',
  '/dashboard/fees': 'Fees',
  '/dashboard/attendance': 'Attendance',
  '/dashboard/settings': 'Settings',
  '/platform': 'Platform',
  '/platform/setup': 'Platform setup',
};

function isEligibleTransitionRoute(pathname: string): boolean {
  if (EXACT_TRANSITION_ROUTES.has(pathname)) return true;
  if (pathname.startsWith('/dashboard/students/')) return true;
  return false;
}

function resolveRouteLabel(pathname: string): string {
  if (ROUTE_LABELS[pathname]) return ROUTE_LABELS[pathname];
  if (pathname.startsWith('/dashboard/students/')) return 'Student profile';
  return '';
}

interface PageTransitionContextValue {
  navigateWithOrigin: (href: string, sourceElement?: HTMLElement | null) => void;
}

const PageTransitionContext = createContext<PageTransitionContextValue>({
  navigateWithOrigin: () => {},
});

export function usePageTransition() {
  return useContext(PageTransitionContext);
}

/**
 * Provides button-originated GSAP page transitions across Schoovanta's public
 * and authenticated routes while preserving native App Router routing, browser
 * back/forward navigation, and reduced-motion accessibility.
 */
export function PageTransitionProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const overlayRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const pendingPathRef = useRef<string | null>(null);
  const isTransitioningRef = useRef(false);
  const pathnameRef = useRef(pathname);
  const [targetLabel, setTargetLabel] = useState('');

  useGlobalMicroInteractions();

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const resetOverlay = useCallback(() => {
    clearFallbackTimer();
    timelineRef.current?.kill();
    timelineRef.current = null;
    pendingPathRef.current = null;
    isTransitioningRef.current = false;

    const overlay = overlayRef.current;
    const inner = innerRef.current;
    if (overlay) {
      gsap.set(overlay, {
        display: 'none',
        opacity: 1,
        clearProps: 'clipPath,willChange',
      });
    }
    if (inner) {
      gsap.set(inner, { opacity: 0, y: 0 });
    }
  }, [clearFallbackTimer]);

  const startOriginTransition = useCallback(
    (destinationHref: string, targetPathname: string, sourceElement?: HTMLElement | null) => {
      if (prefersReducedMotion()) {
        router.push(destinationHref);
        return;
      }

      const overlay = overlayRef.current;
      const inner = innerRef.current;
      if (!overlay) {
        router.push(destinationHref);
        return;
      }

      if (isTransitioningRef.current && pendingPathRef.current === targetPathname) {
        return;
      }

      clearFallbackTimer();
      timelineRef.current?.kill();

      let top = Math.round(window.innerHeight * 0.42);
      let right = Math.round(window.innerWidth * 0.35);
      let bottom = Math.round(window.innerHeight * 0.42);
      let left = Math.round(window.innerWidth * 0.35);
      let radius = 14;

      if (sourceElement) {
        const rect = sourceElement.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          top = Math.max(0, Math.round(rect.top));
          right = Math.max(0, Math.round(window.innerWidth - rect.right));
          bottom = Math.max(0, Math.round(window.innerHeight - rect.bottom));
          left = Math.max(0, Math.round(rect.left));
          const computedRadius = parseFloat(getComputedStyle(sourceElement).borderRadius) || 12;
          radius = Math.round(Math.min(computedRadius, Math.max(rect.width, rect.height) / 2, 40));
        }
      }

      pendingPathRef.current = targetPathname;
      isTransitioningRef.current = true;
      setTargetLabel(resolveRouteLabel(targetPathname));

      router.prefetch(destinationHref);

      gsap.set(overlay, {
        display: 'flex',
        opacity: 1,
        clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`,
      });

      if (inner) {
        gsap.set(inner, { opacity: 0, y: 8 });
      }

      const tl = gsap.timeline({
        onComplete: () => {
          router.push(destinationHref);
          fallbackTimerRef.current = window.setTimeout(() => {
            if (isTransitioningRef.current) {
              resetOverlay();
            }
          }, 1800);
        },
      });

      tl.to(
        overlay,
        {
          clipPath: 'inset(0px 0px 0px 0px round 0px)',
          duration: MOTION_TIMING.pageExpand,
          ease: MOTION_EASE.inOut,
        },
        0,
      );

      if (inner) {
        tl.to(
          inner,
          {
            opacity: 1,
            y: 0,
            duration: 0.22,
            ease: MOTION_EASE.out,
          },
          0.12,
        );
      }

      timelineRef.current = tl;
    },
    [clearFallbackTimer, resetOverlay, router],
  );

  const navigateWithOrigin = useCallback(
    (href: string, sourceElement?: HTMLElement | null) => {
      if (typeof window === 'undefined') {
        router.push(href);
        return;
      }
      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        router.push(href);
        return;
      }
      if (
        url.origin !== window.location.origin ||
        url.pathname === pathnameRef.current ||
        !isEligibleTransitionRoute(url.pathname)
      ) {
        router.push(href);
        return;
      }
      const destinationHref = `${url.pathname}${url.search}${url.hash}`;
      startOriginTransition(destinationHref, url.pathname, sourceElement);
    },
    [router, startOriginTransition],
  );

  const contextValue = useMemo(() => ({ navigateWithOrigin }), [navigateWithOrigin]);

  // Reveal the destination page once Next.js commits the new pathname
  useEffect(() => {
    if (!isTransitioningRef.current) return;
    if (pendingPathRef.current && pathname !== pendingPathRef.current) return;

    clearFallbackTimer();
    const overlay = overlayRef.current;
    const inner = innerRef.current;
    if (!overlay) {
      isTransitioningRef.current = false;
      pendingPathRef.current = null;
      return;
    }

    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timelineRef.current?.kill();

        const tl = gsap.timeline({
          onComplete: () => {
            resetOverlay();
          },
        });

        if (inner) {
          tl.to(
            inner,
            {
              opacity: 0,
              y: -6,
              duration: 0.16,
              ease: MOTION_EASE.out,
            },
            0,
          );
        }

        tl.to(
          overlay,
          {
            opacity: 0,
            duration: MOTION_TIMING.pageReveal,
            ease: MOTION_EASE.out,
          },
          0.04,
        );

        timelineRef.current = tl;
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [pathname, clearFallbackTimer, resetOverlay]);

  // Cancel any in-flight forward transition cleanly on browser Back/Forward
  useEffect(() => {
    const handlePopState = () => {
      if (isTransitioningRef.current) {
        resetOverlay();
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [resetOverlay]);

  // Intercept clicks on eligible internal navigation links in capture phase
  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) return;

      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      if (anchor.hasAttribute('download')) return;
      if (anchor.target && anchor.target !== '_self') return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#')) return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }

      if (url.origin !== window.location.origin) return;
      if (url.pathname === pathnameRef.current) return;
      if (
        !isEligibleTransitionRoute(pathnameRef.current) ||
        !isEligibleTransitionRoute(url.pathname)
      ) {
        return;
      }

      if (prefersReducedMotion()) return;

      event.preventDefault();
      event.stopPropagation();

      const destinationHref = `${url.pathname}${url.search}${url.hash}`;
      startOriginTransition(destinationHref, url.pathname, anchor);
    };

    document.addEventListener('click', handleDocumentClick, { capture: true });
    return () => {
      document.removeEventListener('click', handleDocumentClick, { capture: true });
      resetOverlay();
    };
  }, [resetOverlay, startOriginTransition]);

  return (
    <PageTransitionContext.Provider value={contextValue}>
      {children}
      <div ref={overlayRef} className={styles.overlay} aria-hidden="true">
        <div ref={innerRef} className={styles.overlayInner}>
          <span className={styles.kicker}>SCHOOVANTA</span>
          {targetLabel ? <span className={styles.label}>{targetLabel}</span> : null}
        </div>
      </div>
    </PageTransitionContext.Provider>
  );
}
