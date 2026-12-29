# Schoovanta Platform Foundation Baseline

**Status:** Product Owner-declared baseline / protected surfaces
**Recorded:** 29 December 2026
**Applies to:** Platform Owner Console, School Owner Workspace and Principal Control Center
**Authority:** Product Owner; this record documents the requested completion boundary and does not grant new permissions.

## 1. Baseline decision

The Product Owner has declared the three authority-specific control surfaces complete for the current V1 foundation:

1. **Platform Owner Console** — the platform-level control plane.
2. **School Owner Workspace** — the institution-level operating workspace.
3. **Principal Control Center** — the school-level oversight and monitoring workspace for the Principal role.

Treat all three as protected, completed foundations. Future feature work must not redesign, restructure, change navigation, alter role routing, change access boundaries, or modify workflows in any of these surfaces unless the Product Owner explicitly approves that specific change.

This is a change-control boundary, not a claim that every future bug, security patch, accessibility fix, or dependency update is forbidden. Necessary maintenance must remain narrowly scoped, preserve the documented contracts, include regression evidence, and be recorded.

## 2. Platform separation

These are separate authority domains. They must never be treated as interchangeable dashboards.

| Area | Platform Owner Console | School Owner Workspace |
|---|---|---|
| Authority scope | Global platform operations | One authenticated institution |
| Principal role | `platform_owner` | `school_owner` |
| Tenant context | Platform-level; no school selector may grant unrestricted school access | Authenticated institution context; all school data remains tenant-scoped |
| Primary responsibility | Platform governance, institution lifecycle, privileged platform controls and approved support workflows | School oversight and day-to-day school operations |
| Data boundary | Aggregate platform information and explicitly approved, audited support access only | The current institution's operational records and permitted summaries |
| Authentication boundary | Platform account controls and MFA for privileged actions | Authenticated school membership and permission checks |

No delegated Platform Administrator / Platform Operations Administrator role is part of the current V1 role model. Do not reintroduce one without a separate Product Owner decision and permission/security review.

## 3. Platform Owner Console — protected contract

### Responsibilities

The Platform Owner Console is the platform control plane. Its responsibilities include platform-level institution onboarding and lifecycle operations, owner-seat and recovery governance, platform security/MFA controls, operational notifications, and explicitly governed support-access workflows.

### Access and security invariants

- Platform endpoints must enforce the `platform_owner` role on privileged operations; hiding a UI control is not authorization.
- Platform account authentication and MFA controls remain separate from school membership authentication.
- Privileged actions must preserve server-side authorization, MFA requirements where enforced, rate limiting, reason capture, and immutable audit evidence.
- Support access must remain explicit, purpose-bound, resource-scoped, time-limited, approved, revocable and audited. It must not become implicit or permanent access to school records.
- Platform Owner authority does not imply unrestricted browsing of student, guardian, staff or school financial records.
- Platform-level aggregate visibility must not be expanded into individual school-record visibility without a separate approved policy and security design.
- Production database migration approval remains a Platform Owner governance responsibility; the person executing a migration must not self-approve it.

### Source references

- UI: `apps/web/src/app/platform/page.tsx`
- API: `apps/api/src/modules/platform/router.ts`
- Persistence and audit: `apps/api/src/modules/platform/repository.ts`
- Platform role/permission seed: `apps/api/src/db/seeds/permissions.ts`
- Platform owner bootstrap: `apps/api/src/db/seeds/bootstrap-platform-owner.ts`
- Product contract: `docs/PRD.md`, sections 3, 17 and the platform governance clauses.

## 4. School Owner Workspace — protected contract

### Responsibilities

The School Owner Workspace is the operational home for one school. It provides a consolidated view of the current academic session, student enrolments, staff, daily attendance, school fee position, recent school activity, and navigation into the relevant school modules.

The School Owner's operational navigation includes the existing school areas such as Overview, Students, Staff, Academics, Fees, Attendance and Settings, subject to the permissions returned for the authenticated membership.

### Access and tenant invariants

- The owner dashboard route requires an authenticated session and an active institution context.
- The dashboard endpoint is restricted to the `school_owner` role and checks the permissions required by the overview metrics.
- The institution identifier used for summary queries comes from the authenticated institution context, not from a caller-supplied institution ID.
- Every dashboard aggregate and activity query must retain an explicit institution scope. Joins between tenant-owned records must preserve the tenant key.
- A School Owner must not gain Platform Owner privileges by virtue of owning a school.
- Other school roles must not gain the School Owner dashboard simply because they can access individual school modules.
- Permission changes must be made in the permission catalogue and server-side policy, not inferred from the UI.

### Dashboard summary contract

The School Owner dashboard currently presents:

- Active academic-session context.
- Active student enrolment count for the current session.
- Active staff count.
- Active class-offering count for the current session.
- Today's institution-timezone attendance roster, present, absent, leave, excused and unmarked figures.
- Attendance register totals by status.
- Current-session fee charges, posted collections and outstanding balance when available.
- A limited recent-activity feed of school audit events.

Unmarked attendance is not to be silently counted as absence. Fee totals must be derived from school-scoped fee records and posted payments linked to those records. Missing session/summary data must render as unavailable/empty rather than fabricated values.

### Source references

- Role routing: `apps/web/src/app/dashboard/page.tsx`
- Owner dashboard UI: `apps/web/src/app/dashboard/school-owner-dashboard.tsx`
- Owner dashboard styles: `apps/web/src/app/dashboard/school-owner-dashboard.module.css`
- API route: `apps/api/src/modules/dashboard/router.ts`
- Tenant-scoped aggregation: `apps/api/src/modules/dashboard/repository.ts`
- API contract: `apps/api/src/modules/dashboard/types.ts`
- Dashboard route registration: `apps/api/src/config/server.ts`
- Permission catalogue: `apps/api/src/db/seeds/permissions.ts`
- Product contract: `docs/PRD.md`, sections 3, 16, 17 and 25.

## 5. Principal Control Center — protected contract

### Responsibilities

The Principal Control Center is the Principal's school-level oversight surface. It is distinct from both owner platforms and is not an owner console. Its purpose is to help the Principal monitor academic and operational health without taking over School Owner administration or Platform Owner governance.

The completed V1 overview includes:
- Current academic-session context.
- Current-session student, active staff, class and section indicators.
- Today's attendance register status and school-wide present, absent, unmarked and roster totals.
- Seven-day attendance trend based on submitted attendance records; half-day attendance contributes half to the present rate.
- Top-five class enrolment distribution using active students and current effective enrolments.
- A limited recent school-activity feed.
- Read-only school-wide fee totals when the authenticated Principal has the relevant fee-read permission.
- Navigation to existing school modules; the overview does not introduce new operational workflows.

### Access, authority and data invariants

- The Principal overview API is GET /api/v1/dashboard/principal and requires an authenticated session, active institution context and the principal role.
- The API derives institutionId and timezone from the authenticated institution context. It must never accept a caller-selected institution ID for dashboard aggregation.
- All dashboard queries must retain explicit institution scoping, including tenant keys on joins between institution-owned tables.
- The Principal dashboard is not a School Owner dashboard alias and must not grant School Owner or Platform Owner permissions.
- Fees remain read-only in this control center. No payment recording, fee-category management, owner-seat management, institution lifecycle controls, privileged support access or platform governance actions belong here.
- Student-level or guardian-sensitive details must not be added to aggregate monitoring cards without a separately approved product and privacy review.
- Permission checks must remain server-side. UI visibility alone is not authorization.
- The Principal summary currently composes the existing school-scoped dashboard summary repository and adds Principal-specific section, attendance-trend, register-preview and class-distribution aggregates. Because API router/repository/types are shared files with the School Owner dashboard, any approved change to those shared files must run regression tests for both Principal and School Owner access and data contracts.

### Source references

- Principal UI: apps/web/src/app/dashboard/principal-dashboard.tsx
- Principal styles: apps/web/src/app/dashboard/principal-dashboard.module.css
- Role routing: apps/web/src/app/dashboard/page.tsx
- API route and role/permission guard: apps/api/src/modules/dashboard/router.ts
- Aggregation queries: apps/api/src/modules/dashboard/repository.ts
- API contract: apps/api/src/modules/dashboard/types.ts
- Principal API authorization tests: apps/api/test/dashboard-principal.test.ts
- School Owner regression tests: apps/api/test/dashboard-owner.test.ts

## 6. Change-control rules for future work

Before any future change touches any of the three protected platforms:

1. Identify the exact surface, route, component, API, permission or data contract affected.
2. Explain why the change is necessary and why it cannot be implemented in a separate module without altering the protected platform.
3. Obtain explicit Product Owner approval for the specific change.
4. Preserve the Platform Owner / School Owner authority boundary and all tenant-isolation guarantees.
5. Add or update authorization, negative-access, tenant-isolation and UI regression tests as applicable.
6. Verify responsive behaviour, accessibility, theme consistency and existing navigation.
7. Record the change, evidence, approval and any resulting baseline revision in the project documentation.

Do not make opportunistic redesigns, route reorganisations, permission expansions, dashboard metric additions, or visual changes to these platforms during unrelated feature work. Shared components may be maintained only when the change is backward-compatible and protected-surface regression checks pass.

## 7. Completion and verification record

The School Owner dashboard API test suite includes checks for:
- Successful authenticated School Owner summary access.
- Denial of non-owner school roles.
- Denial when required overview permissions are incomplete.
- Rejection of unauthenticated requests.

The School Owner aggregation implementation scopes the academic session, enrolments, staff, classes, attendance, fee records, payments and audit activity to the authenticated institution.

The Principal dashboard API test suite includes checks for authenticated Principal access, denial of non-Principal roles, denial when required overview permissions are incomplete, and rejection of unauthenticated requests. The focused Principal and School Owner dashboard suites passed together (8 tests). API/web typechecks and production builds passed; web lint passed and API lint reported 0 errors with 18 pre-existing warnings. The dashboard page returned HTTP 200. PostgreSQL integration tests and the UI Lock refresh were not run for this Principal completion record.

The Principal implementation and its change-control boundary were recorded on 29 December 2026. This is a protection decision, not an assertion that the Principal and School Owner repositories are entirely independent: shared dashboard API files remain shared and require regression coverage for both roles when changed.

The Platform Owner Console's existing implementation retains the platform-owner authorization guard, platform account/MFA workflow, support-grant controls and audit persistence. Existing platform tests and security controls remain the source of verification for those workflows.

The Academic Setup presentation/navigation update recorded alongside this baseline is a separate school-module UI improvement; it does not expand either owner role's permissions or change academic data contracts.

**Important:** This baseline records the intended protected product contract. A passing build or a dashboard API test is not, by itself, proof of every platform security property. Future security-sensitive changes still require their relevant API/database regression tests and review evidence.

## 8. Explicitly outside this lock

This baseline does not approve or freeze unrelated unfinished work in the Staff assignment lifecycle, nor does it decide whether assignment removal means permanent deletion or archival. Such behaviour must follow its own Product Owner decision and implementation record.

It also does not authorize production deployment, production database changes, new role grants, or changes to the V1 product scope.
