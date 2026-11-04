# Cloud deployment

## Included deployment

`Dockerfile` builds the React frontend, retains production dependencies, serves it from Express and runs as a non-root user. `render.yaml` describes one web service and a private PostgreSQL 16 database. Migrations run before deployment; `/api/health` checks actual database connectivity. Deployment has not been performed from this workspace.

The Blueprint uses paid service/database plans for a persistent portfolio demo. Review the provider's current charges before creating it. The configuration follows the [Render Blueprint reference](https://render.com/docs/blueprint-spec) and [health-check guidance](https://render.com/docs/health-checks).

## Publish on Render

1. Commit this project and push it to your GitHub repository. Never include `.env`, database dumps, outbox PDFs or real HR data.
2. In your Render account, create a Blueprint from that repository and review the resources in `render.yaml`.
3. Set `SEED_PASSWORD` to a strong demo password of at least 12 characters. Render generates a separate `ADMIN_PASSWORD` and `JWT_SECRET`. Do not share either generated secret.
4. Deploy. `SEED_ON_BOOT=true` populates an empty database once. It does not overwrite existing employees, and production reset is disabled.
5. Sign in as `arjun.patel@peoplepay360.example` using the demo password. `DEMO_READ_ONLY=true` makes non-admin accounts read-only and disables shared-account password changes. The API and UI both enforce those permissions.
6. Share the resulting HTTPS app URL, demo email and demo password on your resume/project README. Keep the generated admin credential private.
7. After initial setup, set `SEED_ON_BOOT=false` to avoid unnecessary startup checks. Persist PostgreSQL, not application-container files.

The admin account uses `admin@peoplepay360.example`, the separate `ADMIN_PASSWORD`, and a forced first password change. Non-admin demo accounts skip forced password change only in read-only showcase mode. For a private, fully editable evaluation, set `DEMO_READ_ONLY=false` and provide individually managed accounts.

Production uses the same address for frontend and API, so httpOnly refresh cookies work without third-party-cookie dependencies. `TRUST_PROXY=1` applies to this one-proxy configuration; adapt it to the actual proxy chain on another host. `ALLOW_DEV_AUTH` remains off and cannot enable impersonation in production.

## Other providers

Any Docker host plus PostgreSQL 16+ can run this application. Set `DATABASE_URL`, `JWT_SECRET` (at least 32 random characters), `NODE_ENV=production`, and `PORT`. For external providers requiring TLS, use `DATABASE_SSL=true` with a valid trusted certificate; certificate verification is retained. Allow the database role to create `btree_gist`, or ask the database owner to install that extension first.

Build/run example, with secrets supplied by the host rather than baked into the image:

```text
docker build -t peoplepay360 .
docker run --env-file .env.production -p 3000:3000 peoplepay360
```

Use the production environment template in `.env.example`. Never publish the default local database connection/password.

## Transfer existing data

PostgreSQL already has a portable cloud format. There is no need to convert relational payroll data to JSON, SQLite or spreadsheets.

Install PostgreSQL **16 client tools** (or clients compatible with both servers) and put `pg_dump`/`pg_restore` on PATH. The Docker image includes them. With `.env` pointing at the source:

```powershell
npm run db:audit
npm run db:export -- C:\backups\peoplepay360.dump
```

Choose a new backup filename. The export uses PostgreSQL custom format without ownership/ACL metadata; credentials are passed in the child environment, not command-line arguments. Backups contain account hashes, sessions and payroll data: keep them private and never commit them.

Create a **new, empty** target database and point `DATABASE_URL` to it. Do not point the restore at a running application's database. Do not seed or migrate the target before restoring a complete backup.

```powershell
npm run db:restore -- C:\backups\peoplepay360.dump
npm run db:audit
npm run db:migrate
```

Restore is transactional and fails on errors; it does not run `--clean` or drop existing schemas. Review and resolve any legacy audit findings before migration. Prefer synthetic seed data for a public portfolio. Real employee records must not become your public demo dataset.

Render's supplied database blocks external connections. To transfer into it, run the restore through the service shell/internal network, or temporarily allow only your own IP and remove that allowance afterward.

## Email and files

Payslip downloads are generated on demand and do not depend on local disk. SMTP is optional; configure it through private host environment variables to deliver mail. Without SMTP the app writes PDFs to ignored `backend/outbox/`. This outbox is temporary on a cloud container and is not durable storage. Use SMTP for delivery, or add object storage if durable delivery archives become a requirement.

## Resume example

**PeoplePay360 — HR & Payroll Platform** · React, Node.js, PostgreSQL, Docker

Built an HR and payroll platform with role-based access, effective-dated contracts, attendance and leave approvals, configurable salary rules and PDF payslips. Added normalized relational data, transactional payroll processing, database-enforced overlap/history protection and automated API integration tests. Deployed with a managed PostgreSQL database. *(Use the last sentence only after you have actually deployed it.)*
