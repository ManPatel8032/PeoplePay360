/**
 * Seeds a demo-ready database: 6 months of contracts, attendance, leave and
 * payroll history so the dashboard has real trends on first load.
 *
 *   npm run seed           add seed data (drops nothing)
 *   npm run reset          drop everything, recreate, reseed
 */
import './config.js';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import { pool, query, one, tx, migrate, waitForDb } from './db.js';
import { computePayslip } from './lib/payroll.js';
import { monthBounds, businessDate } from './lib/dates.js';
import { ensureDemoAccounts } from './lib/demo.js';

const RESET = process.argv.includes('--reset');

let randomState=360;
const random=()=>{randomState=(Math.imul(1664525,randomState)+1013904223)>>>0;return randomState/4294967296;};
const rnd = (a,b)=>a+random()*(b-a);
const rndInt = (a, b) => Math.floor(rnd(a, b + 1));

export async function seedDemo() {
  await waitForDb();

  if (RESET && process.env.NODE_ENV==='production') throw new Error('Reset is disabled in production. Use a new database for demo data.');
  if (RESET) {
    console.log('dropping schema...');
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }
  await migrate();

  const existing = await one('SELECT COUNT(*)::int n FROM employees');
  if (existing.n > 0 && !RESET) {
    console.log(`Database already has ${existing.n} employees. Use "npm run reset" to start clean.`);
    await ensureDemoAccounts();
    return;
  }

  await tx(async () => {
  await query('SELECT pg_advisory_xact_lock(360,4)');
  if((await one('SELECT count(*)::int n FROM employees')).n>0) return;
  console.log('seeding...');

  // ---------- departments & positions ----------
  const deptNames = ['Executive', 'Engineering', 'Sales', 'Human Resources', 'Finance', 'Operations'];
  const depts = {};
  for (const n of deptNames) depts[n] = (await one('INSERT INTO departments (name) VALUES ($1) RETURNING id', [n])).id;

  const posDefs = [
    ['Managing Director', 'Executive'],
    ['Engineering Head', 'Engineering'], ['Team Lead', 'Engineering'],
    ['Sales Head', 'Sales'], ['Regional Lead', 'Sales'],
    ['Operations Head', 'Operations'],
    ['HR Executive', 'Human Resources'], ['Accounts Executive', 'Finance'],
    ['Senior Engineer', 'Engineering'], ['Engineer', 'Engineering'], ['QA Engineer', 'Engineering'],
    ['Account Executive', 'Sales'], ['Sales Manager', 'Sales'],
    ['HR Business Partner', 'Human Resources'], ['Recruiter', 'Human Resources'],
    ['Financial Analyst', 'Finance'], ['Payroll Officer', 'Finance'],
    ['Operations Associate', 'Operations'],
  ];
  const pos = {};
  for (const [n,d] of posDefs) {
    pos[n]=(await one('INSERT INTO job_positions(name) VALUES ($1) RETURNING id',[n])).id;
    await query('INSERT INTO job_position_departments VALUES ($1,$2)',[pos[n],depts[d]]);
  }

  // ---------- working schedules (A3) ----------
  const std = (await one("INSERT INTO working_schedules (name,type) VALUES ('Standard 40 Hours/Week','full_time') RETURNING id")).id;
  const part = (await one("INSERT INTO working_schedules (name,type) VALUES ('Part Time 20 Hours/Week','part_time') RETURNING id")).id;
  const flex = (await one("INSERT INTO working_schedules (name,type) VALUES ('Flexible 4-Day Week','flexible') RETURNING id")).id;

  for (const d of [1, 2, 3, 4, 5])
    await query('INSERT INTO schedule_lines (schedule_id,day_of_week,start_time,end_time,break_minutes) VALUES ($1,$2,$3,$4,$5)',
      [std, d, '09:00', '18:00', 60]);
  for (const d of [1, 2, 3, 4, 5])
    await query('INSERT INTO schedule_lines (schedule_id,day_of_week,start_time,end_time,break_minutes) VALUES ($1,$2,$3,$4,$5)',
      [part, d, '09:00', '13:00', 0]);
  for (const d of [1, 2, 3, 4])
    await query('INSERT INTO schedule_lines (schedule_id,day_of_week,start_time,end_time,break_minutes) VALUES ($1,$2,$3,$4,$5)',
      [flex, d, '09:00', '19:00', 60]);

  // ---------- salary structures & rules (A5, A6) ----------
  const regular = (await one("INSERT INTO salary_structures (name,code) VALUES ('Regular Salary','REG') RETURNING id")).id;
  const contractStruct = (await one("INSERT INTO salary_structures (name,code) VALUES ('Contractor Salary','CON') RETURNING id")).id;

  // Days not worked are charged once, by the Loss of Pay rule. The earning
  // rules used to prorate by worked/working days AND the LOP rule deducted the
  // same days again, so an absence cost roughly twice what it should — and a
  // fully absent month produced a negative net salary.
  const ruleRows = [
    // structure, name, code, category, seq, type, amount, percent_base, formula
    [regular, 'Basic Salary',            'BASIC', 'BASIC', 10,  'formula', 0,  null,    'wage * 0.5'],
    [regular, 'House Rent Allowance',    'HRA',   'ALW',   20,  'percent', 40, 'BASIC', null],
    [regular, 'Conveyance Allowance',    'CONV',  'ALW',   30,  'fixed',   1600, null,  null],
    [regular, 'Medical Allowance',       'MED',   'ALW',   40,  'fixed',   1250, null,  null],
    [regular, 'Special Allowance',       'SPEC',  'ALW',   50,  'formula', 0,  null,    'Math.max(0, wage - RULE.BASIC - RULE.HRA - RULE.CONV - RULE.MED)'],
    [regular, 'Overtime Pay',            'OT',    'ALW',   60,  'formula', 0,  null,    'overtime_hours * hourly_rate'],
    [regular, 'Gross Salary',            'GROSS', 'GROSS', 100, 'formula', 0,  null,    'CAT.BASIC + CAT.ALW'],
    [regular, 'Provident Fund (12%)',    'PF',    'DED',   110, 'percent', 12, 'BASIC', null],
    [regular, 'Professional Tax',        'PT',    'DED',   120, 'fixed',   200, null,   null],
    [regular, 'Income Tax (TDS)',        'TDS',   'DED',   130, 'formula', 0,  null,    'RULE.GROSS > 50000 ? RULE.GROSS * 0.1 : RULE.GROSS * 0.05'],
    [regular, 'Loss of Pay',             'LOP',   'DED',   140, 'formula', 0,  null,    'working_days ? Math.min(RULE.GROSS, (wage / working_days) * (unpaid_leave_days + absent_days)) : 0'],
    [regular, 'Net Salary',              'NET',   'NET',   200, 'formula', 0,  null,    'Math.max(0, RULE.GROSS - CAT.DED)'],

    [contractStruct, 'Contract Fee',     'BASIC', 'BASIC', 10,  'formula', 0,  null,    'wage * (working_days ? worked_days / working_days : 1)'],
    [contractStruct, 'Gross',            'GROSS', 'GROSS', 100, 'formula', 0,  null,    'CAT.BASIC'],
    [contractStruct, 'TDS (10%)',        'TDS',   'DED',   110, 'percent', 10, 'GROSS', null],
    [contractStruct, 'Net Payable',      'NET',   'NET',   200, 'formula', 0,  null,    'Math.max(0, RULE.GROSS - CAT.DED)'],
  ];
  for (const r of ruleRows)
    await query(
      `INSERT INTO salary_rules (structure_id,name,code,category,sequence,compute_type,amount,percent_base,formula)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, r
    );

  // ---------- time off types (A4) ----------
  const typeDefs = [
    ['Paid Time Off', 'PTO', 'day', true, true, true, '#0454d9'],
    ['Sick Leave', 'SICK', 'day', true, true, true, '#2478b8'],
    ['Unpaid Leave', 'UNPAID', 'day', false, true, false, '#a86d53'],
    ['Compensatory Off', 'COMP', 'day', true, true, true, '#80ccf3'],
  ];
  const types = {};
  for (const t of typeDefs)
    types[t[1]] = (await one(
      `INSERT INTO time_off_types (name,code,unit,requires_allocation,requires_approval,is_paid,color)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, t
    )).id;

  // ---------- employees ----------
  /*
   * Four levels: MD -> department head -> team lead -> team member.
   * `manager` names the person each employee reports to; only the MD has none,
   * so every other employee — team leads and department heads included — has a
   * manager. Objects rather than tuples because several later steps read these
   * fields by name.
   */
  const people = [
    // Executive — the single root
    { name: 'Rohini Deshpande', dept: 'Executive', position: 'Managing Director', type: 'full_time', wage: 260000, sched: std, bank: 'HDFC0001-1000001', manager: null },

    // Engineering: head -> 2 team leads -> 5 members
    { name: 'Aarav Sharma',   dept: 'Engineering', position: 'Engineering Head', type: 'full_time', wage: 185000, sched: std,  bank: 'HDFC0001-8827341', manager: 'Rohini Deshpande' },
    { name: 'Priya Nair',     dept: 'Engineering', position: 'Team Lead',        type: 'full_time', wage: 128000, sched: std,  bank: 'ICIC0002-3391822', manager: 'Aarav Sharma' },
    { name: 'Sneha Kulkarni', dept: 'Engineering', position: 'Team Lead',        type: 'full_time', wage: 118000, sched: std,  bank: null,               manager: 'Aarav Sharma' },
    { name: 'Rohan Mehta',    dept: 'Engineering', position: 'Engineer',         type: 'full_time', wage: 88000,  sched: std,  bank: 'SBIN0003-7712094', manager: 'Priya Nair' },
    { name: 'Tara Menon',     dept: 'Engineering', position: 'Engineer',         type: 'full_time', wage: 91000,  sched: std,  bank: 'ICIC0002-8845112', manager: 'Priya Nair' },
    { name: 'Ishaan Kapoor',  dept: 'Engineering', position: 'Engineer',         type: 'full_time', wage: 84000,  sched: std,  bank: 'HDFC0001-4412093', manager: 'Priya Nair' },
    { name: 'Neha Pillai',    dept: 'Engineering', position: 'QA Engineer',      type: 'full_time', wage: 76000,  sched: std,  bank: 'AXIS0004-7781234', manager: 'Sneha Kulkarni' },
    { name: 'Aditya Rane',    dept: 'Engineering', position: 'QA Engineer',      type: 'intern',    wage: 28000,  sched: part, bank: null,               manager: 'Sneha Kulkarni' },

    // Sales: head -> 2 regional leads -> 4 members
    { name: 'Vikram Rao',      dept: 'Sales', position: 'Sales Head',        type: 'full_time', wage: 155000, sched: std,  bank: 'AXIS0004-2214877', manager: 'Rohini Deshpande' },
    { name: 'Ananya Iyer',     dept: 'Sales', position: 'Regional Lead',     type: 'full_time', wage: 112000, sched: std,  bank: 'HDFC0001-5566120', manager: 'Vikram Rao' },
    { name: 'Karan Bhatia',    dept: 'Sales', position: 'Regional Lead',     type: 'full_time', wage: 108000, sched: std,  bank: 'ICIC0002-9922114', manager: 'Vikram Rao' },
    { name: 'Kabir Singh',     dept: 'Sales', position: 'Account Executive', type: 'contract',  wage: 60000,  sched: flex, bank: 'KOTK0005-9911233', manager: 'Ananya Iyer' },
    { name: 'Riya Malhotra',   dept: 'Sales', position: 'Account Executive', type: 'full_time', wage: 74000,  sched: std,  bank: 'SBIN0003-6650091', manager: 'Ananya Iyer' },
    { name: 'Zoya Khan',       dept: 'Sales', position: 'Account Executive', type: 'full_time', wage: 71000,  sched: std,  bank: 'AXIS0004-3390127', manager: 'Karan Bhatia' },
    { name: 'Manav Desai',     dept: 'Sales', position: 'Account Executive', type: 'contract',  wage: 58000,  sched: flex, bank: null,               manager: 'Karan Bhatia' },

    // Human Resources
    { name: 'Meera Joshi',   dept: 'Human Resources', position: 'HR Business Partner', type: 'full_time', wage: 118000, sched: std,  bank: 'ICIC0002-4478210', manager: 'Rohini Deshpande' },
    { name: 'Devansh Gupta', dept: 'Human Resources', position: 'Recruiter',           type: 'part_time', wage: 45000,  sched: part, bank: 'SBIN0003-1188447', manager: 'Meera Joshi' },
    { name: 'Sana Sheikh',   dept: 'Human Resources', position: 'HR Executive',        type: 'full_time', wage: 62000,  sched: std,  bank: 'HDFC0001-2233445', manager: 'Meera Joshi' },

    // Finance — Arjun (payroll_manager) heads it, so the reporting line runs the
    // same way as the permission hierarchy
    { name: 'Arjun Patel',     dept: 'Finance', position: 'Payroll Officer',     type: 'full_time', wage: 125000, sched: std, bank: 'HDFC0001-7799002', manager: 'Rohini Deshpande' },
    { name: 'Ishita Banerjee', dept: 'Finance', position: 'Financial Analyst',   type: 'full_time', wage: 105000, sched: std, bank: 'AXIS0004-6633901', manager: 'Arjun Patel' },
    { name: 'Kunal Shah',      dept: 'Finance', position: 'Accounts Executive',  type: 'full_time', wage: 68000,  sched: std, bank: 'KOTK0005-8801556', manager: 'Arjun Patel' },

    // Operations
    { name: 'Nisha Verma',    dept: 'Operations', position: 'Operations Head',      type: 'full_time', wage: 110000, sched: std,  bank: 'KOTK0005-3322118', manager: 'Rohini Deshpande' },
    { name: 'Farhan Qureshi', dept: 'Operations', position: 'Operations Associate', type: 'intern',    wage: 25000,  sched: part, bank: null,               manager: 'Nisha Verma' },
    { name: 'Pooja Naik',     dept: 'Operations', position: 'Operations Associate', type: 'full_time', wage: 64000,  sched: std,  bank: 'ICIC0002-5567788', manager: 'Nisha Verma' },
  ];

  const asOf = process.env.SEED_DATE ? new Date(process.env.SEED_DATE+'T23:59:59+05:30') : new Date();
  if(Number.isNaN(asOf.getTime())) throw new Error('Invalid SEED_DATE');
  const today=new Date(businessDate(asOf)+'T12:00:00Z');
  const joinBase = new Date(Date.UTC(today.getUTCFullYear() - 2, 0, 1));
  const empIds = [];

  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    const email = p.name.toLowerCase().replace(/[^a-z]+/g, '.') + '@peoplepay360.example';
    const join = new Date(joinBase.getTime() + i * 26 * 86400000).toISOString().slice(0, 10);
    const row = await one(
      `INSERT INTO employees (name, work_email, phone, department_id, job_position_id, schedule_id,
                              employee_type, status, bank_account, join_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [p.name, email, `+91${9000000000+i}`, depts[p.dept], pos[p.position], p.sched,
       p.type, 'active', `DEMO-${String(i+1).padStart(10,'0')}`, join]
    );
    empIds.push(row.id);
  }

  /* Name -> id, so the reporting lines below don't silently break the next time
     somebody inserts a row into `people`. */
  const byName = Object.fromEntries(people.map((p, i) => [p.name, empIds[i]]));

  // Reporting lines come straight from the `manager` field above.
  for (const p of people) {
    if (!p.manager) continue;
    const managerId = byName[p.manager];
    if (!managerId) throw new Error(`${p.name} lists an unknown manager: ${p.manager}`);
    await query('UPDATE employees SET manager_id = $1 WHERE id = $2', [managerId, byName[p.name]]);
  }

  const MD = byName['Rohini Deshpande'];

  const orphans = await query(
    'SELECT name FROM employees WHERE manager_id IS NULL AND id <> $1', [MD]
  );
  if (orphans.length) {
    throw new Error(`Seed produced employees with no manager: ${orphans.map((o) => o.name).join(', ')}`);
  }

  // ---------- users / roles ----------
  const SEED_PASSWORD = process.env.SEED_PASSWORD || 'Password123!';
  if(process.env.NODE_ENV==='production' && (!process.env.SEED_PASSWORD || SEED_PASSWORD.length<12)) throw new Error('Set a strong SEED_PASSWORD before seeding production');
  const passwordHash = bcrypt.hashSync(SEED_PASSWORD, 10);
  const adminPassword=process.env.ADMIN_PASSWORD||SEED_PASSWORD;
  if(process.env.NODE_ENV==='production' && (!process.env.ADMIN_PASSWORD || adminPassword===SEED_PASSWORD || adminPassword.length<12)) throw new Error('Set a separate strong ADMIN_PASSWORD for production');
  const adminHash=bcrypt.hashSync(adminPassword,10);

  /*
   * Logins are deliberately NOT one-per-employee.
   *
   *  - Ops Admin has no employee record at all (an IT account: no contract,
   *    no payslip) — proof the two tables are not interchangeable.
   *  - Everyone the access rules actually concern gets a login: the MD and
   *    every department head, so "a manager's attendance is Admin-only" and
   *    the org chart can both be demonstrated from the accounts they affect.
   *  - The rank-and-file are left without logins on purpose, because plenty of
   *    real employees are paid without ever signing in.
   *
   * Note Aarav and Vikram manage teams but hold the plain `employee` role:
   * being a manager is a position in the org chart, not a permission level.
   */
  const userDefs = [
    ['Ops Admin',        'admin@peoplepay360.example',            'admin',           null],
    ['Rohini Deshpande', 'rohini.deshpande@peoplepay360.example', 'admin',           byName['Rohini Deshpande']],
    ['Meera Joshi',      'meera.joshi@peoplepay360.example',      'hr_manager',      byName['Meera Joshi']],
    ['Arjun Patel',      'arjun.patel@peoplepay360.example',      'payroll_manager', byName['Arjun Patel']],
    ['Ishita Banerjee',  'ishita.banerjee@peoplepay360.example',  'payroll_user',    byName['Ishita Banerjee']],
    // Every manager gets a login so subtree visibility can be demonstrated at
    // each level: department head, team lead, then an individual contributor.
    ['Aarav Sharma',     'aarav.sharma@peoplepay360.example',     'employee',        byName['Aarav Sharma']],
    ['Priya Nair',       'priya.nair@peoplepay360.example',       'employee',        byName['Priya Nair']],
    ['Sneha Kulkarni',   'sneha.kulkarni@peoplepay360.example',   'employee',        byName['Sneha Kulkarni']],
    ['Vikram Rao',       'vikram.rao@peoplepay360.example',       'employee',        byName['Vikram Rao']],
    ['Ananya Iyer',      'ananya.iyer@peoplepay360.example',      'employee',        byName['Ananya Iyer']],
    ['Karan Bhatia',     'karan.bhatia@peoplepay360.example',     'employee',        byName['Karan Bhatia']],
    ['Nisha Verma',      'nisha.verma@peoplepay360.example',      'employee',        byName['Nisha Verma']],
    ['Rohan Mehta',      'rohan.mehta@peoplepay360.example',      'employee',        byName['Rohan Mehta']],
  ];
  for (const [name, defaultEmail, role, empId] of userDefs) {
    let email = defaultEmail;
    if (empId) {
      const emp = await one('SELECT work_email FROM employees WHERE id = $1', [empId]);
      if (emp?.work_email) {
        email = emp.work_email;
      }
    }
    await query(
      `INSERT INTO users (name, email, password_hash, role, employee_id, is_active, must_change_password)
       VALUES ($1, $2, $3, $4, $5, TRUE, $6)`,
      [name, email, role==='admin'?adminHash:passwordHash, role, empId, process.env.DEMO_READ_ONLY!=='true' || role==='admin']
    );
  }

  // ---------- contracts (A2) — history + a renewal so period selection matters ----------
  const renewalDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 3, 1)).toISOString().slice(0, 10);
  const dayBefore = new Date(new Date(renewalDate + 'T00:00:00Z').getTime() - 86400000).toISOString().slice(0, 10);

  for (let i = 0; i < empIds.length; i++) {
    const { name, dept, position, type: etype, wage, sched } = people[i];
    const structure = etype === 'contract' ? contractStruct : regular;

    if (i % 3 === 0) {
      // expired original + running renewal at a higher wage: payroll must pick by period
      await query(
        `INSERT INTO contracts (employee_id,name,start_date,end_date,department_id,job_position_id,
                                schedule_id,wage,structure_id,state)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'expired')`,
        [empIds[i], `${name} — Initial Contract`, (await one('SELECT join_date FROM employees WHERE id=$1',[empIds[i]])).join_date, dayBefore, depts[dept], pos[position], sched, Math.round(wage * 0.85), structure]
      );
      await query(
        `INSERT INTO contracts (employee_id,name,start_date,end_date,department_id,job_position_id,
                                schedule_id,wage,structure_id,state)
         VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,'running')`,
        [empIds[i], `${name} — Renewal`, renewalDate, depts[dept], pos[position], sched, wage, structure]
      );
    } else {
      const endDate = etype === 'contract'
        ? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 0)).toISOString().slice(0, 10)
        : null;
      await query(
        `INSERT INTO contracts (employee_id,name,start_date,end_date,department_id,job_position_id,
                                schedule_id,wage,structure_id,state)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'running')`,
        [empIds[i], `${name} — Employment Contract`, (await one('SELECT join_date FROM employees WHERE id=$1',[empIds[i]])).join_date, endDate, depts[dept], pos[position], sched, wage, structure]
      );
    }
  }

  // ---------- allocations (A4) ----------
  const yearStart = `${today.getUTCFullYear()}-01-01`;
  const yearEnd = `${today.getUTCFullYear()}-12-31`;
  for (const id of empIds) {
    await query(
      `INSERT INTO allocations (employee_id,type_id,amount,state,valid_from,valid_to,note)
       VALUES ($1,$2,$3,'approved',$4,$5,'Annual PTO grant')`, [id, types.PTO, 18, yearStart, yearEnd]
    );
    await query(
      `INSERT INTO allocations (employee_id,type_id,amount,state,valid_from,valid_to,note)
       VALUES ($1,$2,$3,'approved',$4,$5,'Annual sick leave grant')`, [id, types.SICK, 10, yearStart, yearEnd]
    );
  }
  // one pending allocation so the approval flow has something to demo
  await query(
    `INSERT INTO allocations (employee_id,type_id,amount,state,valid_from,valid_to,note)
     VALUES ($1,$2,5,'draft',$3,$4,'Comp-off for release weekend')`,
    [byName['Aarav Sharma'], types.COMP, yearStart, yearEnd]
  );

  // ---------- attendance: last 6 months, following each roster ----------
  // Hours are generated from the employee's OWN schedule. Giving a part-timer
  // nine-hour days used to be invisible; now that overtime is measured against
  // the roster instead of a hard-coded eight hours, it would pay an intern more
  // in overtime than in wage.
  console.log('seeding attendance...');
  const rosters = {};
  for (const schedId of [std, part, flex]) {
    const rows = await query('SELECT day_of_week, start_time, end_time, break_minutes FROM schedule_lines WHERE schedule_id = $1', [schedId]);
    rosters[schedId] = new Map(rows.map((r) => {
      const [sh, sm] = r.start_time.split(':').map(Number);
      const [eh, em] = r.end_time.split(':').map(Number);
      return [r.day_of_week, {
        startHour: sh + sm / 60,
        hours: (eh + em / 60) - (sh + sm / 60) - (r.break_minutes || 0) / 60,
      }];
    }));
  }

  const attRows = [];
  for (let m = 5; m >= 0; m--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - m, 1));
    const { start, end } = monthBounds(d.getUTCFullYear(), d.getUTCMonth() + 1);
    const cur = new Date(start + 'T00:00:00Z');
    const last = new Date(end + 'T00:00:00Z');
    while (cur <= last) {
      const dow = cur.getUTCDay();
      if (cur <= today) {
        const day = cur.toISOString().slice(0, 10);
        for (let i = 0; i < empIds.length; i++) {
          const shift = rosters[people[i].sched]?.get(dow);
          if (!shift) continue;                                  // not a working day for them
          if (random() < 0.06) continue;                    // absent / on leave
          const late = random() < 0.18;
          const startHour = Math.floor(shift.startHour);
          const inM = late ? rndInt(31, 55) : rndInt(0, 25);
          const overtime = random() < 0.12;
          const dur = overtime
            ? shift.hours + rnd(1.5, 3)
            : Math.max(1, shift.hours + rnd(-0.5, 0.5));
          const checkIn = `${day}T${String(startHour).padStart(2, '0')}:${String(inM).padStart(2, '0')}:00+05:30`;
          const noCheckout = false;
          const checkOut = noCheckout ? null : new Date(new Date(checkIn).getTime() + dur * 3600000).toISOString();
          if(new Date(checkIn)>asOf || (checkOut && new Date(checkOut)>asOf)) continue;
          attRows.push([empIds[i], checkIn, checkOut,
            noCheckout ? 'present' : overtime ? 'overtime' : late ? 'late' : 'present',
            random() < 0.05]);
        }
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  const BATCH_SIZE = 100;
  for (let i = 0; i < attRows.length; i += BATCH_SIZE) {
    const chunk = attRows.slice(i, i + BATCH_SIZE);
    const placeholders = [];
    const values = [];
    chunk.forEach((row, idx) => {
      const o = idx * 5;
      placeholders.push(`($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5})`);
      values.push(...row);
    });
    await query(
      `INSERT INTO attendance (employee_id, check_in, check_out, status, manual_edit) VALUES ${placeholders.join(', ')}`,
      values
    );
  }
  console.log(`  ${attRows.length} attendance records`);

  // ---------- time off requests ----------
  const leaveRows=[];
  for (let m=5;m>=0;m--) {
    const month=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()-m,1));
    const {start,end}=monthBounds(month.getUTCFullYear(),month.getUTCMonth()+1);
    for(let k=0;k<3;k++) {
      const index=(m*3+k)%empIds.length;
      const dates=await query(`SELECT (check_in AT TIME ZONE 'Asia/Kolkata')::date AS day
        FROM attendance WHERE employee_id=$1 AND (check_in AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2 AND $3 ORDER BY check_in`,[empIds[index],start,end]);
      const date=dates[k]?.day;
      if(!date) continue;
      const typeCode=['PTO','SICK','UNPAID'][k];
      const state=m===0?'to_approve':'approved';
      // Make the allocation year match historical leave even around New Year.
      const year=date.slice(0,4);
      if(year!==String(today.getUTCFullYear()) && typeCode!=='UNPAID') {
        await query(`INSERT INTO allocations(employee_id,type_id,amount,state,valid_from,valid_to,note)
          SELECT $1,$2,18,'approved',$3::date,$4::date,'Prior-year demo grant'
          WHERE NOT EXISTS(SELECT 1 FROM allocations WHERE employee_id=$1 AND type_id=$2 AND valid_from=$3::date)`,[empIds[index],types[typeCode],year+'-01-01',year+'-12-31']);
      }
      const approver=(await one("SELECT id FROM users WHERE email='admin@peoplepay360.example'")).id;
      await query(`INSERT INTO time_off_requests(employee_id,type_id,date_from,date_to,duration,state,reason,approver_id)
        VALUES ($1,$2,$3,$3,1,$4,$5,$6)`,[empIds[index],types[typeCode],date,state,`${typeCode} — synthetic demo leave`,state==='approved'?approver:null]);
      if(state==='approved') await query("DELETE FROM attendance WHERE employee_id=$1 AND (check_in AT TIME ZONE 'Asia/Kolkata')::date=$2",[empIds[index],date]);
      leaveRows.push(date);
    }
  }
  console.log(`  ${leaveRows.length} consistent time off requests`);

  // ---------- payroll history: 5 closed months + 1 open draft ----------
  console.log('seeding payroll history...');
  for (let m = 5; m >= 1; m--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - m, 1));
    const { start, end } = monthBounds(d.getUTCFullYear(), d.getUTCMonth() + 1);
    const label = d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

    const run = await one(
      `INSERT INTO payruns (name,structure_id,period_start,period_end,state)
       VALUES ($1,$2,$3,$4,'draft') RETURNING id`,
      [`Monthly Payroll — ${label}`, regular, start, end]
    );
    for (const id of empIds) {
      // contractors are paid on their own structure, so keep them out of the regular run
      const isContractor = people[empIds.indexOf(id)].type === 'contract';
      if (isContractor) continue;
      await query(
        `INSERT INTO payslips (payrun_id,employee_id,period_start,period_end,structure_id)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [run.id, id, start, end, regular]
      );
    }
    const slips = await query('SELECT id FROM payslips WHERE payrun_id = $1', [run.id]);
    for (const s of slips) await computePayslip(s.id);
    await query("UPDATE payslips SET state='validated' WHERE payrun_id=$1", [run.id]);
    await query("UPDATE payruns SET state='computed' WHERE id=$1", [run.id]);
    await query("UPDATE payruns SET state='validated' WHERE id=$1", [run.id]);
    await query("UPDATE payslips SET state='paid' WHERE payrun_id=$1", [run.id]);
    await query("UPDATE payruns SET state='paid' WHERE id=$1", [run.id]);

    // contractors are paid on their own structure — seed their monthly run
    const cRun = await one(
      `INSERT INTO payruns (name,structure_id,period_start,period_end,state)
       VALUES ($1,$2,$3,$4,'draft') RETURNING id`,
      [`Contractor Payroll — ${label}`, contractStruct, start, end]
    );
    for (const id of empIds) {
      const isContractor = people[empIds.indexOf(id)].type === 'contract';
      if (!isContractor) continue;
      await query(
        `INSERT INTO payslips (payrun_id,employee_id,period_start,period_end,structure_id)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [cRun.id, id, start, end, contractStruct]
      );
    }
    const cSlips = await query('SELECT id FROM payslips WHERE payrun_id = $1', [cRun.id]);
    for (const s of cSlips) await computePayslip(s.id);
    await query("UPDATE payslips SET state='validated' WHERE payrun_id=$1", [cRun.id]);
    await query("UPDATE payruns SET state='computed' WHERE id=$1", [cRun.id]);
    await query("UPDATE payruns SET state='validated' WHERE id=$1", [cRun.id]);
    await query("UPDATE payslips SET state='paid' WHERE payrun_id=$1", [cRun.id]);
    await query("UPDATE payruns SET state='paid' WHERE id=$1", [cRun.id]);

    console.log(`  ${label}: ${slips.length} regular payslips, ${cSlips.length} contractor payslips`);
  }

  // current month left as a draft payrun so the demo has something to Compute live
  const cur = monthBounds(today.getUTCFullYear(), today.getUTCMonth() + 1);
  const curLabel = today.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const draftRun = await one(
    `INSERT INTO payruns (name,structure_id,period_start,period_end,state)
     VALUES ($1,$2,$3,$4,'draft') RETURNING id`,
    [`Monthly Payroll — ${curLabel}`, regular, cur.start, cur.end]
  );
  for (const id of empIds.slice(0, 6))
    await query(
      `INSERT INTO payslips (payrun_id,employee_id,period_start,period_end,structure_id)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [draftRun.id, id, cur.start, cur.end, regular]
    );

  // current month draft payrun for contractors
  const draftContractorRun = await one(
    `INSERT INTO payruns (name,structure_id,period_start,period_end,state)
     VALUES ($1,$2,$3,$4,'draft') RETURNING id`,
    [`Contractor Payroll — ${curLabel}`, contractStruct, cur.start, cur.end]
  );
  for (const id of empIds) {
    const isContractor = people[empIds.indexOf(id)].type === 'contract';
    if (!isContractor) continue;
    await query(
      `INSERT INTO payslips (payrun_id,employee_id,period_start,period_end,structure_id)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [draftContractorRun.id, id, cur.start, cur.end, contractStruct]
    );
  }

  const counts = await one(`
    SELECT (SELECT COUNT(*)::int FROM employees)  AS employees,
           (SELECT COUNT(*)::int FROM contracts)  AS contracts,
           (SELECT COUNT(*)::int FROM attendance) AS attendance,
           (SELECT COUNT(*)::int FROM time_off_requests) AS requests,
           (SELECT COUNT(*)::int FROM payruns)    AS payruns,
           (SELECT COUNT(*)::int FROM payslips)   AS payslips`);
  console.log('\nSeed complete:', counts);
  console.log(`Draft payrun ready to demo: "${curLabel}" (id ${draftRun.id})`);
  });
  await ensureDemoAccounts();
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  seedDemo().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>pool.end());
}
