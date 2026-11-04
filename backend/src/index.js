import './config.js';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { migrate, waitForDb, query, pool } from './db.js';
import { validateInputs } from './lib/validation.js';
import { attachUser, permissionsFor } from './auth.js';
import { ah } from './lib/crud.js';
import authRouter from './routes/auth.js';
import usersRouter from './routes/users.js';
import { employees, departments, positions } from './routes/employees.js';
import { contracts } from './routes/contracts.js';
import { schedules } from './routes/schedules.js';
import { attendance } from './routes/attendance.js';
import * as timeoff from './routes/timeoff.js';
import * as payroll from './routes/payroll.js';
import dashboard from './routes/dashboard.js';

export const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
if (process.env.APP_ORIGIN) app.use(cors({ origin: process.env.APP_ORIGIN, credentials: true }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'");
  next();
});
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use('/api', (_req,res,next) => { res.setHeader('Cache-Control','no-store'); next(); });
app.use('/api', validateInputs);

app.get('/api/health', ah(async (_req, res) => {
  const r = await query('SELECT 1 AS ok');
  res.json({ ok: true, db: r[0].ok === 1 });
}));

app.use('/api', attachUser);
app.use('/api', (req,res,next) => {
  if (req.user?.must_change_password && !['/auth/me','/auth/change-password','/auth/logout','/auth/refresh','/auth/login'].includes(req.path)) {
    return res.status(403).json({error:'Change your password before accessing the application'});
  }
  if (process.env.DEMO_READ_ONLY === 'true' && req.user?.role !== 'admin' && !['GET','HEAD','OPTIONS'].includes(req.method)
      && ((!req.path.startsWith('/auth/') && !req.path.endsWith('/eligible') && !req.path.endsWith('/preview')) || req.path==='/auth/change-password')) {
    return res.status(403).json({error:'This showcase account is read-only'});
  }
  next();
});

// Section 1: Auth & User management
app.use('/api/auth', authRouter);
app.use('/api/users', usersRouter);

// Backward-compatible me endpoint for demo role switcher
app.get('/api/me', (req, res) => req.user ? res.json({ data: { user: req.user, permissions: permissionsFor(req.user.role) } }) : res.status(401).json({error:'Authentication required'}));

// HR
app.use('/api/employees', employees);
app.use('/api/contracts', contracts);
app.use('/api/schedules', schedules);
app.use('/api/attendance', attendance);
app.use('/api/departments', departments);
app.use('/api/positions', positions);

// Time off
app.use('/api/time-off/types', timeoff.types);
app.use('/api/time-off/allocations', timeoff.allocations);
app.use('/api/time-off/requests', timeoff.requests);

// Payroll
app.use('/api/structures', payroll.structures);
app.use('/api/rules', payroll.rules);
app.use('/api/payruns', payroll.payruns);
app.use('/api/payslips', payroll.payslips);
app.use('/api/dashboard', dashboard);

const frontend = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
if (fs.existsSync(path.join(frontend,'index.html'))) {
  app.use(express.static(frontend, { index: false }));
  app.get('*', (req,res,next) => (req.path==='/api'||req.path.startsWith('/api/')) ? next() : res.sendFile(path.join(frontend,'index.html')));
}

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

/**
 * A rejected constraint is the caller sending bad data, not the server
 * failing — surface those as 400 rather than leaking a 500 and a raw
 * Postgres message.
 */
const PG_BAD_REQUEST = {
  '23514': 'check_violation',
  '23505': 'unique_violation',
  '23503': 'foreign_key_violation',
  '23502': 'not_null_violation',
  '22001': 'string_too_long',
  '22007': 'invalid_datetime',
  '22P02': 'invalid_text_representation',
  '23P01': 'overlapping_records',
  '22008': 'invalid_datetime',
};

function friendlyDbError(err) {
  switch (err.code) {
    case '23505':
      return 'That value is already in use';
    case '23503':
      return 'This record is missing or is still referenced by other records';
    case '23P01':
      return 'This record overlaps an existing entry. Review its employee and dates or times.';
    case '23502':
      return `${err.column ? `"${err.column}"` : 'A required field'} cannot be empty`;
    case '22P02':
    case '22007':
      return 'A value has the wrong format';
    default:
      // CHECK constraints and RAISE EXCEPTION carry their own readable text.
      return err.message;
  }
}

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err?.code && PG_BAD_REQUEST[err.code]) {
    console.warn(`[400] ${err.code} ${err.message}`);
    return res.status(400).json({ error: friendlyDbError(err), code: err.code });
  }
  console.error(err);
  const status = err.status || 500;
  res.status(status).json({ error: status >= 500 ? 'Server error. Please try again.' : err.message });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const PORT = Number(process.env.PORT) || 3000;
  await waitForDb();
  await migrate();
  const server = app.listen(PORT, '0.0.0.0', () => console.log(`PeoplePay360 -> http://localhost:${PORT}`));
  for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => {
    const deadline = setTimeout(()=>process.exit(1),10000).unref();
    server.close(async () => { await pool.end(); clearTimeout(deadline); process.exit(0); });
  });
}

