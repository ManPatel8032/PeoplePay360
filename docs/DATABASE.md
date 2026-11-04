# Database design

## Operational normalization

The operational entities use separate tables, atomic attributes, primary keys, foreign keys and relationship tables. Repeating collections are separate rows. Role/state/category values are finite domains enforced by CHECK constraints; creating separate lookup tables for immutable enum values is unnecessary for normalization.

| Entity | Responsibility and relationships |
| --- | --- |
| `departments` | Department identity |
| `job_positions` | Reusable job titles, independent of a department |
| `job_position_departments` | Composite-key relationship identifying valid department/title combinations |
| `working_schedules`, `schedule_lines` | Schedule metadata and nonoverlapping weekly intervals; weekly hours are derived |
| `employees` | Current employee profile, department/title assignment and reporting line |
| `users` | Independent account identity and credentials; optional unique employee link; `is_demo` marks permanently read-only shared showcase identities |
| `refresh_tokens` | Hashed, expiring, revocable login sessions |
| `contracts` | Effective-dated employment terms; independent historical department, title, schedule and pay |
| `salary_structures`, `salary_rules` | Ordered compensation configuration; rule codes are unique within a structure |
| `time_off_types` | Unit, allocation requirement, approval and paid/unpaid policy |
| `allocations` | Effective-dated leave grants; top-ups share the same window |
| `time_off_requests` | Requested date interval, duration, state and approver |
| `payruns` | Batch identity, period and processing state |
| `payslips` | An employee's calculated transaction in a payrun |
| `payslip_lines` | Individual calculated salary components |
| `payslip_warnings` | One severity/message per row; replaces the repeating JSON warning collection |
| `payslip_employee_details` | One-to-one employee identity snapshot for each calculated payslip |
| `schema_migrations` | Applied migration versions |

The department/title relationship removes the old dependency from a job title to one fixed department. Employees and contracts reference valid pairs through composite foreign keys. The current employee assignment and contractual assignment are different time-dependent facts.

Account name/email are independent login attributes. Editing an employee email no longer silently rewrites a user's login. Employee numbers are generated from the primary key and remain unique beyond employee 9999.

## Deliberate historical snapshots

Calculated pay is a transaction. Payslip periods, structure, contract reference, worked/leave days, totals, line labels and employee identity record what payroll used at computation. They are intentionally retained rather than recalculated from mutable master data. This is a documented normalization exception for historical correctness, not a claim that every stored value is strictly derived-free 3NF.

Changing a rule, employee name or department must not rewrite an already-paid payslip. The API retains its original warning-array shape through `payslip_warning_summary`, while the storage uses normalized warning rows. Gross/net remain persisted calculation results, with their original line breakdown.

## Integrity guarantees

- Case-insensitive unique account/employee emails, department names, job titles and salary codes. Text is trimmed, emails lowercased and codes uppercased by database triggers.
- Typed schedule times, valid weekday/break/duration values and exclusion constraints against overlapping intervals.
- Positive wages, valid date ordering and nonoverlapping effective contracts, including expired history.
- One attendance row per employee per India business date and at most one open shift.
- Positive leave amounts/durations in half-unit increments. Approved balances are enforced in PostgreSQL, including direct imports, automatic approval and grant reductions.
- Allocation windows for the same employee/type can be disjoint or identical top-ups. Partially overlapping different windows are rejected to keep balance attribution unambiguous.
- Live leave requests and noncancelled payslips cannot overlap for an employee. PostgreSQL exclusion constraints close concurrent-request gaps left by application-only checks.
- Finalized payruns, payslips, salary lines, warnings and identity details are protected by triggers. A finalized slip can only move from validated to paid or update delivery time. Paid contract pay terms cannot change; a contract may be ended after its final paid period to permit a renewal.
- Employee deletion refuses linked records; use inactive status. Historical employee/contract/structure references are preserved by restrictive foreign keys.
- Payroll operations lock the parent run, calculate and write within one transaction. Migrations use a transaction-scoped advisory lock and roll back completely on failure.

## Migration strategy

`schema.sql` is the original baseline. `migrate()` installs it only for a new database, then applies `src/migrations/*.sql` in filename order, recording each success. It does not rerun baseline triggers over later migrations on each startup.

Before upgrading an existing database:

1. Run `npm run db:audit` and review every finding.
2. Export a backup and restore it into an empty staging database.
3. Correct invalid records deliberately in staging. Do not delete or alter paid records to make a constraint pass.
4. Run `npm run db:migrate`, then verify the application.
5. Apply the reviewed correction/migration process to the original database during maintenance.

The identity snapshot for a legacy slip is backfilled from the employee profile available at migration time. Earlier identity changes cannot be reconstructed without a preexisting audit log or backup.
