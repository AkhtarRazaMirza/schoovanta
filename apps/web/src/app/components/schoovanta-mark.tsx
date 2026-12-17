type SchoovantaMarkProps = { className?: string };

export function SchoovantaMark({ className = '' }: SchoovantaMarkProps) {
  return (
    <span className={`schoovanta-mark ${className}`.trim()} aria-hidden="true">
      <svg viewBox="0 0 40 40" focusable="false">
        <path className="mark-arch" d="M9 28V18.5C9 12.15 13.95 7 20 7s11 5.15 11 11.5V28" />
        <path
          className="mark-page"
          d="M9 25.5c4.1-.9 7.8.15 11 3.5 3.2-3.35 6.9-4.4 11-3.5v5.1c-4.15-.75-7.8.35-11 3.4-3.2-3.05-6.85-4.15-11-3.4z"
        />
        <path className="mark-stem" d="M20 28.7V18.2" />
        <path className="mark-leaf" d="M20 19c-.2-4.3 2.1-7 6.7-7.8-.1 4.2-2.4 6.8-6.7 7.8z" />
        <circle className="mark-sun" cx="20" cy="5" r="1.6" />
      </svg>
    </span>
  );
}
