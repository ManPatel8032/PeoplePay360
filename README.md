# PeoplePay360

HR and payroll application with role-based access, employee management, contract history, working schedules, attendance, leave approvals, salary rules, payruns and PDF payslips.

**Stack:** React 18, React Router, Vite, Recharts, Node.js 22, Express and PostgreSQL 16. Production serves the frontend and API from one origin. PostgreSQL remains the durable source of truth; the application container is replaceable.

## Run locally

Use Node **22.12 or later**, npm and Docker Desktop with the Linux engine running.

```powershell
Copy-Item .env.example .env
npm run setup
npm run dev
```

`setup` installs dependencies and seeds an empty database. It **does not reset an existing database**. Frontend: http://localhost:5173. API health: http://localhost:3000/api/health.

For a disposable preview that does not need Docker and never connects to your configured database:

```powershell
npm ci
npm run preview:demo
```

Open http://localhost:4173. Temporary preview login: `admin@peoplepay360.example` / `PreviewOnly360!`. Preview data disappears when the process stops. PGlite is a development/test dependency, not the cloud database.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local frontend and API |
| `npm run build` | Build the frontend for production |
| `npm start` | Start the production application |
| `npm test` | Unit tests and isolated PostgreSQL-engine/API integration tests |
| `npm run db:migrate` | Apply pending versioned migrations atomically |
| `npm run db:audit` | Read-only checks on an existing database, including legacy schemas |
| `npm run seed` | Populate an empty database; preserve existing employees |
| `npm run reset` | **Destructive:** recreate the local schema and sample data; disabled in production |
| `npm run db:up` / `npm run db:down` | Start/stop local Docker services |
| `npm run db:nuke` | **Destructive:** delete the local database volume |
| `npm run db:export -- C:\backups\peoplepay360.dump` | Create a portable PostgreSQL backup |
| `npm run db:restore -- C:\backups\peoplepay360.dump` | Restore into an empty database selected by `DATABASE_URL` |

## Sample data

The seed creates **25 synthetic employees**, six departments, three schedules, 34 contracts, four leave types, annual allocations, approximately six months of attendance, 18 leave requests, ten paid historical payruns and two current draft payruns. Attendance counts vary with the seed date.

Random attendance uses a repeatable generator. Set `SEED_DATE=2026-11-04` to reproduce the audit dataset. Emails use the reserved `.example` domain, phone numbers follow one format, and bank account identifiers are explicitly fictional `DEMO-…` values. Approved leave does not coincide with seeded attendance; historical contracts start at employment; historical paid slips have no blocking warnings.

Local accounts use `SEED_PASSWORD` from `.env`, normally `Password123!`, and require a password change. Production requires separate `ADMIN_PASSWORD` and `SEED_PASSWORD` values of at least 12 characters.

| Account | Role |
| --- | --- |
| `admin@peoplepay360.example` | Admin, no employee record |
| `rohini.deshpande@peoplepay360.example` | Admin, Managing Director |
| `meera.joshi@peoplepay360.example` | HR Manager |
| `arjun.patel@peoplepay360.example` | Payroll Manager |
| `ishita.banerjee@peoplepay360.example` | Payroll User |
| `rohan.mehta@peoplepay360.example` | Employee |

There are 13 accounts. Some employees deliberately have no login; a user may have no employee record. An org-chart manager on the Employee role retains Employee permissions. HR has no payroll access, Employees can read their own payslips, and only Admin manages accounts. Payroll processing also enforces self-payroll and role hierarchy restrictions.

## Database and deployment

- [Database design and normalization](docs/DATABASE.md)
- [Cloud deployment and data transfer](docs/DEPLOYMENT.md)
- [Audit findings, validation and remaining boundaries](docs/AUDIT.md)

Run `db:audit` and take a backup before migrating existing data. Migrations fail and roll back on conflicting records instead of deleting history or choosing arbitrary winners.

The palette uses `#0454d9`, `#80ccf3`, `#2478b8`, `#a86d53`, `#93aabf` and `#3c4c5c`, with lighter surfaces and readable semantic status colors defined in `frontend/src/styles.css`.

`PLAN.md` is the historical implementation plan. The documents linked above describe the current behavior.
