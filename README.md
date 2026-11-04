<p align="center">
  <img src="docs/assets/peoplepay360-banner.svg" alt="PeoplePay360 — From employee records to every payslip" width="100%" />
</p>

<p align="center">
  <strong>A connected workspace for people, time, leave and payroll.</strong><br />
  React · Node.js · Express · PostgreSQL · Docker
</p>

<p align="center">
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="#product-tour">Product tour</a> ·
  <a href="#engineering-highlights">Engineering</a> ·
  <a href="#run-locally">Local setup</a> ·
  <a href="docs/DEPLOYMENT.md">Deploy</a>
</p>

![Payroll dashboard with salary trends, department costs and operational insights](docs/screenshots/02-dashboard.png)

## Why PeoplePay360?

An employee's contract defines their pay. Their schedule defines a working day. Attendance and leave change the calculation. PeoplePay360 connects these records in one application, so a payslip can be traced back to the data and rules behind it.

Built as a portfolio project, it includes both an administrative workspace and an employee self-service experience, backed by a relational database and real API workflows.

| People | Operations | Payroll | Showcase |
| :--- | :--- | :--- | :--- |
| 25 synthetic employees | 6 departments, 3 schedules | 6 months of sample history | One-click Admin & Employee access |
| 5 permission roles | Attendance and leave workflows | Formula-based salary rules | Reproducible screenshots and tests |

## Try the demo

**Public deployment: pending.** The project runs locally now; a hosted URL will be added after deployment. The screenshots below come from the working local application.

```bash
npm ci
npm run preview:demo
```

Open **[localhost:4173](http://localhost:4173)** and choose a demo profile. No Docker, signup or password is needed for this temporary preview.

| Login option | What you can explore |
| :--- | :--- |
| **Admin demo** | Payroll dashboard, all sample employees, contracts, attendance, leave, schedules, payruns, salary configuration and account overview |
| **Employee demo** | Rohan Mehta's own profile, contracts, attendance, leave balances and payslips, including PDF downloads |
| **Private administrator** | Full account and workflow management through the regular email/password form |

Shared demo profiles are **read-only**. The employee profile cannot access other employees' records. The public Admin demo is a separate account from the private administrator and cannot change data, reset passwords or send email.

For the disposable preview only, the private administrator is `admin@peoplepay360.example` with password `PreviewAdmin360!`. The sample employee also supports email/password login as `rohan.mehta@peoplepay360.example` / `PreviewOnly360!`. These preview credentials are **not production credentials**. Data resets when this preview process stops.

**A two-minute walkthrough:** open Admin demo → review the dashboard → open an employee → inspect a paid payroll batch and its salary breakdown → sign out → open Employee demo → download a personal payslip.

## Product tour

**24 distinct captures** show the real application with fictional data. The dashboard is shown above; expand each group below for the remaining views. Click any image to inspect it at full size.

<details open>
<summary><strong>01 · Sign in and employee self-service</strong></summary>

| Choose your perspective | Your employee workspace |
| :---: | :---: |
| [![Admin and Employee demo entry points](docs/screenshots/01-demo-login.png)](docs/screenshots/01-demo-login.png) | [![Rohan Mehta's self-service profile](docs/screenshots/20-employee-self-service.png)](docs/screenshots/20-employee-self-service.png) |
| Personal attendance | Leave balances and requests |
| [![Employee attendance history](docs/screenshots/21-my-attendance.png)](docs/screenshots/21-my-attendance.png) | [![Employee leave balances](docs/screenshots/22-my-leave.png)](docs/screenshots/22-my-leave.png) |
| Personal payslip history | Mobile profile |
| [![Employee payslip history](docs/screenshots/23-my-payslips.png)](docs/screenshots/23-my-payslips.png) | [![Employee profile on mobile](docs/screenshots/24-mobile-profile.png)](docs/screenshots/24-mobile-profile.png) |

</details>

<details>
<summary><strong>02 · People and access management</strong></summary>

| Searchable employee directory | Employee cards |
| :---: | :---: |
| [![Employee directory](docs/screenshots/03-employee-directory.png)](docs/screenshots/03-employee-directory.png) | [![Employee kanban view](docs/screenshots/04-employee-kanban.png)](docs/screenshots/04-employee-kanban.png) |
| Connected employee profile | Accounts and roles |
| [![Employee profile and linked records](docs/screenshots/05-employee-profile.png)](docs/screenshots/05-employee-profile.png) | [![User administration](docs/screenshots/19-user-administration.png)](docs/screenshots/19-user-administration.png) |

</details>

<details>
<summary><strong>03 · Contracts, attendance and working schedules</strong></summary>

| Contract history | Time and attendance |
| :---: | :---: |
| [![Effective-dated employment contracts](docs/screenshots/06-contracts.png)](docs/screenshots/06-contracts.png) | [![Attendance records and working hours](docs/screenshots/07-attendance.png)](docs/screenshots/07-attendance.png) |
| Working schedules | Shift and break details |
| [![Schedule overview](docs/screenshots/11-schedules.png)](docs/screenshots/11-schedules.png) | [![Weekly schedule details](docs/screenshots/12-schedule-details.png)](docs/screenshots/12-schedule-details.png) |

</details>

<details>
<summary><strong>04 · Leave policies, allocations and requests</strong></summary>

| Requests and balances | Allocations |
| :---: | :---: |
| [![Leave requests](docs/screenshots/08-leave-requests.png)](docs/screenshots/08-leave-requests.png) | [![Leave allocations](docs/screenshots/09-leave-allocations.png)](docs/screenshots/09-leave-allocations.png) |

![Leave types and policy configuration](docs/screenshots/10-leave-types.png)

</details>

<details>
<summary><strong>05 · Payroll processing and salary configuration</strong></summary>

| Monthly payruns | Paid batch details |
| :---: | :---: |
| [![Monthly payroll batches](docs/screenshots/13-payruns.png)](docs/screenshots/13-payruns.png) | [![Paid payrun with employee totals](docs/screenshots/14-payrun-detail.png)](docs/screenshots/14-payrun-detail.png) |
| Payslip register | Itemized salary computation |
| [![Paid payslip register](docs/screenshots/15-payslips.png)](docs/screenshots/15-payslips.png) | [![Payslip earnings and deductions](docs/screenshots/16-payslip-detail.png)](docs/screenshots/16-payslip-detail.png) |
| Salary structures | Ordered calculation rules |
| [![Reusable salary structures](docs/screenshots/17-salary-structures.png)](docs/screenshots/17-salary-structures.png) | [![Salary rules and formulas](docs/screenshots/18-salary-rules.png)](docs/screenshots/18-salary-rules.png) |

</details>

The visual system uses **`#0454d9` · `#80ccf3` · `#2478b8` · `#a86d53` · `#93aabf` · `#3c4c5c`** with light surfaces, visible focus states and semantic status colors.

## Engineering highlights

- **Permissions enforced on the server.** Five roles have explicit capabilities. Employee queries are limited to their own records; HR access does not imply payroll access. Public demo accounts retain their role's visibility with all writes blocked.
- **Payroll with a controlled lifecycle.** Draft → computed → validated → paid. Validation rechecks source data; errors block finalization. Finalized salary lines and employee details are preserved as historical snapshots.
- **Integrity inside PostgreSQL.** Foreign keys, unique keys, checks and exclusion constraints protect relationships, date ranges and overlapping contracts, leave, shifts and payslips. Multi-step operations use transactions.
- **Configurable calculations.** Ordered fixed, percentage and formula rules support regular and contractor structures, salary proration, overtime and loss of pay. Invalid formula dependencies produce blocking errors.
- **Schedules drive time calculations.** Working hours are derived from roster lines and breaks. Half-days and hourly leave use the employee's applicable schedule.
- **Sessions with revocation.** Password hashing, failed-login lockouts, rotating refresh cookies and server-checked sessions support password changes and logout. Frontend caches are cleared across account changes.
- **Portable deployment.** One Docker application serves the frontend and API, while managed PostgreSQL stores durable data. Versioned migrations, database audits and backup/restore commands are included.

### Architecture

```mermaid
flowchart LR
    Visitor[Admin or Employee] --> UI[React application]
    UI -->|Same-origin API| API[Express API]
    API --> Access[Authentication and permissions]
    Access --> HR[People, contracts, attendance and leave]
    Access --> Payroll[Payroll calculation and validation]
    HR --> DB[(PostgreSQL)]
    Payroll --> DB
    Payroll --> PDF[PDF payslips]
    PDF -. Optional delivery .-> Mail[SMTP or local outbox]
```

| Layer | Technology |
| :--- | :--- |
| Interface | React 18, React Router, Vite, Recharts, CSS |
| API | Node.js 22, Express, Zod |
| Database | PostgreSQL 16, versioned SQL migrations, `btree_gist` |
| Authentication | bcrypt, JWT access tokens, rotating httpOnly refresh cookies |
| Documents | PDFKit, Nodemailer |
| Verification | Node test runner, isolated PGlite integration tests, Playwright |
| Delivery | Docker, Render Free + Neon Free, GitHub Actions |

The core data model separates accounts, employees, departments, positions, contracts, schedules, leave and payroll. Job titles can belong to multiple departments through a join table. Historical payslip snapshots deliberately preserve the values used when pay was finalized. See [database design](docs/DATABASE.md) for relationships and normalization decisions.

## Run locally

### Persistent development database

Requires **Node.js 22.12+**, npm and Docker Desktop with its Linux engine running.

```bash
# Copy .env.example to .env, then:
npm run setup
npm run dev
```

On PowerShell, copy the template with `Copy-Item .env.example .env`; on macOS/Linux, use `cp .env.example .env`.

Open [localhost:5173](http://localhost:5173). The API health endpoint is [localhost:3000/api/health](http://localhost:3000/api/health). Setup seeds an empty database and preserves existing employee data.

| Local account | Role | Initial password |
| :--- | :--- | :--- |
| `admin@peoplepay360.example` | Private Admin | `ADMIN_PASSWORD`, or `SEED_PASSWORD` if unset locally |
| `rohan.mehta@peoplepay360.example` | Employee | `SEED_PASSWORD` |
| `meera.joshi@peoplepay360.example` | HR Manager | `SEED_PASSWORD` |
| `arjun.patel@peoplepay360.example` | Payroll Manager | `SEED_PASSWORD` |
| `ishita.banerjee@peoplepay360.example` | Payroll User | `SEED_PASSWORD` |

The local template uses `SEED_PASSWORD=Password123!` and requires a first password change. For public demo buttons on a **synthetic showcase database**, set both `DEMO_READ_ONLY=true` and `DEMO_LOGIN_ENABLED=true`, then run `npm run seed` and restart. This provisions a separate demo administrator and marks Rohan's account as a shared demo profile without resetting employee data.

### Useful commands

| Command | Purpose |
| :--- | :--- |
| `npm run preview:demo` | Disposable, Docker-free demo on port 4173 |
| `npm run build` / `npm start` | Build and serve the production application |
| `npm test` | Backend logic, SQL integrity and real API integration tests |
| `npm run test:ui` | Automated Admin and Employee browser journeys |
| `npm run screenshots` | Regenerate the README gallery from isolated sample data |
| `npm run db:migrate` | Apply pending versioned migrations |
| `npm run db:audit` | Read-only checks of the configured database |
| `npm run db:export -- ./backup.dump` | Export a portable PostgreSQL backup |
| `npm run db:restore -- ./backup.dump` | Restore into an empty target database |

Install the screenshot browser once with `npx playwright install chromium`. Browser tests build the app and create a temporary database on port **4183**, independently of your normal database. See [screenshot capture notes](docs/SCREENSHOTS.md).

`npm run reset` and `npm run db:nuke` are destructive local maintenance commands. They are not required for normal setup.

## Sample data and verification

The seed provides 25 fictional employees, 34 contracts, four leave types, annual allocations, attendance history, leave requests, ten paid historical payruns and two draft batches. A fixed seed date makes the showcase reproducible; email addresses use `.example` and bank identifiers use `DEMO-…` values.

Automated coverage includes real admin/employee login, session refresh and logout, row visibility, demo write restrictions, migration repeatability, seed consistency, transaction rollback, overlapping-record rejection, leave balances, payroll finalization and PDF generation. Browser checks also switch from Admin to Employee in the same session to catch stale account data.

PGlite provides an isolated PostgreSQL engine for local tests and previews. Durable deployments use PostgreSQL; CI is configured to run the database suite against PostgreSQL 16. A local preview does not establish that a cloud deployment has succeeded. See the [audit report](docs/AUDIT.md) for verified results and remaining boundaries.

## Deploy and share

The included [Render Blueprint](render.yaml) uses a **Render Free web service** connected to a **Neon Free PostgreSQL database**. Create an empty Neon project, copy its direct connection URL into Render's `DATABASE_URL` prompt, and deploy the Blueprint. It generates private passwords automatically and enables both public demo profiles. Database migrations and initial sample data run at startup.

This setup can run for **$0 within the providers' free allowances**. Render sleeps after 15 idle minutes and may take about a minute to reopen; Neon also suspends idle compute while retaining the database. See [Render's free limits](https://render.com/docs/free) and [Neon's Free plan](https://neon.com/pricing). No paid Render database is created.

Follow the [deployment guide](docs/DEPLOYMENT.md), verify both demo buttons on the hosted app, then add the resulting HTTPS URL to this README and your resume. Production secrets belong in the hosting provider's environment settings. Do not publish private admin credentials or real employee data.

## Repository guide

```text
backend/src/             API, business rules, seed and database utilities
backend/src/migrations/  Ordered SQL migrations
backend/test/           Backend and database regression tests
frontend/src/           Pages, shared components and authentication
e2e/                    Automated browser journeys and screenshot capture
docs/screenshots/       Real product screenshots and capture manifest
docs/                   Database design, deployment and audit notes
```

Built to demonstrate an end-to-end HR and payroll workflow. Salary rules are configurable examples, not a certification of statutory payroll compliance.
