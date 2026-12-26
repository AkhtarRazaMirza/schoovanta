# Schoovanta

**A clearer workspace for the everyday work of running a school.**

Schoovanta is a multi-tenant school-management application built around the operational work schools need to handle consistently: school setup, academic structure, staff access, student records and daily attendance.

[![CI](https://github.com/AkhtarRazaMirza/schoovanta/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/AkhtarRazaMirza/schoovanta/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-11.24.0-F69220?logo=pnpm&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)

> **Development status:** Active development. The repository contains working application flows and automated tests, but it is not a declaration of production readiness or approval for real-school onboarding. Use synthetic data in development and testing.

## What is in the application

The current codebase includes the following areas:

- **School and academic setup** — institution onboarding, academic sessions, classes, sections and class/section offerings.
- **Staff access** — invitations, school memberships, role-based permissions and membership lifecycle controls.
- **Student records** — registration, student directory and profiles, guardian relationships and verification, enrolment, promotion, transfer and withdrawal workflows.
- **Attendance** — date-based attendance sessions, records and controlled correction/cancellation workflows.
- **Platform operations** — platform-level administration and audit-oriented controls.
- **API and web applications** — a Next.js web client and an Express API backed by PostgreSQL.

Some modules and screens may be intentionally unavailable or restricted in the current release. In particular, legacy finance endpoints are deliberately disabled. Do not interpret the presence of fee-related schema or UI routes as evidence that fee collection or a complete finance workflow is enabled.

## Technology

| Layer      | Technology                         |
| ---------- | ---------------------------------- |
| Web        | Next.js 16, React 19, TypeScript   |
| API        | Node.js 24+, Express 5, TypeScript |
| Database   | PostgreSQL 17, Drizzle ORM         |
| Validation | Zod                                |
| Workspace  | pnpm workspaces, Turborepo         |
| Quality    | ESLint, Prettier, Vitest           |
| CI         | GitHub Actions                     |

The repository is organized as a pnpm monorepo:

```text
apps/
  web/          Next.js application
  api/          Express API, database schema, migrations and tests
packages/
  config/       Shared TypeScript and tooling configuration
  contracts/    Shared application contracts
  database/     Shared database package
  ui/           Shared UI package
scripts/        Repository-level verification scripts
```

## Getting started

### Prerequisites

- Node.js 24 or newer
- pnpm 11.24.0
- Docker with Docker Compose
- Git

### 1. Clone and install

```bash
git clone https://github.com/AkhtarRazaMirza/schoovanta.git
cd schoovanta
pnpm install
```

### 2. Configure the environment

Copy the example environment file and replace the local development placeholders:

```bash
cp .env.example .env
```

Generate a unique JWT signing secret of at least 32 characters. Set a local PostgreSQL password and make sure the `DATABASE_URL` password matches it. Keep real credentials in your local environment only; never commit `.env` or production secrets.

### 3. Start PostgreSQL

Use the repository's Docker Compose configuration:

```bash
docker compose up -d
```

Confirm that PostgreSQL is accepting connections before running migrations.

### 4. Apply database migrations

```bash
pnpm --filter @schoovanta/api db:migrate
```

### 5. Start the applications

```bash
pnpm dev
```

The local applications use these default addresses:

- Web: http://localhost:3000
- API: http://localhost:4000
- API liveness: http://localhost:4000/api/v1/health

The health endpoint reports API process liveness; it is not a database-readiness or full dependency-health check.

For a local school workspace, follow the current bootstrap procedure and its safeguards in the environment example and API scripts. Do not enable development authentication bypass outside an isolated local/test environment.

## Quality checks

Run the checks from the repository root:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm ui:check
```

The API test commands distinguish fast unit/API coverage from tests that require a disposable PostgreSQL database:

```bash
pnpm --filter @schoovanta/api test:unit
pnpm --filter @schoovanta/api test:db
pnpm --filter @schoovanta/api test:db:people
```

Database integration tests must run only against a disposable test database. Follow the explicit safeguards in the test setup; never point a test command at a development, staging or production database.

GitHub Actions runs formatting, lint, type checking, unit/API tests, PostgreSQL integration tests, a production build and a guarded clean-database migration verification.

## Security and data handling

School systems handle information about children, families, staff and finances. Treat that data with care.

- Keep tenant boundaries enforced by the API and database layer; client-side filtering is not an authorization boundary.
- Use server-side permission checks for every protected operation.
- Preserve audit history for sensitive actions and avoid destructive edits to historical records.
- Use synthetic data in local development, screenshots, tests and issue reports.
- Never commit passwords, tokens, private keys, database dumps or personal student/guardian data.
- Report suspected vulnerabilities privately. See [SECURITY.md](SECURITY.md).

These are project principles, not a substitute for an independent security, privacy, legal or operational review.

## Project documentation

- [Architecture overview](ARCHITECTURE.md)
- [Contributing guide](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Issue templates](.github/ISSUE_TEMPLATE/)

## Current limitations

This repository is under active development. A passing CI run demonstrates that the configured checks passed for that commit; it does not establish that every workflow is complete, that the system is production-ready, or that it meets every school's legal and operational requirements.

Before any production use, the project needs a documented release decision, deployment and recovery procedures, privacy and security review, operational monitoring, and school-specific policy validation.

## License

No open-source license is currently declared. Unless and until a license is added, the source is made available on GitHub without an express grant of permission to reuse, modify or redistribute it.
