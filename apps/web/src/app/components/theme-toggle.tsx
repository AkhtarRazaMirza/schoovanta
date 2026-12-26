'use client';

import { useTheme } from './theme-provider';

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const next = theme === 'light' ? 'dark' : 'light';
  return (
    <button
      className={`theme-toggle ${className}`.trim()}
      type="button"
      onClick={toggleTheme}
      aria-pressed={theme === 'dark'}
      title={`Switch to ${next} theme`}
    >
      <span className="theme-toggle-track" aria-hidden="true">
        <span className="theme-toggle-thumb">{theme === 'light' ? '☀' : '☾'}</span>
      </span>
      <span>Appearance</span>
      <strong>{theme === 'light' ? 'Light' : 'Dark'}</strong>
    </button>
  );
}
