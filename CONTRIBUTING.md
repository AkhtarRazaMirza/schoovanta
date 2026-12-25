# Contributing to Schoovanta

Thank you for taking the time to improve Schoovanta. Contributions should make the application safer, easier to maintain and more useful to school teams.

## Before you start

1. Read the project overview in [README.md](README.md) and the [architecture overview](ARCHITECTURE.md).
2. Check open issues and pull requests before starting work.
3. For product or permission changes, confirm the intended behaviour before changing implementation.
4. Do not include real student, guardian, staff or school financial data in examples, tests, screenshots or issue reports.

For substantial changes, open an issue or draft pull request first so the scope and acceptance criteria are clear.

## Development setup

Use the prerequisites and environment setup in [README.md](README.md). Keep local credentials in `.env`; never commit them.

## Branches and commits

- Create a focused branch from the latest `main`, for example `feat/student-search` or `fix/attendance-date-validation`.
- Keep each pull request focused on one logical change.
- Use clear commit messages that describe the change, such as `fix(api): reject cross-tenant student lookups`.
- Do not rewrite shared branch history or force-push over another contributor's work.

## Engineering expectations

- Keep tenant isolation and server-side authorization intact.
- Validate untrusted input at the API boundary.
- Prefer explicit domain rules and readable code over clever abstractions.
- Preserve historical records; use lifecycle transitions rather than destructive updates where history matters.
- Add or update tests for behaviour changes, including negative and cross-tenant cases where applicable.
- Keep API contracts and web behaviour aligned.
- Do not introduce a dependency for a problem that can be solved cleanly with the existing stack.

## Required checks

Run the relevant checks before requesting review:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm ui:check
```

For database changes, also run the relevant PostgreSQL integration tests against a disposable PostgreSQL 17 database and verify the migration chain from a clean database. Never use a shared or production database for test execution.

## Pull request checklist

- [ ] The change has a clear problem statement and scope.
- [ ] The implementation follows existing architecture and permission boundaries.
- [ ] Tests cover the new behaviour and important failure cases.
- [ ] Database changes include reviewed migrations and clean-database verification.
- [ ] Documentation and examples are updated where needed.
- [ ] No secrets or real personal data are included.
- [ ] All relevant quality checks have been run and their results are reported.
- [ ] Known limitations and follow-up work are stated honestly.

A reviewer should be able to understand what changed, why it changed, how it was tested and what remains out of scope.
