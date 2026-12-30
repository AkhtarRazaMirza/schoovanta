'use client';

import { useEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import gsap from 'gsap';
import { useTheme } from './theme-provider';
import { prefersReducedMotion } from '../lib/motion';

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inkRef = useRef<HTMLDivElement | null>(null);
  const [animating, setAnimating] = useState(false);
  const nextTheme = theme === 'light' ? 'dark' : 'light';

  useEffect(
    () => () => {
      inkRef.current?.remove();
      inkRef.current = null;
    },
    [],
  );

  const changeTheme = () => {
    if (animating) return;
    if (prefersReducedMotion()) {
      toggleTheme();
      return;
    }

    const button = buttonRef.current;
    if (!button) {
      toggleTheme();
      return;
    }

    setAnimating(true);
    const rect = button.getBoundingClientRect();
    const originX = rect.left + rect.width / 2;
    const originY = rect.top + rect.height / 2;
    const farthestCorner = Math.max(
      Math.hypot(originX, originY),
      Math.hypot(window.innerWidth - originX, originY),
      Math.hypot(originX, window.innerHeight - originY),
      Math.hypot(window.innerWidth - originX, window.innerHeight - originY),
    );
    const radius = farthestCorner + 96;

    let ink = inkRef.current;
    if (!ink) {
      ink = document.createElement('div');
      ink.setAttribute('aria-hidden', 'true');
      document.body.appendChild(ink);
      inkRef.current = ink;
    }
    ink.className = `theme-ink-reveal theme-ink-${nextTheme}`;

    gsap.set(ink, {
      display: 'block',
      opacity: 1,
      clipPath: `circle(0px at ${originX}px ${originY}px)`,
    });

    gsap.to(ink, {
      clipPath: `circle(${radius}px at ${originX}px ${originY}px)`,
      duration: 1,
      ease: 'power3.inOut',
      onComplete: () => {
        toggleTheme();
        gsap.to(ink, {
          opacity: 0,
          duration: 0.5,
          delay: 0,
          ease: 'power2.inOut',
          onComplete: () => {
            gsap.set(ink, { display: 'none' });
            setAnimating(false);
          },
        });
      },
    });
  };

  return (
    <button
      ref={buttonRef}
      className={`theme-toggle marketing-theme-icon ${className}`.trim()}
      type="button"
      onClick={changeTheme}
      disabled={animating}
      aria-label={`Switch to ${nextTheme} theme`}
      aria-pressed={theme === 'dark'}
      title={`Switch to ${nextTheme} theme`}
    >
      <span className="marketing-theme-icon-orbit" aria-hidden="true">
        {theme === 'light' ? (
          <Moon size={18} strokeWidth={1.8} />
        ) : (
          <Sun size={18} strokeWidth={1.8} />
        )}
      </span>
    </button>
  );
}
