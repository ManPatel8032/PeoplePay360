/** Salary structures & rules, Payrun wizard, Payslips, PDF, bulk email (A5, A6, B5-B8). */
import { Router } from 'express';
import { query, one, tx } from '../db.js';
import { can } from '../auth.js';
<<<<<<< HEAD
import { employeeScopeFilter, canSeeEmployee, isAdmin, blockPayrollCreation, ROLE_HIERARCHY } from '../lib/guards.js';
=======
import { employeeScopeFilter, canSeeEmployee, isAdmin, blockPrivilegedManagement, ROLE_HIERARCHY } from '../lib/guards.js';
>>>>>>> cce9da488d90263855fb8156d0bd60540ba06d79
import { crudRouter, ah } from '../lib/crud.js';
import { computePayslip, getPayslip, contractForPeriod, periodStats } from '../lib/payroll.js';
import { validateFormula } from '../lib/formula.js';
import { renderPayslipPdf } from '../lib/pdf.js';
import { sendPayslipMail } from '../lib/mail.js';

// ---------- Salary structures (A5) ----------
const STRUCT_SQL = `
  SELECT s.*,
         (SELECT COUNT(*)::int FROM salary_rules r WHERE r.structure_id = s.id) AS rule_count,
         (SELECT COUNT(*)::int FROM contracts c WHERE c.structure_id = s.id AND c.state='running') AS employee_count
    FROM salary_structures s`;

export const structures = crudRouter({
  table: 'salary_structures',
  module: 'structures',
  columns: ['name', 'code', 'active'],
  listSql: STRUCT_SQL,
  itemSql: STRUCT_SQL,
  idColumn: 's.id',
  filters: { active: 's.active' },
  searchCol: 's.name',
  orderBy: 's.name',
});

structures.get('/:id/rules', can('rules', 'read'), ah(async (req, res) => {
  const data = await query(
    'SELECT * FROM salary_rules WHERE structure_id = $1 ORDER BY sequence, id', [req.params.id]
  );
  res.json({ data });
}));

// ---------- Salary rules (A6) ----------
export const rules = crudRouter({
  table: 'salary_rules',
  module: 'rules',
  columns: ['structure_id', 'name', 'code', 'category', 'sequence', 'compute_type',
            'amount', 'percent_base', 'formula', 'active'],
  listSql: `SELECT r.*, s.name AS structure_name FROM salary_rules r
              JOIN salary_structures s ON s.id = r.structure_id`,
  itemSql: `SELECT r.*, s.name AS structure_name FROM salary_rules r
              JOIN salary_structures s ON s.id = r.structure_id`,
  idColumn: 'r.id',
  filters: { structure_id: 'r.structure_id', category: 'r.category' },
  searchCol: 'r.name',
  orderBy: 'r.sequence, r.id',
  hooks: {
    // Readable duplicate-code message instead of a raw unique-violation.
    beforeCreate: async (req) => {
      if (!req.body.code || !req.body.structure_id) return null;
      const bad = validateFormula(req.body.formula);
      if (bad) return { status: 400, error: `Formula is not valid: ${bad}` };
      const dup = await one(
        'SELECT id FROM salary_rules WHERE structure_id = $1 AND code = $2',
        [req.body.structure_id, req.body.code]
      );
      return dup
        ? { status: 400, error: `Rule code '${req.body.code}' already exists in this structure` }
        : null;
    },
    // Catch a broken formula when it is saved, not when payroll runs on it.
    beforeUpdate: (req) => {
      const bad = validateFormula(req.body.formula);
      return bad ? { status: 400, error: `Formula is not valid: ${bad}` } : null;
    },
  },
});


/** Dry-run a rule set against a sample context so config screens are not blind. */
rules.post('/preview', can('rules', 'write'), ah(async (req, res) => {
  const { structure_id, employee_id, period_start, period_end } = req.body;
  const employee = await one('SELECT * FROM employees WHERE id = $1', [employee_id]);
  if (!employee) return res.status(400).json({ error: 'Pick an employee to preview against' });
  const contract = await contractForPeriod(employee_id, period_start, period_end);
  const stats = await periodStats(employee, contract, period_start, period_end);
  const { computeRules, buildPayrollContext } = await import('../lib/payroll.js');
  const ctx = buildPayrollContext(contract, stats, period_start, period_end);
  const result = await computeRules(structure_id, ctx);
  res.json({ data: { ...result, stats, contract } });
}));

// ---------- Payruns (B5, B6) ----------
const PAYRUN_SQL = `
  SELECT p.*, s.name AS structure_name, d.name AS department_name,
         (SELECT COUNT(*)::int FROM payslips ps WHERE ps.payrun_id = p.id AND ps.state <> 'cancelled') AS payslip_count,
         (SELECT COALESCE(SUM(ps.net),0) FROM payslips ps WHERE ps.payrun_id = p.id AND ps.state <> 'cancelled') AS total_net
    FROM payruns p
    JOIN salary_structures s ON s.id = p.structure_id
    LEFT JOIN departments d ON d.id = p.department_id`;

/**
 * Immutability guard: validated/paid payruns are historical records.
 * Passed in as hooks — registering these on the router afterwards would be dead
 * code, because the factory already owns PATCH /:id and DELETE /:id.
 */
async function payrunIsMutable(req) {
  const run = await one('SELECT state FROM payruns WHERE id = $1', [req.params.id]);
  if (!run) return { status: 404, error: 'Not found' };
  if (['validated', 'paid'].includes(run.state)) {
    return { status: 400, error: `Cannot modify a ${run.state} payrun — it is a historical record` };
  }
  return null;
}

export const payruns = crudRouter({
  table: 'payruns',
  module: 'payruns',
  columns: ['name', 'structure_id', 'period_start', 'period_end', 'department_id'],
  listSql: PAYRUN_SQL,
  itemSql: PAYRUN_SQL,
  idColumn: 'p.id',
  filters: { state: 'p.state', structure_id: 'p.structure_id', department_id: 'p.department_id' },
  searchCol: 'p.name',
  orderBy: 'p.period_start DESC, p.id DESC',
  hooks: {
    beforeCreate: (req) => req.body.state && req.body.state !== 'draft' ? {error:'New payruns must start as drafts'} : null,
    beforeUpdate: async (req) => {
      if (req.body.state) return {error:'Use the payroll workflow actions to change state'};
      if (await one('SELECT id FROM payslips WHERE payrun_id=$1 LIMIT 1',[req.params.id])) return {error:'A populated payrun cannot change its period or configuration. Create a new draft instead.'};
      return payrunIsMutable(req);
    },
    beforeDelete: payrunIsMutable,
  },
});

/**
 * Wizard step 2: eligible employees for the chosen scope + period.
 * Nothing is created yet — the wizard only creates on "Create Payrun" (B5).
 */
payruns.post('/eligible', can('payruns', 'read'), ah(async (req, res) => {
  const { period_start, period_end, structure_id, department_id, employee_type } = req.body;
  if (!period_start || !period_end)
    return res.status(400).json({ error: 'Period start and period end are required' });
  if (period_end < period_start)
    return res.status(400).json({ error: 'Period end must be on or after period start' });

  const params = [period_end, period_start];
  let filter = '';
  if (department_id) { params.push(department_id); filter += ` AND e.department_id = $${params.length}`; }
  if (employee_type) { params.push(employee_type); filter += ` AND e.employee_type = $${params.length}`; }
  if (structure_id) {
    params.push(structure_id);
    filter += ` AND (c.structure_id = $${params.length} OR (c.structure_id IS NULL AND c.id IS NOT NULL))`;
  }

  const rows = await query(
    `SELECT e.id, e.name, e.employee_type, e.bank_account, d.name AS department_name,
            c.id AS contract_id, c.name AS contract_name, c.wage, c.end_date AS contract_end,
            c.structure_id, st.name AS structure_name,
            (SELECT u.role FROM users u WHERE u.employee_id = e.id AND u.is_active = TRUE ORDER BY u.id LIMIT 1) AS user_role,
            -- Overlap, not an exact period match: paid for 1-31 Aug rules out 15-31 Aug.
            (SELECT COUNT(*)::int FROM payslips ps
              WHERE ps.employee_id = e.id AND ps.state <> 'cancelled'
                AND ps.period_start <= $1 AND ps.period_end >= $2) AS existing_payslips,
            (SELECT string_agg(ps.period_start || ' → ' || ps.period_end, ', ' ORDER BY ps.period_start)
               FROM payslips ps
              WHERE ps.employee_id = e.id AND ps.state <> 'cancelled'
                AND ps.period_start <= $1 AND ps.period_end >= $2) AS overlapping_periods
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN LATERAL (
            SELECT * FROM contracts c2
             WHERE c2.employee_id = e.id AND c2.state IN ('running','expired')
               AND c2.start_date <= $1 AND (c2.end_date IS NULL OR c2.end_date >= $2)
             ORDER BY c2.start_date DESC LIMIT 1
       ) c ON TRUE
       LEFT JOIN salary_structures st ON st.id = c.structure_id
      WHERE e.status <> 'inactive' ${filter}
      ORDER BY e.name`,
    params
  );

  res.json({
    data: rows.map((r) => {
      let hierarchyBlocker = null;
      if (!isAdmin(req)) {
        const callerEmpId = req.user?.employee_id;
        const callerRank = ROLE_HIERARCHY[req.user?.role] || 1;
        const targetRank = ROLE_HIERARCHY[r.user_role || 'employee'] || 1;

        if (callerEmpId && r.id === callerEmpId) {
          hierarchyBlocker = 'You cannot create your own payroll (Admin only)';
        } else if (targetRank >= callerRank) {
          if (r.user_role === 'payroll_manager') {
            hierarchyBlocker = 'Payroll Manager payroll must be processed by an Admin';
          } else if (r.user_role === 'payroll_user') {
            hierarchyBlocker = 'Payroll User payroll must be processed by a Payroll Manager or Admin';
          } else {
            hierarchyBlocker = `Cannot process payroll for ${r.user_role?.replace('_', ' ') || 'this role'} (Admin only)`;
          }
        }
      }

      const blockers = [
        !r.contract_id && 'No contract for this period',
        r.existing_payslips > 0 && `Already payrolled for ${r.overlapping_periods}`,
        hierarchyBlocker,
      ].filter(Boolean);

      return {
        ...r,
        eligible: !!r.contract_id && r.existing_payslips === 0 && !hierarchyBlocker,
        blockers,
        warnings: [
          !r.bank_account && 'Missing bank details',
        ].filter(Boolean),
      };
    }),
  });
}));

/** Wizard "Create Payrun": creates the batch with only the selected employees (B5). */
payruns.post('/wizard', can('payruns', 'write'), ah(async (req, res) => {
  const { name, structure_id, period_start, period_end, department_id, employee_ids = [] } = req.body;
  if (!structure_id || !period_start || !period_end)
    return res.status(400).json({ error: 'Structure and period are required' });
  if (period_end < period_start)
    return res.status(400).json({ error: 'Period end must be on or after period start' });
  if (!Array.isArray(employee_ids) || !employee_ids.length)
    return res.status(400).json({ error: 'Select at least one employee' });

  if (new Set(employee_ids).size !== employee_ids.length) return res.status(400).json({error:'Select each employee only once'});
  for (const id of employee_ids) {
    const emp=await one("SELECT * FROM employees WHERE id=$1 AND status<>'inactive'",[id]);
    const contract=emp && await contractForPeriod(id,period_start,period_end);
    if (!contract || (contract.structure_id && contract.structure_id !== Number(structure_id))) return res.status(400).json({error:'Every employee needs an active contract matching the selected structure'});
  }

  // Hierarchy and Self-Payroll Guard
  if (!isAdmin(req)) {
    for (const empId of employee_ids) {
      const blocked = await blockPrivilegedManagement(req, empId);
      if (blocked) {
        return res.status(blocked.status).json(blocked.body);
      }
    }
  }

  // Nobody may be paid twice for the same day. Refused here rather than left to
  // a warning at validation time, because by then the payslips already exist.
  const clashes = await query(
    `SELECT e.name, ps.period_start, ps.period_end, ps.state, r.name AS payrun_name
       FROM payslips ps
       JOIN employees e ON e.id = ps.employee_id
       JOIN payruns r ON r.id = ps.payrun_id
      WHERE ps.employee_id = ANY($1::int[]) AND ps.state <> 'cancelled'
        AND ps.period_start <= $3::date AND ps.period_end >= $2::date
      ORDER BY e.name, ps.period_start`,
    [employee_ids, period_start, period_end]
  );
  if (clashes.length) {
    return res.status(409).json({
      error: 'Some of the selected employees are already payrolled for an overlapping period',
      blockers: clashes.map(
        (c) => `${c.name}: ${c.period_start} → ${c.period_end} (${c.payrun_name}, ${c.state})`
      ),
    });
  }

  const payrunId = await tx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO payruns (name, structure_id, period_start, period_end, department_id)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [name || `Payrun ${period_start} → ${period_end}`, structure_id, period_start, period_end, department_id || null]
    );
    const id = rows[0].id;
    for (const empId of employee_ids) {
      await c.query(
        `INSERT INTO payslips (payrun_id, employee_id, period_start, period_end, structure_id)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (payrun_id, employee_id) DO NOTHING`,
        [id, empId, period_start, period_end, structure_id]
      );
    }
    return id;
  });

  res.status(201).json({ data: await payrunDetail(payrunId) });
}));

async function payrunDetail(id) {
  const run = await one(PAYRUN_SQL + ' WHERE p.id = $1', [id]);
  if (!run) return null;
  run.payslips = await query(
    `SELECT ps.*, COALESCE((SELECT warnings FROM payslip_warning_summary WHERE payslip_id=ps.id),'[]'::jsonb) AS warnings, e.name AS employee_name, e.employee_number, e.bank_account, d.name AS department_name
       FROM payslips ps
       JOIN employees e ON e.id = ps.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
      WHERE ps.payrun_id = $1 AND ps.state <> 'cancelled' ORDER BY e.name`,
    [id]
  );
  run.warning_count = run.payslips.reduce(
    (n, p) => n + (p.warnings || []).filter((w) => w.level === 'error').length, 0
  );
  return run;
}

payruns.get('/:id/detail', can('payruns', 'read'), ah(async (req, res) => {
  const data = await payrunDetail(req.params.id);
  if (!data) return res.status(404).json({ error: 'Not found' });
  res.json({ data });
}));

/** Compute every payslip in the run (B6). */
payruns.post('/:id/compute', can('payruns', 'write'), ah(async (req, res) => tx(async (c) => {
  await c.query('SELECT id FROM payruns WHERE id=$1 FOR UPDATE',[req.params.id]);
  const run = await one('SELECT * FROM payruns WHERE id = $1', [req.params.id]);
  if (!run) return res.status(404).json({ error: 'Not found' });
  if (!['draft', 'computed'].includes(run.state))
    return res.status(400).json({ error: `Cannot compute a ${run.state} payrun` });

  if (!isAdmin(req)) {
    const slips = await query("SELECT employee_id FROM payslips WHERE payrun_id = $1 AND state <> 'cancelled'", [run.id]);
    for (const s of slips) {
      const blocked = await blockPrivilegedManagement(req, s.employee_id);
      if (blocked) {
        return res.status(blocked.status).json({
          error: `Cannot compute payrun: ${blocked.body.error}`,
        });
      }
    }
  }

<<<<<<< HEAD
  const slips = await query("SELECT id FROM payslips WHERE payrun_id = $1 AND state<>'cancelled'", [run.id]);
  if (!slips.length) return res.status(400).json({error:'A payrun needs at least one payslip'});
  for (const s of slips) await computePayslip(s.id);
=======
  const slips = await query('SELECT id FROM payslips WHERE payrun_id = $1', [run.id]);
  const CHUNK_SIZE = 5;
  for (let i = 0; i < slips.length; i += CHUNK_SIZE) {
    const chunk = slips.slice(i, i + CHUNK_SIZE);
    await Promise.all(chunk.map((s) => computePayslip(s.id)));
  }
>>>>>>> cce9da488d90263855fb8156d0bd60540ba06d79
  await query("UPDATE payruns SET state='computed' WHERE id=$1", [run.id]);
  res.json({ data: await payrunDetail(run.id) });
})));

/** Validate — blocked while any payslip still carries an error-level warning (B6). */
payruns.post('/:id/validate', can('payruns', 'write'), ah(async (req, res) => tx(async (c) => {
  await c.query('SELECT id FROM payruns WHERE id=$1 FOR UPDATE',[req.params.id]);
  const run = await payrunDetail(req.params.id);
  if (!run) return res.status(404).json({ error: 'Not found' });
  if (run.state === 'draft') return res.status(400).json({ error: 'Compute the payrun first' });
  if (['validated', 'paid'].includes(run.state))
    return res.status(400).json({ error: `Payrun is already ${run.state}` });

  if (!isAdmin(req)) {
    for (const p of run.payslips) {
      const blocked = await blockPrivilegedManagement(req, p.employee_id);
      if (blocked) {
        return res.status(blocked.status).json({
          error: `Cannot validate payrun: ${blocked.body.error}`,
        });
      }
    }
  }

<<<<<<< HEAD
  if (run.state !== 'computed' || !run.payslips.length) return res.status(400).json({error:'Compute a nonempty payrun first'});
  // Recheck every input at validation, including newly removed bank details.
  for (const p of run.payslips) await computePayslip(p.id);
  const refreshed=await payrunDetail(run.id);
  const blocking=refreshed.payslips.flatMap(p=>(p.warnings||[]).filter(w=>w.level==='error').map(w=>`${p.employee_name}: ${w.message}`));
  if (blocking.length) return res.status(400).json({error:'Resolve blocking warnings before validating',blockers:blocking});
=======
  let blocking = run.payslips.flatMap((p) =>
    (p.warnings || []).filter((w) => w.level === 'error').map((w) => `${p.employee_name}: ${w.message}`)
  );

  // If there are blocking warnings, recompute those slips to check if external fixes (e.g. bank details) resolved them
  if (blocking.length) {
    const errorSlips = run.payslips.filter((p) => (p.warnings || []).some((w) => w.level === 'error'));
    const CHUNK_SIZE = 5;
    for (let i = 0; i < errorSlips.length; i += CHUNK_SIZE) {
      const chunk = errorSlips.slice(i, i + CHUNK_SIZE);
      await Promise.all(chunk.map((p) => computePayslip(p.id)));
    }
    const refreshed = await payrunDetail(run.id);
    run.payslips = refreshed.payslips;
    blocking = run.payslips.flatMap((p) =>
      (p.warnings || []).filter((w) => w.level === 'error').map((w) => `${p.employee_name}: ${w.message}`)
    );
  }

  if (blocking.length && !(req.body.force && req.user?.role === 'admin'))
    return res.status(400).json({ error: 'Resolve blocking warnings before validating', blockers: blocking });
>>>>>>> cce9da488d90263855fb8156d0bd60540ba06d79

  await tx(async (c) => {
    await c.query("UPDATE payslips SET state='validated' WHERE payrun_id=$1 AND state<>'cancelled'", [run.id]);
    await c.query("UPDATE payruns SET state='validated' WHERE id=$1", [run.id]);
  });
  res.json({ data: await payrunDetail(run.id) });
})));

payruns.post('/:id/mark-paid', can('payruns', 'write'), ah(async (req, res) => tx(async (c) => {
  await c.query('SELECT id FROM payruns WHERE id=$1 FOR UPDATE',[req.params.id]);
  const run = await one('SELECT * FROM payruns WHERE id = $1', [req.params.id]);
  if (!run) return res.status(404).json({ error: 'Not found' });
  if (run.state !== 'validated') return res.status(400).json({ error: 'Validate the payrun first' });

  if (!isAdmin(req)) {
    const slips = await query("SELECT employee_id FROM payslips WHERE payrun_id = $1 AND state <> 'cancelled'", [run.id]);
    for (const s of slips) {
      const blocked = await blockPrivilegedManagement(req, s.employee_id);
      if (blocked) {
        return res.status(blocked.status).json({
          error: `Cannot mark payrun paid: ${blocked.body.error}`,
        });
      }
    }
  }

  await tx(async (c) => {
    await c.query("UPDATE payslips SET state='paid' WHERE payrun_id=$1 AND state='validated'", [run.id]);
    await c.query("UPDATE payruns SET state='paid' WHERE id=$1", [run.id]);
  });
  res.json({ data: await payrunDetail(run.id) });
})));

/** Bulk payslip email (B8). */
payruns.post('/:id/send-payslips', can('payruns', 'write'), ah(async (req, res) => {
  const run = await payrunDetail(req.params.id);
  if (!run) return res.status(404).json({ error: 'Not found' });
  if (!['validated', 'paid'].includes(run.state))
    return res.status(400).json({ error: 'Validate the payrun before sending payslips' });

  const results = [];
  for (const p of run.payslips) {
    const slip = await getPayslip(p.id);
    if (!slip.work_email) { results.push({ payslip_id: p.id, employee: slip.employee_name, ok: false, reason: 'No work email' }); continue; }
    try {
      const pdf = await renderPayslipPdf(slip);
      const info = await sendPayslipMail(slip, pdf);
      await query('UPDATE payslips SET sent_at = now() WHERE id = $1', [p.id]);
      results.push({ payslip_id: p.id, employee: slip.employee_name, ok: true, ...info });
    } catch (err) {
      results.push({ payslip_id: p.id, employee: slip.employee_name, ok: false, reason: err.message });
    }
  }
  res.json({ data: { sent: results.filter((r) => r.ok).length, total: results.length, results } });
}));

// ---------- Payslips (B7, B8) ----------
export const payslips = Router();

/** A payslip is visible if its employee is inside the caller's scope. */
const enforceSelfScope = (req, slip) => canSeeEmployee(req, slip.employee_id, 'payslips');

payslips.get('/', can('payslips', 'read'), ah(async (req, res) => {
  const params = [];
  const where = [];

  // Managers see their subtree's payslips; ICs see only their own.
  const scopeSql = await employeeScopeFilter(req, 'ps.employee_id', params, 'payslips');
  if (scopeSql) where.push(scopeSql);

  for (const [q, col] of Object.entries({ payrun_id: 'ps.payrun_id', employee_id: 'ps.employee_id', state: 'ps.state' })) {
    if (req.query[q]) { params.push(req.query[q]); where.push(`${col} = $${params.length}`); }
  }
  const data = await query(
    `SELECT ps.*, COALESCE((SELECT warnings FROM payslip_warning_summary WHERE payslip_id=ps.id),'[]'::jsonb) AS warnings, e.name AS employee_name, e.employee_number, d.name AS department_name,
            r.name AS payrun_name, s.name AS structure_name
       FROM payslips ps
       JOIN employees e ON e.id = ps.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN payruns r ON r.id = ps.payrun_id
       LEFT JOIN salary_structures s ON s.id = ps.structure_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY ps.period_start DESC, e.name`,
    params
  );
  res.json({ data });
}));

payslips.get('/:id', can('payslips', 'read'), ah(async (req, res) => {
  const data = await getPayslip(req.params.id);
  if (!data) return res.status(404).json({ error: 'Not found' });
  if (!(await enforceSelfScope(req, data)))
    return res.status(403).json({ error: 'You can only view your own payslips' });
  res.json({ data });
}));

payslips.post('/:id/compute', can('payslips', 'write'), ah(async (req, res) => {
  const slip = await getPayslip(req.params.id);
  if (!slip) return res.status(404).json({ error: 'Not found' });

  if (!isAdmin(req)) {
    const blocked = await blockPrivilegedManagement(req, slip.employee_id);
    if (blocked) return res.status(blocked.status).json(blocked.body);
  }

  res.json({ data: await computePayslip(req.params.id) });
}));

payslips.get('/:id/pdf', can('payslips', 'read'), ah(async (req, res) => {
  const slip = await getPayslip(req.params.id);
  if (!slip) return res.status(404).json({ error: 'Not found' });
  if (!(await enforceSelfScope(req, slip)))
    return res.status(403).json({ error: 'You can only download your own payslip' });
  const pdf = await renderPayslipPdf(slip);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition',
    `inline; filename="payslip-${slip.employee_name.replace(/\W+/g, '-')}-${slip.period_start}.pdf"`);
  res.send(pdf);
}));

payslips.post('/:id/send', can('payslips', 'write'), ah(async (req, res) => {
  const slip = await getPayslip(req.params.id);
  if (!slip) return res.status(404).json({ error: 'Not found' });
  if (!['validated','paid'].includes(slip.state)) return res.status(400).json({error:'Validate the payslip before sending it'});
  if (!slip.work_email) return res.status(400).json({ error: 'Employee has no work email' });
  try {
    const info = await sendPayslipMail(slip, await renderPayslipPdf(slip));
    await query('UPDATE payslips SET sent_at = now() WHERE id = $1', [slip.id]);
    res.json({ data: info });
  } catch (err) {
    console.error('[mail:error]', err);
    res.status(502).json({ error: `Email failed: ${err.message}` });
  }
}));

payslips.delete('/:id', can('payslips', 'delete'), ah(async (req, res) => {
  const slip = await one(
    `SELECT ps.id, ps.state, pr.state AS run_state
       FROM payslips ps
       LEFT JOIN payruns pr ON pr.id = ps.payrun_id
      WHERE ps.id = $1`,
    [req.params.id]
  );
  if (!slip) return res.status(404).json({ error: 'Not found' });
  if (['validated', 'paid'].includes(slip.state) || ['validated', 'paid'].includes(slip.run_state)) {
    return res.status(400).json({ error: 'Cannot delete a payslip from a validated or paid payrun' });
  }
  await query('DELETE FROM payslips WHERE id = $1', [req.params.id]);
  res.status(204).end();
}));

