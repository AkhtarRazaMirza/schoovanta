# Architecture overview

This document describes the repository structure and the architectural boundaries visible in the current codebase. It is a developer orientation, not a complete system design or deployment specification.

## Repository layout

```text
apps/
  web/                 Next.js web application
  api/                 Express HTTP API
    src/config/         Runtime configuration, database and server composition
    src/modules/        Domain-oriented API modules
    src/db/schema/      Drizzle PostgreSQL schema
    drizzle/            Ordered SQL migrations and snapshots
    test/               Unit, HTTP and PostgreSQL integration tests
packages/
  config/              Shared TypeScript/tooling configuration
  contracts/           Shared contracts
  database/            Shared database package
  ui/                  Shared UI package
scripts/                Repository-level checks
```

## Runtime shape

- The web application runs on Next.js and communicates with the API over HTTP.
- The API is an Express application composed in `apps/api/src/config/server.ts`.
- The API uses PostgreSQL through Drizzle ORM.
- Database schema definitions live under `apps/api/src/db/schema/`; ordered SQL migrations live in `apps/api/drizzle/`.
- The API process checks database connectivity before accepting traffic and has an explicit shutdown lifecycle.
- Cookie-authenticated mutation routes are mounted with a CSRF guard.

## Domain boundaries

The API is organized into modules rather than a single large route file. Current module areas include authentication, platform operations, institutions, school setup, people, imports, fees, finance and attendance.

The existence of a module or schema does not imply that its business workflow is enabled for the current release. Legacy finance endpoints are intentionally disabled. Confirm release policy and route behaviour before describing a feature as available.

## Tenant isolation and authorization

Institution-scoped requests must be authorized on the server. The active institution context and the user's membership/permissions determine access; a tenant identifier supplied by a browser is not proof of authorization.

When changing tenant-aware code:

1. Apply authentication and membership checks before accessing protected data.
2. Apply permission checks at the operation boundary.
3. Scope reads, updates and deletes to the authorized institution.
4. Enforce tenant relationships in database constraints where appropriate.
5. Test both allowed access and attempts to cross institution boundaries.
6. Preserve audit history for sensitive state changes.

A UI control being hidden is not an authorization control.

## Data model and migrations

Use Drizzle schema definitions for application-level schema composition and checked-in SQL migrations for deployed database changes. Migration files are ordered and should be treated as immutable after they have been applied to a shared environment.

For schema changes:

- Review foreign keys, unique constraints, check constraints and delete behaviour.
- Include institution identity in tenant-scoped relationships where required.
- Consider historical data and lifecycle semantics before allowing updates or deletes.
- Add migration tests and PostgreSQL integration coverage.
- Verify the full migration chain against a fresh disposable PostgreSQL 17 database.

## Testing strategy

The repository separates fast unit/API tests from database-backed integration tests. The CI workflow provisions disposable PostgreSQL services, applies migrations, runs integration tests and separately verifies the migration chain from a clean database.

Do not run database tests against a developer's valuable local database, staging or production.

## Operational and security notes

- Runtime settings are validated by the API configuration layer.
- Keep secrets server-side and outside version control.
- Do not expose private configuration through `NEXT_PUBLIC_*` variables.
- Use synthetic records in local development and automated tests.
- The health route is a liveness check; it should not be interpreted as proof that every dependency is healthy.
- Production deployment, backups, restore drills, monitoring, incident response and compliance review require separate operational documentation and approval.
