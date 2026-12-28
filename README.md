# Schoovanta

Schoovanta is a school-management platform I'm building around the everyday work of running a school: maintaining student records, organising classes and staff, recording attendance, and keeping track of fee payments.

The aim is to make those workflows dependable and straightforward, with school data kept separate at the server level. The project is under active development; it is not yet a production-ready service.

## What is in the repository

This is a pnpm workspace with two applications and shared packages:

| Path | Responsibility |
| --- | --- |
| `apps/web` | Next.js web application |
| `apps/api` | Express API, authentication, business rules and database access |
| `packages/contracts` | Shared application contracts |
| `packages/database` | Shared database package |
| `packages/config` | Shared TypeScript configuration |
| `packages/ui` | Shared UI package |

The current codebase includes the foundations and workflows for:

- **School setup and access** — institutions, memberships, invitations, roles and permissions.
- **Academic structure** — academic sessions, classes and sections.
- **Student records** — registration, directory/profile data and enrolment lifecycle operations.
- **Staff** — staff records and membership workflows.
- **Attendance** — class/section attendance sessions, records and correction flows.
- **Fees** — fee plans and categories, student fee records, payment entries and receipt-related records. Payments are recorded by the school; there is no online payment gateway.
- **Imports** — import batches and row-level processing.

This list describes code present in the repository, not a claim that every workflow is complete or ready for use by a school. The active V1 requirements and implementation decisions are maintained in the project's planning documents.

## Stack

- **Web:** Next.js 16, React 19 and TypeScript
- **API:** Node.js, Express 5 and TypeScript
- **Database:** PostgreSQL 17 with Drizzle ORM and Drizzle Kit
- **Workspace:** pnpm and Turborepo
- **Validation:** Zod
- **Tests:** Vitest, Supertest and PostgreSQL-backed integration tests

## Run locally

### Requirements

- Node.js 24 or newer
- pnpm 11.24.0
- Docker with Docker Compose

### 1. Install dependencies and configure the environment

Clone the repository, install dependencies and create your local environment file:

```bash
git clone https://github.com/AkhtarRazaMirza/schoovanta.git
cd schoovanta
pnpm install
cp .env.example .env
```

Update the local values in `.env`. In particular, set a local PostgreSQL password and use a unique `AUTH_JWT_SECRET` of at least 32 characters. Keep this file out of Git.

The example configuration points the local database at `localhost:5434`.

### 2. Start PostgreSQL

```bash
docker compose up -d postgres
```

Wait for the container health check to pass before continuing.

### 3. Apply database migrations

```bash
pnpm --filter @schoovanta/api db:migrate
```

### 4. Start the applications

From the repository root:

```bash
pnpm dev
```

The web application is available at [http://localhost:3000](http://localhost:3000), and the API listens at [http://localhost:4000](http://localhost:4000).

The API liveness endpoint is `GET /api/v1/health`. It confirms that the API process responds; it is not a database-readiness check.

## Useful commands

Run these from the repository root unless noted otherwise.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start the web and API development servers |
| `pnpm build` | Build the workspace applications |
| `pnpm lint` | Run ESLint across the workspace |
| `pnpm typecheck` | Run TypeScript checks |
| `pnpm test` | Run the configured unit and API test suites |
| `pnpm format:check` | Check formatting without changing files |
| `pnpm ui:check` | Check the UI lock constraints |

The API also has database-backed tests. They use a disposable PostgreSQL database and are deliberately separate from the default unit-test command:

```bash
pnpm --filter @schoovanta/api test:db
```

Only run that command with the disposable test-database configuration expected by the test suite. Never point integration tests at a database containing real school data.

## Data and security

School data must remain scoped to the authenticated school membership. Tenant boundaries, authentication and authorization are enforced by the API; hiding a screen in the browser is not an access-control mechanism.

A few rules guide development:

- Use synthetic records for local development, tests and demonstrations.
- Do not put real student, guardian, staff or financial information in this repository.
- Do not commit `.env` files, credentials, tokens, private keys or production data.
- Treat fee and attendance changes as sensitive operations and preserve the relevant audit history.
- Keep development-only authentication or preview settings disabled outside local development.

## Project status

Schoovanta is being built in stages. Features, permissions, data rules and release criteria are being verified as implementation progresses. A successful local build or passing test suite is not, by itself, evidence that the product is ready for production or for onboarding a school.

For now, this repository is intended for development and engineering review. Production use requires the remaining product, security, privacy, operational and deployment checks to be completed.

---

Built by [Akhtar Raza](https://github.com/AkhtarRazaMirza).
