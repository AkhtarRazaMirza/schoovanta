'use client';

import Link from 'next/link';
import { SchoovantaMark } from './schoovanta-mark';
import { ThemeToggle } from './theme-toggle';

type DashboardSidebarProps = {
  user: { fullName: string; email: string };
  institution: { name: string; roles: string[]; permissions: string[] };
  activePath: string;
  onSignOut: () => void;
};

const navigation = [
  { href: '/dashboard', label: 'Overview', icon: '⌂', permissions: [] },
  { href: '/dashboard/students', label: 'Students', icon: '♧', permissions: ['student.read'] },
  {
    href: '/dashboard/staff',
    label: 'Staff',
    icon: '♙',
    permissions: ['staff.read', 'teacher_assignment.read', 'teacher_assignment.manage'],
  },
  {
    href: '/dashboard/academics',
    label: 'Academics',
    icon: '▦',
    permissions: [
      'class_section.read',
      'class_section.manage',
      'academic_session.read',
      'academic_session.manage',
    ],
  },
  {
    href: '/dashboard/fees',
    label: 'Fees',
    icon: '₹',
    permissions: [
      'fee_plan.read',
      'fee_ledger.read',
      'fee_ledger.read.limited',
      'fee_charge.post',
      'payment.record',
    ],
  },
  {
    href: '/dashboard/attendance',
    label: 'Attendance',
    icon: '◷',
    permissions: ['attendance.read', 'attendance.read.limited', 'attendance.read.assigned_class'],
  },
  {
    href: '/dashboard/settings',
    label: 'Settings',
    icon: '⚙',
    permissions: ['institution.read'],
  },
];

export function DashboardSidebar({
  user,
  institution,
  activePath,
  onSignOut,
}: DashboardSidebarProps) {
  const permissions = new Set(institution.permissions);
  const initials = user.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
  const visibleNavigation = navigation.filter(
    (item) =>
      item.permissions.length === 0 ||
      item.permissions.some((permission) => permissions.has(permission)),
  );

  return (
    <>
      <a className="skip-link" href="#workspace-main">
        Skip to main content
      </a>
      <aside className="sidebar">
        <Link
          className="brand dashboard-brand"
          href="/dashboard"
          aria-label="Schoovanta workspace home"
        >
          <SchoovantaMark className="brand-mark" />
          <span>Schoovanta</span>
        </Link>
        {process.env.NEXT_PUBLIC_APP_ENV === 'development' &&
        process.env.NEXT_PUBLIC_DEV_PREVIEW === 'true' ? (
          <div className="dev-preview-banner" role="status">
            <span aria-hidden="true">◈</span>
            <span>
              <strong>Development preview</strong>
              <small>{user.fullName} · synthetic data</small>
            </span>
          </div>
        ) : null}
        <div className="workspace-switcher" aria-label={`Current school: ${institution.name}`}>
          <span className="workspace-icon">{institution.name.slice(0, 1).toUpperCase()}</span>
          <span>
            <strong>{institution.name}</strong>
            <small>School workspace</small>
          </span>
          <span className="chevron" aria-hidden="true">
            ⌄
          </span>
        </div>
        <p className="nav-label">WORKSPACE</p>
        <nav className="main-nav" aria-label="Main navigation">
          {visibleNavigation.map((item) => {
            const isActive =
              activePath === item.href ||
              (item.href !== '/dashboard' && activePath.startsWith(`${item.href}/`));
            return (
              <Link
                className={`nav-link${isActive ? ' active' : ''}`}
                href={item.href}
                key={item.href}
                aria-current={isActive ? 'page' : undefined}
              >
                <span aria-hidden="true">{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <ThemeToggle className="sidebar-theme-toggle" />
          <div className="sidebar-user">
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
            <span>
              <strong>{user.fullName}</strong>
              <small>{user.email}</small>
            </span>
          </div>
          <button className="sign-out-button" onClick={onSignOut} type="button">
            Sign out
          </button>
        </div>
      </aside>
    </>
  );
}
