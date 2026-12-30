# Schoovanta Design System (`DESIGN.md`)

## Architecture Overview

Schoovanta uses a **three-layer design token system** (`apps/web/src/app/design-tokens.css`):

1. **Primitive Tokens (`--sv-*`)** — Raw palette hexes, 4px spatial grid (`--sv-space-*`), typography scales, border radii, and motion curves.
2. **Semantic Tokens (`--color-*`, `--shadow-*`)** — Purpose-bound aliases switched cleanly by `:root[data-theme='light']` and `:root[data-theme='dark']`.
3. **Component Tokens (`--btn-*`, `--card-*`, `--input-*`, `--sidebar-*`, `--badge-*`)** — Consistent dimensions, borders, states, and radii shared across all pages and CSS modules.

## Surface Modes

### Persuade Surfaces (`/`, `/login`, `/register-school`, `/reset-password`, `/accept-invitation`)

- **Typography:** Editorial `'Newsreader Variable'` display headlines paired with `'Instrument Sans Variable'` body copy (`65–75ch` max measure).
- **Layout:** Asymmetric editorial grids with real, interactive-grade workspace previews—zero decorative sticker badges or cloned 3-card templates.
- **Motion (GSAP):** One rehearsed entrance timeline (`500–650ms`, `power3.out`) and purposeful ScrollTrigger chapter reveals. Respects `prefers-reduced-motion`.

### Operate Surfaces (`/dashboard/**`, `/platform/**`)

- **Typography:** `'Instrument Sans Variable'` only, fixed `rem` scale (`1.125–1.2` step ratio), `tabular-nums` on every financial and attendance metric.
- **Layout:** Shared `260px` grounded sidebar shell (collapses to an accessible slide-over drawer below `1024px`), consistent `WorkspaceHeader`, crisp data tables, and uniform `14px` cards.
- **Motion (GSAP):** Fast, non-blocking transitions (`160–240ms`, `power2.out`) for view settles, bar fills, and collapsible panels/modals. Never delays task flow.

## Component State Matrix

Every interactive control implements `default`, `hover`, `focus-visible` (`2px solid var(--color-accent)` with `3px` offset), `active`, `disabled`, and `loading`/`error` states. Touch targets maintain `min-height: 40px` on dense desktop controls and `min-height: 44px` on primary CTAs and mobile controls.
