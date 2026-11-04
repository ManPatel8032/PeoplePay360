# Free cloud deployment — Render + Neon

## Included deployment

`Dockerfile` builds the React frontend, retains production dependencies, serves it from Express and runs as a non-root user. `render.yaml` creates one **Render Free web service** in Singapore. You create a separate **Neon Free PostgreSQL 16 database** and provide its connection URL. Deployment has not been performed from this workspace.

The Blueprint does not create a Render database, disk, worker or other paid resource. The existing application startup runs versioned migrations and seeds an empty database before accepting requests; a paid pre-deploy command is not needed. `/api/health` checks actual database connectivity.

## 1. Create the free database

1. Sign in to [Neon](https://console.neon.tech) and stay on the **Free** plan.
2. Create a **new, empty** project, such as `peoplepay360-demo`, with PostgreSQL **16**. Choose AWS Singapore to match the app's region when available; otherwise use a nearby region or change the Blueprint's `region` before its first deployment.
3. Keep the default database and owner role. The application creates its own schema and sample data. Neon's supported extensions include the required [`btree_gist`](https://neon.com/docs/extensions/pg-extensions).
4. Click **Connect**. Select the project's main branch and database, then turn **Connection pooling off** to obtain the **direct** connection string. This app already maintains a small connection pool and uses connection-level timezone settings and transactional migrations. See [Neon's connection guide](https://neon.com/docs/connect/connect-from-any-app).
5. Copy the entire `postgresql://...` URL. Paste it only into Render's private `DATABASE_URL` field in the next section. Keep its SSL parameters. Do not put the real URL in Git, the README or this chat.

If reusing the previously exposed Neon project, reset its database role password first and obtain a new URL. A new project avoids mixing the public sample dataset with existing records.

## 2. Deploy the free application

1. Commit this project and push it to your GitHub repository. Never include `.env`, database dumps, outbox PDFs or real HR data.
2. In the [Render dashboard](https://dashboard.render.com), select **New → Blueprint**, connect your GitHub repository and choose the branch containing these changes. Leave the Blueprint path as `render.yaml`. The project root must remain the repository root, not `backend` or `frontend`.
3. When prompted for `DATABASE_URL`, paste the direct Neon URL. Render generates `SEED_PASSWORD`, a separate `ADMIN_PASSWORD`, and `JWT_SECRET`. Do not share the private admin password or session secret. Recruiters use the public demo buttons.
4. Review the proposed resources: there should be **one web service on the Free plan**, with **no Render database**. Click **Deploy Blueprint**. The Dockerfile supplies the build and start commands automatically.
5. Watch the deployment logs. `SEED_ON_BOOT=true` populates an empty database once; look for `Seed complete` and then `PeoplePay360 listening`. It does not overwrite existing employees, and production reset is disabled. Later restarts preserve the Neon data.
6. Open the web service's assigned HTTPS URL, then try **Admin demo** and **Employee demo**. Check your deployed URL plus `/api/health`; it should return `{"ok":true,"db":true}`. The Blueprint enables read-only demo access, so visitors cannot change shared records or passwords.
7. Add the verified HTTPS URL to your README and resume. Visitors choose a demo profile without entering a password. Your laptop can be switched off after deployment.

The Blueprint leaves `SEED_ON_BOOT=true` for convenient first setup and restarts; the seed returns without replacing existing employee data. To turn off this startup check later, change it to `false` in `render.yaml` and push. Change Blueprint-managed settings in the file so the next sync does not overwrite dashboard-only edits.

| Setting | How it is supplied |
| --- | --- |
| `DATABASE_URL` | You paste the direct Neon connection URL |
| `DATABASE_SSL=true` | Blueprint; certificate verification stays enabled |
| `JWT_SECRET`, `ADMIN_PASSWORD`, `SEED_PASSWORD` | Generated separately by Render |
| `NODE_ENV=production`, `TRUST_PROXY=1` | Blueprint |
| `SEED_ON_BOOT=true` | Blueprint; only seeds an empty database |
| `DEMO_READ_ONLY=true`, `DEMO_LOGIN_ENABLED=true` | Blueprint; enables shared demo profiles |
| `ALLOW_DEV_AUTH=0` | Blueprint; no development impersonation |

The configuration follows the [Render Blueprint reference](https://render.com/docs/blueprint-spec). Free web services do not support the paid [pre-deploy command](https://render.com/docs/deploys#pre-deploy-command), so migrations run through the application's existing startup instead.

## Free-plan behavior

As checked on 4 November 2026, this setup costs **$0 while both accounts remain on their Free plans and usage stays within their allowances**. It is intended for a lightly used portfolio demo, not an always-on production payroll service.

- **Render:** the free web service sleeps after 15 minutes without incoming traffic. Reopening it can take about a minute. Render includes 750 free instance hours per workspace per calendar month, and also limits bandwidth/build usage. Review the dashboard's usage and any spend settings. See [Render free limits](https://render.com/docs/free).
- **Neon:** the Free plan has no time limit, includes 1 GB storage and 100 CU-hours per project per month, and suspends compute after five idle minutes. Stored data remains when compute sleeps. Check [Neon pricing](https://neon.com/pricing) for current allowances. Keep the project on Free rather than switching to a usage-billed plan.
- **Resume visitors:** add a note such as “Free demo hosting may need about a minute to wake up.” Screenshots remain available in the README while the app starts.
- **Email:** Render Free blocks common SMTP ports. PDF downloads work; leave SMTP unconfigured for this demo. Public demo accounts cannot send email anyway.

Do not substitute a free Render Postgres instance for Neon in this setup: Render's free database expires after 30 days. The Blueprint intentionally provisions no Render database.

## Demo and private admin accounts

The private administrator uses `admin@peoplepay360.example`, the separate `ADMIN_PASSWORD`, and a forced first password change. The public Admin demo uses `demo.admin@peoplepay360.example`; it is always read-only, including if the deployment's global read-only flag changes. The Employee demo uses the synthetic Rohan Mehta account and can see only his own records.

Migration `004_demo_accounts.sql` adds the shared-account flag. Opt-in provisioning runs after seed and on application startup. It preserves existing employee data, requires the known synthetic employee, refuses conflicting account identities, and does not reactivate disabled demo accounts. Never enable public demo access on a database containing real employee data.

For a private, fully editable evaluation, set `DEMO_LOGIN_ENABLED=false` and `DEMO_READ_ONLY=false` and provide individually managed accounts. Accounts already marked `is_demo` stay read-only; use normal accounts for editing.

Previously committed deployment configuration contained database and SMTP credentials. The current template uses environment variables instead. Rotate those exposed credentials at their providers before publishing or deploying; removing them from the latest file does not remove Git history.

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

For Neon, use the target project's direct SSL connection URL for export/restore tooling. Render Free has no interactive service shell, so run transfer commands from your own machine against the intended database. A fresh portfolio deployment needs only the built-in seed, not a backup upload.

## Email and files

Payslip downloads are generated on demand and do not depend on local disk. Keep SMTP unset on Render Free, which blocks common SMTP ports. Without SMTP, private-admin delivery actions write PDFs to ignored `backend/outbox/`; this outbox disappears on a restart and is not durable storage. Use direct PDF downloads for the public showcase. Other hosts may support SMTP, or an HTTP email provider can be integrated separately if delivery becomes a requirement.

## Resume example

**PeoplePay360 — HR & Payroll Platform** · React, Node.js, PostgreSQL, Docker

Built an HR and payroll platform with role-based access, effective-dated contracts, attendance and leave approvals, configurable salary rules and PDF payslips. Added normalized relational data, transactional payroll processing, database-enforced overlap/history protection and automated API integration tests. Deployed with a managed PostgreSQL database. *(Use the last sentence only after you have actually deployed it.)*
