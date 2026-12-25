# Security policy

Schoovanta is an active development project. Security reports are welcome, especially reports involving tenant isolation, authentication, authorization, personal data exposure or unsafe data lifecycle behaviour.

## Supported versions

There is no formal release/support matrix yet. For now, report vulnerabilities against the latest code on the default branch and include the affected commit or release when known.

## Reporting a vulnerability

Please do not publish exploitable vulnerability details, credentials, personal data or proof-of-concept access to real school records in a public issue.

Use GitHub's private vulnerability reporting feature for this repository if it is enabled. If private reporting is unavailable, contact the repository owner through a private channel before sharing technical details publicly.

Include:

- A concise description and potential impact.
- The affected commit, route, module or configuration.
- Reproduction steps using synthetic data only.
- Any practical mitigation, if known.

Do not test against systems, accounts or data that you do not own or have explicit permission to assess.

## Response expectations

This is a maintainer-managed development project and does not currently publish a guaranteed response or remediation SLA. The maintainer will assess reports, request clarification where needed and coordinate disclosure after a fix or mitigation is available.

## Data handling

Never attach real student, guardian, staff or financial records to a report. Redact tokens, session cookies, passwords, email addresses and other identifying information from logs and screenshots.
