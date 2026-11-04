import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const capture = process.env.CAPTURE_SCREENSHOTS === 'true';
const output = path.resolve('docs/screenshots');
const manifest = [];

async function ready(page) {
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await expect(page.getByText('Something went wrong', { exact: true })).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

async function shot(page, name, title, role) {
  await ready(page);
  if (!capture) return;
  await fs.mkdir(output, { recursive: true });
  const bytes = await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true, animations: 'disabled' });
  manifest.push({ file: `${name}.png`, title, role, path: new URL(page.url()).pathname + new URL(page.url()).search, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
}

test('admin and employee demo journeys, separate scopes and screenshot gallery', async ({ page }) => {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', res => {
    if (res.url().includes('/api/') && res.status() >= 400 && !res.url().endsWith('/auth/refresh')) errors.push(`${res.status()} ${res.url()}`);
  });
  await page.clock.setFixedTime(new Date('2026-11-04T10:30:00+05:30'));
  await page.goto('/login');
  await expect(page.getByRole('button', { name: /Admin demo/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Employee demo/ })).toBeVisible();
  await shot(page, '01-demo-login', 'Choose an Admin or Employee demo', 'public');
  await page.getByRole('button', { name: /Admin demo/ }).click();
  await expect(page.getByRole('heading', { name: 'Payroll Dashboard' })).toBeVisible();
  await ready(page);
  await page.waitForTimeout(1800); // Allow the chart entrance animation to complete.
  await shot(page, '02-dashboard', 'Payroll dashboard and operational insights', 'admin');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Payroll Dashboard' })).toBeVisible();

  await page.goto('/employees');
  await expect(page.getByRole('heading', { name: 'Employees', exact: true })).toBeVisible();
  await ready(page);
  await expect(page.locator('tbody tr')).toHaveCount(10); // The directory paginates its 25 profiles.
  await expect(page.getByRole('button', { name: '+ New Employee', exact: true })).toHaveCount(0);
  await shot(page, '03-employee-directory', 'Employee directory', 'admin');
  await page.getByRole('button', { name: /Kanban/ }).click();
  await shot(page, '04-employee-kanban', 'People cards across departments', 'admin');
  await page.getByText('Rohan Mehta', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rohan Mehta' })).toBeVisible();
  await shot(page, '05-employee-profile', 'Employee profile and related records', 'admin');

  for (const [route, heading, file, title] of [
    ['/contracts', 'Employee Contracts', '06-contracts', 'Effective-dated employment contracts'],
    ['/attendance', 'Time & Attendance', '07-attendance', 'Attendance and working hours'],
    ['/time-off?tab=requests', 'Time Off & Leaves', '08-leave-requests', 'Leave requests and balances'],
    ['/time-off?tab=allocations', 'Time Off & Leaves', '09-leave-allocations', 'Leave allocations'],
    ['/time-off?tab=types', 'Time Off & Leaves', '10-leave-types', 'Leave policy configuration'],
    ['/schedules', 'Working Schedules', '11-schedules', 'Working schedules'],
  ]) {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await shot(page, file, title, 'admin');
  }
  await page.getByText('Standard 40 Hours/Week', { exact: true }).click();
  await expect(page.getByRole('heading', { name: /Schedule Details:/ })).toBeVisible();
  await shot(page, '12-schedule-details', 'Weekly shift and break details', 'admin');

  await page.goto('/payroll');
  await expect(page.getByRole('heading', { name: 'Payruns', exact: true })).toBeVisible();
  await shot(page, '13-payruns', 'Monthly payroll batches', 'admin');
  await page.getByText('Monthly Payroll — October 2026', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Monthly Payroll — October 2026' })).toBeVisible();
  await shot(page, '14-payrun-detail', 'Paid batch with employee salary breakdown', 'admin');

  await page.goto('/payslips?state=paid');
  await expect(page.getByRole('heading', { name: 'All Payslips', exact: true })).toBeVisible();
  await shot(page, '15-payslips', 'Paid payslip register', 'admin');
  await page.locator('tbody tr').first().click();
  await expect(page.getByRole('heading', { name: /Payslip —/ })).toBeVisible();
  await shot(page, '16-payslip-detail', 'Itemized earnings, deductions and net pay', 'admin');
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download PDF/ }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/^payslip-.*\.pdf$/);
  const stream = await download.createReadStream();
  const chunks = []; for await (const chunk of stream) chunks.push(chunk);
  expect(Buffer.concat(chunks).subarray(0,5).toString()).toBe('%PDF-');

  await page.goto('/config');
  await expect(page.getByRole('heading', { name: 'Salary Structures', exact: true })).toBeVisible();
  await shot(page, '17-salary-structures', 'Reusable salary structures', 'admin');
  await page.getByText('Regular Salary', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rules — Regular Salary' })).toBeVisible();
  await shot(page, '18-salary-rules', 'Ordered salary calculation rules', 'admin');

  await page.goto('/users');
  await expect(page.getByRole('heading', { name: 'User Administration' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ New Login', exact: true })).toHaveCount(0);
  await shot(page, '19-user-administration', 'Role and account overview', 'admin');
  await page.locator('.account-trigger').click();
  await expect(page.getByRole('menuitem', { name: 'Change password' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: /Employee demo/ })).toBeVisible();
  await page.getByRole('button', { name: /Employee demo/ }).click();
  await expect(page.getByRole('heading', { name: 'Rohan Mehta' })).toBeVisible();
  await expect(page.locator('.nav-links').getByRole('link', { name: 'Dashboard', exact: true })).toHaveCount(0);
  await expect(page.getByText('Demo Administrator', { exact: true })).toHaveCount(0);
  await shot(page, '20-employee-self-service', 'Rohan Mehta employee self-service', 'employee');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Rohan Mehta' })).toBeVisible();
  await page.goto('/users');
  await expect(page.getByRole('heading', { name: "You don't have access to this area" })).toBeVisible();

  for(const [route,heading,file,title] of [
    ['/attendance','Time & Attendance','21-my-attendance','Employee attendance history'],
    ['/time-off','Time Off & Leaves','22-my-leave','Employee leave balances'],
    ['/payslips','My Payslips','23-my-payslips','Employee payslip history'],
  ]) {
    await page.goto(route);
    await expect(page.getByRole('heading', {name:heading,exact:true})).toBeVisible();
    await shot(page,file,title,'employee');
  }
  const rows=page.locator('tbody tr');
  expect(await rows.count()).toBeGreaterThan(0);
  for(const row of await rows.all()) await expect(row).toContainText('Rohan Mehta');
  await page.setViewportSize({width:390,height:844});
  await page.goto('/employees');
  await expect(page.getByRole('heading',{name:'Rohan Mehta'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page,'24-mobile-profile','Employee profile on mobile','employee');
  expect(errors).toEqual([]);
  if(capture) {
    expect(new Set(manifest.map(item=>item.sha256)).size).toBe(manifest.length);
    await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify({seedDate:'2026-11-04',source:'Real application, isolated synthetic PGlite preview',screenshots:manifest},null,2)+'\n');
  }
});

test('regular password sign-in works for the private admin and sample employee', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Work email').fill('admin@peoplepay360.example');
  await page.getByLabel('Password', {exact:true}).fill('PreviewAdmin360!');
  await page.getByRole('button', {name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Payroll Dashboard'})).toBeVisible();
  await page.goto('/users');
  await expect(page.getByRole('button',{name:'+ New Login',exact:true})).toBeVisible();
  await page.locator('.account-trigger').click();
  await page.getByRole('menuitem',{name:'Sign out'}).click();
  await page.getByLabel('Work email').fill('rohan.mehta@peoplepay360.example');
  await page.getByLabel('Password',{exact:true}).fill('PreviewOnly360!');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Rohan Mehta'})).toBeVisible();
  await page.goto('/payslips');
  await expect(page.getByRole('heading',{name:'My Payslips'})).toBeVisible();
  await ready(page);
  for(const row of await page.locator('tbody tr').all()) await expect(row).toContainText('Rohan Mehta');
});
