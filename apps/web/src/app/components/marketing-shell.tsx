'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { SchoovantaMark } from './schoovanta-mark';
import { ThemeToggle } from './theme-toggle';

const navigation = [
  { href: '/', label: 'Home' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/how-it-works', label: 'How it works' },
] as const;

export function MarketingShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="marketing-page">
      <header className="marketing-nav-wrap">
        <nav className="marketing-nav" aria-label="Main navigation">
          <Link className="brand marketing-brand" href="/" aria-label="Schoovanta home">
            <span className="marketing-brand-visual" aria-hidden="true">
              <Image
                className="marketing-brand-logo marketing-brand-logo-light"
                src="/brand/schoovanta-logo-horizontal.svg"
                alt=""
                width={360}
                height={76}
                priority
              />
              <Image
                className="marketing-brand-logo marketing-brand-logo-light-hover"
                src="/brand/schoovanta-logo-hover.svg"
                alt=""
                width={360}
                height={76}
                priority
              />
              <Image
                className="marketing-brand-logo marketing-brand-logo-dark"
                src="/brand/schoovanta-logo-horizontal-dark.svg"
                alt=""
                width={360}
                height={76}
                priority
              />
              <Image
                className="marketing-brand-logo marketing-brand-logo-dark-hover"
                src="/brand/schoovanta-logo-hover-dark.svg"
                alt=""
                width={360}
                height={76}
                priority
              />
            </span>
          </Link>
          <div className="marketing-nav-links">
            {navigation.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  className={active ? 'is-active' : undefined}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
          <div className="marketing-nav-actions">
            <ThemeToggle className="marketing-theme-icon" />
            <Link className="nav-login" href="/login">
              <span>Sign in</span>
              <ArrowUpRight size={14} strokeWidth={2} aria-hidden="true" />
            </Link>
            <Link className="nav-cta" href="/register-school">
              <span className="nav-cta-label">Register your school</span>
              <span className="nav-cta-arrow">
                <ArrowUpRight size={15} strokeWidth={2} aria-hidden="true" />
              </span>
            </Link>
          </div>
        </nav>
      </header>
      {children}
      <footer className="marketing-footer">
        <Link className="brand" href="/">
          <SchoovantaMark className="brand-mark" />
          <span>Schoovanta</span>
        </Link>
        <p>School operations, made clearer.</p>
        <div>
          {navigation.map((item) => (
            <Link key={item.href} href={item.href}>
              {item.label}
            </Link>
          ))}
          <Link href="/register-school">Register school</Link>
          <Link href="/login">Sign in</Link>
        </div>
        <small>© {new Date().getFullYear()} Schoovanta. All rights reserved.</small>
      </footer>
    </div>
  );
}
