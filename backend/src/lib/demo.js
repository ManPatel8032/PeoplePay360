import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { query, one, tx } from '../db.js';

export const DEMO_PROFILES = Object.freeze({
  admin: { email: 'demo.admin@peoplepay360.example', role: 'admin', label: 'Admin demo', description: 'Explore the dashboard, people and payroll.' },
  employee: { email: 'rohan.mehta@peoplepay360.example', role: 'employee', label: 'Employee demo', description: 'Meet Rohan. View his profile, leave and payslips.' },
});

export const demoLoginEnabled = () => process.env.DEMO_LOGIN_ENABLED === 'true' && process.env.DEMO_READ_ONLY === 'true';
export const isReadOnlyDemo = (user) => !!user && (user.is_demo || (process.env.DEMO_READ_ONLY === 'true' && user.role !== 'admin'));

/** Opt-in provisioning for the synthetic showcase only. Never resets data or
 * exposes the private administrator's account, password or session. */
export async function ensureDemoAccounts() {
  if (!demoLoginEnabled()) return;
  await tx(async () => {
    await query('SELECT pg_advisory_xact_lock(360,5)');
    const employee = await one(`SELECT u.id, u.role, e.name, e.work_email
      FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.email=$1`, [DEMO_PROFILES.employee.email]);
    if (!employee || employee.role !== 'employee' || employee.name !== 'Rohan Mehta' || employee.work_email !== DEMO_PROFILES.employee.email) {
      throw new Error('Demo login requires the synthetic Rohan Mehta seed profile. Use a separate seeded showcase database.');
    }
    await query(`INSERT INTO users(name,email,password_hash,role,is_active,must_change_password,is_demo)
      VALUES ('Demo Administrator',$1,$2,'admin',TRUE,FALSE,TRUE) ON CONFLICT DO NOTHING`,
      [DEMO_PROFILES.admin.email, await bcrypt.hash(crypto.randomBytes(32).toString('hex'),10)]);
    const admin = await one('SELECT role,is_demo FROM users WHERE email=$1',[DEMO_PROFILES.admin.email]);
    if (admin?.role !== 'admin' || !admin.is_demo) throw new Error('The demo administrator email is already used by a non-demo account.');
    await query('UPDATE users SET is_demo=TRUE,must_change_password=FALSE WHERE id=$1 AND NOT is_demo',[employee.id]);
  });
}

export async function availableDemoProfiles() {
  if (!demoLoginEnabled()) return [];
  const users = await query(`SELECT email,role,employee_id FROM users
    WHERE is_demo AND is_active AND NOT must_change_password AND email=ANY($1::text[])`,
    [Object.values(DEMO_PROFILES).map(p=>p.email)]);
  return Object.entries(DEMO_PROFILES).filter(([id,p]) => users.some(u=>u.email===p.email && u.role===p.role && (id!=='employee'||u.employee_id)))
    .map(([id,p])=>({id,label:p.label,description:p.description}));
}
