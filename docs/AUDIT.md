# Project audit — 4 November 2026

## Scope

Reviewed the backend entry points, authorization, login/session lifecycle, generic CRUD, employees, users, contracts, attendance, schedules, leave balances/approvals, salary formulas, payroll processing, dashboard queries, sample data, frontend routing, color tokens, dependency advisories and deployment configuration.

## Corrected findings

| Finding | Correction |
| --- | --- |
| Employee deletion could execute several irreversible child deletions before failing | Refuse deletion of linked employees; keep history and use inactive status; make generic mutations transactional |
| Paid payslips and their lines were not fully protected in SQL | Strict state/history triggers, child-table protection and restrictive historical foreign keys |
| Salary/history could change through contract edits or employee renaming | Protect paid contract terms and preserve per-payslip employee identity; allow safe contract termination/renewal |
| Application-only duplicate/overlap checks could race | PostgreSQL unique/exclusion constraints for attendance, contracts, leave and payslips |
| A job title was tied to one department while employees/contracts repeated that dependency | Reusable title table plus department/title relationship and composite foreign keys |
| Repeating warning JSON mixed structure with storage | Normalized `payslip_warnings` rows; compatibility summary view for API arrays |
| Old migration strategy reapplied baseline schema at startup | Version ledger, transactional migration runner and advisory locking |
| Email uniqueness was case-sensitive and text was inconsistent | Case-insensitive uniqueness and storage-level text normalization |
| Refresh rotation and login-failure updates were not atomic | User/token locks and transactional session operations |
| Logout/reset only revoked refresh tokens; issued access tokens remained usable | Bind access tokens to a live, unrevoked database session |
| Forced password change was only a client redirect | Block application APIs until password change |
| Employee payslips were redirected into a payroll route they could not open | Dedicated permission-guarded Payslips route |
| React StrictMode could issue duplicate bootstrap refresh requests | Shared single-flight refresh for restoration and retry |
| Invalid dates, payload types and non-finite formulas could produce errors or silent zero amounts | Shared input checks, strict formula failures and readable API responses |
| Payrun metadata/state changes could bypass processing or leave mismatched slips | Restrict generic state changes, protect populated-run metadata and enforce payrun/slip period consistency |
| Validation could trust stale warnings after inputs changed | Recompute every slip at validation inside the locked transaction |
| Fractional/hour leave and half-day/absent attendance could be counted incorrectly | Convert hour leave to roster-day equivalents; account for fractional attendance/leave credits |
| A mid-period renewal could silently drop the earlier contract | Block finalization and require periods split at the contract change date |
| Own leave/allocation could be approved by non-admin approvers | Explicit self-approval guards |
| Seed data was random, had contracts before employment, missing bank details, and attendance on leave | Repeatable synthetic dataset, coherent dates, explicit fake banking, reserved email domain and consistent approved leave |
| `setup` reset existing data | Safe empty-database seed; keep destructive reset explicit and disabled in production |
| Environment loading depended on working directory | Resolve repository `.env` centrally |
| Production had no combined frontend/API server or cloud manifest | Production static serving, container, Render Blueprint, health checks and shutdown handling |
| Dependencies had known advisories | Patched direct/transitive versions with a refreshed lockfile |
| Dashboard included cancelled slips and misleading paid labels | Exclude cancelled payroll and label calculated totals as net payroll |
| UI used an unrelated indigo palette | Apply requested six-color brand to UI, charts and PDFs, with accessible focus/status styling |

## Verification

`npm test` includes the existing unit cases and tests using the real application routes and PostgreSQL engine through an isolated PGlite database. It applies migrations twice, seeds twice, inspects data consistency, rejects invalid SQL writes, verifies rollback, exercises login/forced password change/logout/refresh, processes a payrun and checks the PDF response.

`npm run build` builds the production frontend. `npm audit` checks installed dependency advisories. `git diff --check` checks patch whitespace. Final check results are reported with the completed change.

Initial audit result: **68 tests passed, zero failed; production build passed; dependency audit found zero known vulnerabilities; patch whitespace checks passed.** The isolated dataset contained 25 employees, 34 contracts, 2,580 attendance entries, 18 leave requests, 12 payruns and 133 payslips for the fixed audit date. Allocation top-up tests confirm that consumed leave is attributed only once, oldest grant first.

Manual browser checking was stopped at the user's request. The user owns the remaining visual/interaction review. The temporary preview uses disposable synthetic data.

## Portfolio demo follow-up — 4 November 2026

The repository subsequently contained committed merge-conflict markers in ten source/configuration files. These were resolved while retaining history protection, input validation, hierarchy guards, normalized job positions, batched seed inserts and parallel dashboard reads. A batched seed insert bypassed the active transaction; it now uses the transaction-aware query helper. Deployment secrets were removed from the current template; previously exposed database and SMTP credentials still require provider-side rotation because Git history contains them.

Added opt-in one-click Admin and Employee demos, a separate read-only demo administrator, and a persisted `users.is_demo` flag. Shared profiles cannot mutate business data, change passwords or send email. The private administrator keeps full permissions. Account caches now clear across session changes, route guards use explicit scopes, first-password-change redirects are enforced, and employee login lands on their own profile.

Follow-up validation: **69 backend/database tests and 2 automated browser journeys passed; the production build passed and the dependency audit reported zero known vulnerabilities.** Chromium journeys cover both demo buttons, same-browser account switching, refresh restoration, denied admin pages for employees, private admin and sample employee password sign-in, PDF download, and the mobile profile. The README includes **24 distinct real screenshots**, generated from a fixed synthetic dataset; the capture manifest records their hashes. All image links, hashes and viewport widths were checked. Manual browser review was not resumed. See [screenshot workflow](SCREENSHOTS.md).

## Boundaries and remaining verification

The deployment template was subsequently switched at the user's request to **Render Free + Neon Free**. It no longer creates a paid Render database or uses a paid pre-deploy command. The existing startup still applies migrations and conditionally seeds before listening. Connection setup, cold starts, SMTP limits and free usage allowances are documented in [the deployment guide](DEPLOYMENT.md). Cloud accounts and deployment remain user steps; no resources were provisioned or existing database credentials used.

- No review can establish that software has no possible issues. These checks cover identified regressions and the workflows described above.
- Docker's Linux engine was unavailable during this audit. SQL/functions/constraints ran in PGlite (real PostgreSQL compiled to WebAssembly). PGlite uses one connection; this does **not** validate PostgreSQL 16 multi-connection concurrency or the production container. Run the same suite against an **empty disposable** PostgreSQL database named with `test` or `audit` by setting `TEST_DATABASE_URL`, and build the Docker image before release.
- The included GitHub Actions workflow performs that PostgreSQL 16 run and Docker build after push. It has not run remotely during this local audit.
- Existing local/cloud records were not reset or overwritten. An old database may have duplicates or inconsistent history that intentionally prevents a new constraint from being installed. Run the read-only audit, back up and review those records before upgrading.
- Cloud hosting was prepared, not provisioned. A hosting account, repository push and deployment are still required for a live resume URL.
- Historical payroll snapshots intentionally store calculation results and identity. Strictly removing all derived historical values would make paid records depend on mutable inputs; this is not claimed as perfect, exception-free 3NF.
- Salary PF/PT/TDS examples are illustrative formulas, not a statutory payroll/tax compliance engine. Rates and applicability require domain-specific implementation before real payroll use.
- Contract changes inside a pay period require separate periods. Leave is booked in half-unit increments; requests distribute duration across their scheduled dates. No holiday calendar, overnight schedule intervals or arbitrary split-shift attendance model is implemented.
- SSO, MFA, password-reset email, a comprehensive audit-event ledger, multi-company/multi-currency accounting and durable object-storage archives remain outside this portfolio project's scope.
- SMTP delivery requires configured credentials and a mail server. Tests do not send real email.
