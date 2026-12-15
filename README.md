# Schoovanta

**Smarter School Management. Simpler Everyday Operations.**

Schoovanta is a school-management SaaS project being developed to help schools manage essential day-to-day operations through a secure, multi-tenant platform.

> **Project status:** Early development / engineering baseline. This repository does not yet represent a production-ready application.

## Initial product scope

The planned first release is focused on three core operational areas:

- **Student records:** maintain student profiles and school/class/section assignments.
- **Fee subledger:** record and track manually verified fee payments and receipts. This is not a general accounting system and does not initially include a payment gateway.
- **Daily attendance:** record one attendance session per class/section per school-local date.

School setup, academic years, classes, sections, staff membership, roles and permissions are foundational capabilities required to operate these workflows safely.

## Security and data principles

- Enforce school/tenant boundaries on the server for every data access and mutation.
- Apply server-side authentication and authorization; never rely on client-supplied tenant identifiers or UI hiding.
- Keep an audit trail for sensitive operations, especially fee and attendance changes.
- Use synthetic data for development and demonstrations.
- Do not add real student, guardian, staff or financial information to this repository.
- Never commit secrets, credentials, private keys or environment files.

## Current exclusions

The initial release does not include a parent portal, guardian self-service, parent messaging, online payment gateway, general ledger/accounting, period-wise attendance or a native mobile application.

## Development approach

Implementation will follow the product requirements and the build-first execution roadmap. Technology and architecture decisions will be recorded after repository/environment review and documented technical evaluation. Security, tenant-isolation, data-integrity and recovery tests are release requirements.

## Project documentation

Product requirements, architecture notes, execution roadmaps and other planning documents are maintained separately from this application repository. They are intentionally excluded from Git tracking; this repository is for application source code and its essential developer-facing README.

## Development status

No production deployment or real-school onboarding is implied by this repository. A controlled pilot requires separate school authorization, policy validation, security/privacy review and operational readiness evidence.

## Local development

Requirements: Node.js 24+ and pnpm 11.24.0.

Copy .env.example to .env, run pnpm install, then run pnpm dev.
The web application runs on http://localhost:3000; the API runs on http://localhost:4000.
The API liveness endpoint is GET /api/v1/health. It confirms that the API process responds;
it does not verify database connectivity.

Useful checks: pnpm lint, pnpm typecheck, pnpm test, and pnpm build.

This foundation intentionally has no database connection, migrations, authentication, or school
workflow implementation. Continue using synthetic data only.
