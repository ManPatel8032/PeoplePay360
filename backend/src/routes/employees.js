/** Employees + departments + job positions (A1, B1, B2). Owner: Track A. */
import { Router } from 'express';
import { query, one, tx } from '../db.js';
import { can, scope } from '../auth.js';
import { crudRouter, ah } from '../lib/crud.js';
import { contractForPeriod } from '../lib/payroll.js';
<<<<<<< HEAD
import { employeeScopeFilter, canSeeEmployee } from '../lib/guards.js';
import { balancesFor } from './timeoff.js';
=======
import { employeeScopeFilter, canSeeEmployee, blockPrivilegedManagement } from '../lib/guards.js';
>>>>>>> cce9da488d90263855fb8156d0bd60540ba06d79

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^(\+91[\s-]?)?[0-9]{10}$/;
const EMPLOYEE_TYPES = ['full_time', 'part_time', 'contract', 'intern'];
const EMPLOYEE_STATUSES = ['active', 'on_leave', 'inactive'];

/**
 * Field validation. Returns a problem object, or null when the body is fine.
 * `requireName` is false on PATCH, where a partial body is legitimate.
 */
function validateEmployee(body, requireName) {
  if (requireName && !String(body.name ?? '').trim()) {
    return { status: 400, error: 'Employee name is required' };
  }
  if (body.name !== undefined && !String(body.name ?? '').trim()) {
    return { status: 400, error: 'Employee name cannot be empty' };
  }
  if (body.work_email && !EMAIL_RE.test(String(body.work_email).trim())) {
    return { status: 400, error: `"${body.work_email}" is not a valid email address` };
  }
  if (body.phone && !PHONE_RE.test(String(body.phone).trim())) {
    return { status: 400, error: 'Phone number must be at least 10 digits (e.g. 9876543210 or +91 9876543210)' };
  }

  if (body.employee_type && !EMPLOYEE_TYPES.includes(body.employee_type)) {
    return { status: 400, error: `Employee type must be one of: ${EMPLOYEE_TYPES.join(', ')}` };
  }
  if (body.status && !EMPLOYEE_STATUSES.includes(body.status)) {
    return { status: 400, error: `Status must be one of: ${EMPLOYEE_STATUSES.join(', ')}` };
  }
  if (body.join_date && Number.isNaN(Date.parse(body.join_date))) {
    return { status: 400, error: 'Join date is not a valid date' };
  }
  return null;
}

const EMP_SQL = `
  SELECT e.*, d.name AS department_name, j.name AS job_position_name,
         m.name AS manager_name, w.name AS schedule_name
    FROM employees e
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN job_positions j ON j.id = e.job_position_id
    LEFT JOIN employees m ON m.id = e.manager_id
    LEFT JOIN working_schedules w ON w.id = e.schedule_id`;

export const employees = crudRouter({
  table: 'employees',
  module: 'employees',
  columns: ['name', 'work_email', 'phone', 'department_id', 'job_position_id', 'manager_id',
    'schedule_id', 'employee_type', 'status', 'bank_account', 'join_date'],
  listSql: EMP_SQL,
  itemSql: EMP_SQL,
  idColumn: 'e.id',
  filters: { department_id: 'e.department_id', status: 'e.status', employee_type: 'e.employee_type' },
  searchCol: 'e.name',
  orderBy: 'e.name ASC',
  hooks: {
    beforeCreate: (req) => validateEmployee(req.body, true),
<<<<<<< HEAD
    beforeUpdate: (req) => validateEmployee(req.body, false),
    beforeDelete: async (req) => {
      const used = await one(`SELECT EXISTS(SELECT 1 FROM contracts WHERE employee_id=$1)
        OR EXISTS(SELECT 1 FROM payslips WHERE employee_id=$1)
        OR EXISTS(SELECT 1 FROM attendance WHERE employee_id=$1)
        OR EXISTS(SELECT 1 FROM allocations WHERE employee_id=$1)
        OR EXISTS(SELECT 1 FROM time_off_requests WHERE employee_id=$1)
        OR EXISTS(SELECT 1 FROM users WHERE employee_id=$1)
        OR EXISTS(SELECT 1 FROM employees WHERE manager_id=$1) AS yes`,[req.params.id]);
      if (used.yes) return {status:409,error:'This employee has linked records. Set their status to inactive to preserve history.'};
=======
    beforeUpdate: async (req) => {
      const blockedPriv = await blockPrivilegedManagement(req, req.params.id, 'HR');
      if (blockedPriv) return { status: blockedPriv.status, error: blockedPriv.body.error };
      return validateEmployee(req.body, false);
    },
    afterUpdate: async (_req, row) => {
      if (row.work_email) {
        await query('UPDATE users SET email = $1 WHERE employee_id = $2', [row.work_email, row.id]);
      }
    },
    /*
     * Drop CASCADE on employee deletion:
     * When HR/Admin deletes an employee, all their associated records
     * (payslips, payslip lines, contracts, attendance, time-off requests,
     * allocations) are deleted via CASCADE, and manager links are unlinked.
     */
    beforeDelete: async (req) => {
      const blockedPriv = await blockPrivilegedManagement(req, req.params.id, 'HR');
      if (blockedPriv) return { status: blockedPriv.status, error: blockedPriv.body.error };
      // 1. Clear manager links on any direct reports
      await query('UPDATE employees SET manager_id = NULL WHERE manager_id = $1', [req.params.id]);

      // 2. Cascade delete payslip lines and payslips (including validated/paid ones)
      await query(`
        DELETE FROM payslip_lines
         WHERE payslip_id IN (SELECT id FROM payslips WHERE employee_id = $1)
      `, [req.params.id]);
      await query('DELETE FROM payslips WHERE employee_id = $1', [req.params.id]);

      // 3. Cascade delete contracts
      await query('DELETE FROM contracts WHERE employee_id = $1', [req.params.id]);

      // 4. Cascade delete attendance, time off requests, allocations
      await query('DELETE FROM attendance WHERE employee_id = $1', [req.params.id]);
      await query('DELETE FROM time_off_requests WHERE employee_id = $1', [req.params.id]);
      await query('DELETE FROM allocations WHERE employee_id = $1', [req.params.id]);

      // 5. Unlink user account if associated
      await query('UPDATE users SET employee_id = NULL WHERE employee_id = $1', [req.params.id]);

>>>>>>> cce9da488d90263855fb8156d0bd60540ba06d79
      return null;
    },
  },
  // A manager sees their own record plus everyone below them in the chart;
  // an individual contributor sees only themselves.
  scope: {
    filter: (req, params) => employeeScopeFilter(req, 'e.id', params),
    canSee: (req, row) => canSeeEmployee(req, row.id),
  },
});

/** Smart-button counts + live leave balances for the employee form (B2). */
employees.get('/:id/summary', can('employees', 'read'), ah(async (req, res) => {
  const id = req.params.id;
  if (!(await canSeeEmployee(req, id))) {
    return res.status(403).json({ error: 'This record is outside your team' });
  }
  const today = new Date().toISOString().slice(0, 10);
  const count = async (t) => (await one(`SELECT COUNT(*)::int n FROM ${t} WHERE employee_id = $1`, [id])).n;

  if (!(await one('SELECT id FROM employees WHERE id=$1',[id]))) return res.status(404).json({error:'Not found'});
  const balances = await balancesFor(id,today);

  res.json({
    data: {
      contracts: await count('contracts'),
      attendance: await count('attendance'),
      time_off: await count('time_off_requests'),
      allocations: await count('allocations'),
      payslips: scope(req,'payslips') === 'none' ? null : await count('payslips'),
      active_contract: await contractForPeriod(id, today, today),
      balances: balances.map((b) => ({ ...b, remaining: Number(b.allocated) - Number(b.taken) })),
    },
  });
}));


export const departments = crudRouter({
  table: 'departments', module: 'employees', columns: ['name'], orderBy: 'name',
});

<<<<<<< HEAD
export const positions = Router();
positions.get('/', can('employees','read'), ah(async (req,res) => {
  res.json({data:await query(`SELECT p.*, COALESCE(array_agg(d.department_id) FILTER (WHERE d.department_id IS NOT NULL),'{}') AS department_ids
    FROM job_positions p LEFT JOIN job_position_departments d ON d.job_position_id=p.id
    GROUP BY p.id HAVING ($1::int IS NULL OR $1=ANY(array_agg(d.department_id))) ORDER BY p.name`,[req.query.department_id||null])});
}));
positions.post('/',can('employees','write'),ah(async(req,res)=>{
  if (!req.body.name?.trim()) return res.status(400).json({error:'Position name is required'});
  const row=await tx(async(c)=>{
    const {rows:[p]}=await c.query(`INSERT INTO job_positions(name) VALUES ($1)
      ON CONFLICT (lower(btrim(name))) DO UPDATE SET name=EXCLUDED.name RETURNING *`,[req.body.name]);
    if(req.body.department_id) await c.query('INSERT INTO job_position_departments VALUES ($1,$2) ON CONFLICT DO NOTHING',[p.id,req.body.department_id]);
    return p;
  });
  res.status(201).json({data:row});
}));
positions.delete('/:id',can('employees','delete'),ah(async(req,res)=>{
  const p=await one('DELETE FROM job_positions WHERE id=$1 RETURNING id',[req.params.id]);
  if(!p) return res.status(404).json({error:'Not found'});
  res.status(204).end();
}));
=======
export const positions = crudRouter({
  table: 'job_positions', module: 'employees', columns: ['name', 'department_id'], orderBy: 'name',
  filters: { department_id: 'job_positions.department_id' },
});



>>>>>>> cce9da488d90263855fb8156d0bd60540ba06d79
