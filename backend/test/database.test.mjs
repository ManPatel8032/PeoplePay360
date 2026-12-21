import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
// Tests never connect to the normal .env database.
if(process.env.TEST_DATABASE_URL) process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.SEED_DATE='2026-11-04';
process.env.ALLOW_DEV_AUTH='0';
process.env.NODE_ENV='test';
process.env.SMTP_HOST='';
process.env.SEED_PASSWORD='TestPassword360!';
process.env.ADMIN_PASSWORD='TestPassword360!';
process.env.DEMO_READ_ONLY='false';
process.env.DEMO_LOGIN_ENABLED='false';
const {testDatabase}=await import('./helpers/database.mjs');
const {migrate,query,one,tx}=await import('../src/db.js');
const {seedDemo}=await import('../src/seed.js');
const db=await testDatabase();

test('PostgreSQL migrations, seed integrity and real API workflows',async(t)=>{
  let server;
  try {
    await query(await readFile(new URL('../src/schema.sql',import.meta.url),'utf8'));
    const legacyEmployee=await one("INSERT INTO employees(id,name) VALUES (900001,'Legacy attendance fixture') RETURNING id");
    await query(`INSERT INTO attendance(employee_id,check_in,check_out,status,notes) VALUES
      ($1,'2026-01-01T09:00:00+05:30',NULL,'late','legacy-open-1'),
      ($1,'2026-01-02T09:00:00+05:30',NULL,'present','legacy-open-2'),
      ($1,'2026-01-03T09:00:00+05:30','2026-01-03T17:00:00+05:30','present','legacy-closed')`,
    [legacyEmployee.id]);
    await migrate();
    const repaired=await query('SELECT check_in,check_out,status,notes FROM attendance WHERE employee_id=$1 ORDER BY check_in',[legacyEmployee.id]);
    assert.equal(repaired.length,3);
    assert.equal(repaired[0].check_out,new Date('2026-01-02T09:00:00+05:30').toISOString());
    assert.equal(repaired[0].status,'late');
    assert.equal(repaired[0].notes,'legacy-open-1');
    assert.equal(repaired[1].check_out,null);
    assert.equal(repaired[1].notes,'legacy-open-2');
    assert.equal(repaired[2].check_out,new Date('2026-01-03T17:00:00+05:30').toISOString());
    await assert.rejects(query("INSERT INTO attendance(employee_id,check_in) VALUES ($1,'2026-01-04T09:00:00+05:30')",[legacyEmployee.id]));
    await query('DELETE FROM employees WHERE id=$1',[legacyEmployee.id]);
    await migrate();
    assert.equal((await one('SELECT count(*)::int n FROM schema_migrations')).n,4);
    await seedDemo();
    await seedDemo();
    assert.equal((await one('SELECT count(*)::int n FROM employees')).n,25);
    await t.test('seed contracts start on or after employment and paid history has no blockers',async()=>{
      assert.equal((await one('SELECT count(*)::int n FROM contracts c JOIN employees e ON e.id=c.employee_id WHERE c.start_date<e.join_date')).n,0);
      assert.equal((await one("SELECT count(*)::int n FROM payslip_warnings w JOIN payslips p ON p.id=w.payslip_id WHERE p.state='paid' AND w.level='error'")).n,0);
      assert.equal((await one("SELECT count(*)::int n FROM attendance a JOIN time_off_requests r ON r.employee_id=a.employee_id AND (a.check_in AT TIME ZONE 'Asia/Kolkata')::date BETWEEN r.date_from AND r.date_to WHERE r.state='approved'")).n,0);
      assert.equal((await one("SELECT count(*)::int n FROM employees WHERE work_email<>lower(trim(work_email)) OR bank_account IS NULL")).n,0);
    });
    await t.test('SQL guards protect finalized payslips, child lines and contracts',async()=>{
      const p=await one("SELECT * FROM payslips WHERE state='paid' LIMIT 1");
      for(const [sql,args] of [
        ['DELETE FROM payslips WHERE id=$1',[p.id]],
        ['UPDATE payslips SET net=net+1 WHERE id=$1',[p.id]],
        ['UPDATE payslip_lines SET amount=amount+1 WHERE payslip_id=$1',[p.id]],
        ['UPDATE contracts SET wage=wage+1 WHERE id=$1',[p.contract_id]],
        ["UPDATE payslips SET period_end=period_end-1,sent_at=now() WHERE id=$1",[p.id]],
      ]) await assert.rejects(query(sql,args));
      await query('UPDATE payslips SET sent_at=now() WHERE id=$1',[p.id]);
    });
    await t.test('uniqueness, relationship and overlap constraints reject inconsistent SQL',async()=>{
      const e=await one('SELECT * FROM employees ORDER BY id LIMIT 1');
      await assert.rejects(query('INSERT INTO employees(name,work_email) VALUES ($1,$2)',['Duplicate',e.work_email.toUpperCase()]));
      await assert.rejects(query('UPDATE employees SET department_id=$1 WHERE id=$2',[2,e.id]));
      const c=await one("SELECT * FROM contracts WHERE employee_id=$1 AND state='running'",[e.id]);
      await assert.rejects(query("INSERT INTO contracts(employee_id,name,start_date,wage,structure_id) VALUES ($1,'Overlap',$2,100,$3)",[e.id,c.start_date,c.structure_id]));
      const att=await one('SELECT * FROM attendance LIMIT 1');
      await assert.rejects(query('INSERT INTO attendance(employee_id,check_in,check_out) VALUES ($1,$2,$3)',[att.employee_id,att.check_in,att.check_out]));
    });
    await t.test('transaction failures roll back all prior writes',async()=>{
      await assert.rejects(tx(async()=>{await query("INSERT INTO departments(name) VALUES ('Rollback example')");throw new Error('cancel');}));
      assert.equal(await one("SELECT id FROM departments WHERE name='Rollback example'"),null);
    });
    const {app}=await import('../src/index.js');
    server=app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    const url=`http://127.0.0.1:${server.address().port}/api`;
    async function call(path,{token,cookie,body,method='GET'}={}) {
      const res=await fetch(url+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} :{}),...(cookie?{Cookie:cookie}:{}),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
      const json=res.status===204?null:await res.json();
      return {status:res.status,json,cookie:res.headers.get('set-cookie')?.split(';')[0]};
    }
    let admin,employee;
    await t.test('forced password change is enforced by API and logout invalidates access tokens',async()=>{
      admin=await call('/auth/login',{method:'POST',body:{email:'admin@peoplepay360.example',password:process.env.SEED_PASSWORD||'Password123!'}});
      assert.equal(admin.status,200);
      const token=admin.json.accessToken;
      assert.equal((await call('/employees',{token})).status,403);
      assert.equal((await call('/auth/change-password',{method:'POST',token,cookie:admin.cookie,body:{currentPassword:process.env.SEED_PASSWORD||'Password123!',newPassword:'AuditNewPassword123!'}})).status,204);
      assert.equal((await call('/employees',{token})).status,200);
      employee=await call('/auth/login',{method:'POST',body:{email:'rohan.mehta@peoplepay360.example',password:process.env.SEED_PASSWORD||'Password123!'}});
      assert.equal(employee.status,200);
      assert.equal((await call('/auth/logout',{method:'POST',cookie:employee.cookie})).status,204);
      assert.equal((await call('/auth/me',{token:employee.json.accessToken})).status,401);
    });
    await t.test('actual API validates malformed values and preserves employee history',async()=>{
      const token=admin.json.accessToken;
      assert.equal((await call('/time-off/requests/preview?employee_id=1&date_from=2026-02-30&date_to=2026-03-01',{token})).status,400);
      assert.equal((await call('/employees/1',{method:'DELETE',token})).status,409);
      assert.equal((await call('/employees/1',{token})).status,200);
      assert.equal((await call('/payruns',{method:'POST',token,body:{name:'Bypass',structure_id:1,period_start:'2027-01-01',period_end:'2027-01-31',state:'paid'}})).status,400);
    });
    await t.test('compute, validate, PDF and mark paid run against the application routes',async()=>{
      const token=admin.json.accessToken;
      const run=await one("SELECT id FROM payruns WHERE state='draft' ORDER BY id LIMIT 1");
      for(const action of ['compute','validate','mark-paid']) {
        const result=await call(`/payruns/${run.id}/${action}`,{method:'POST',token,body:{}});
        assert.equal(result.status,200,JSON.stringify(result.json));
      }
      const slip=await one('SELECT id FROM payslips WHERE payrun_id=$1 LIMIT 1',[run.id]);
      const pdf=await fetch(url+`/payslips/${slip.id}/pdf`,{headers:{Authorization:`Bearer ${token}`}});
      assert.equal(pdf.status,200);
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,4).toString(),'%PDF');
    });
    await t.test('all module list endpoints execute their real SQL',async()=>{
      const token=admin.json.accessToken;
      for(const path of ['/employees','/contracts','/schedules','/attendance','/departments','/positions','/users',
        '/time-off/types','/time-off/allocations','/time-off/requests','/structures','/rules','/payruns','/payslips','/dashboard','/employees/1/summary']) {
        const result=await call(path,{token});
        assert.equal(result.status,200,path+': '+JSON.stringify(result.json));
      }
      assert.equal((await call('/auth/login',{method:'POST',body:{email:'bad',password:1}})).status,400);
    });
    await t.test('Employee and HR scopes are enforced on actual endpoints',async()=>{
      const emp=await one("UPDATE users SET must_change_password=FALSE WHERE email='rohan.mehta@peoplepay360.example' RETURNING employee_id");
      const session=await call('/auth/login',{method:'POST',body:{email:'rohan.mehta@peoplepay360.example',password:process.env.SEED_PASSWORD||'Password123!'}});
      const token=session.json.accessToken;
      const employees=await call('/employees',{token});
      assert.equal(employees.json.data.length,1);
      assert.equal(employees.json.data[0].id,emp.employee_id);
      assert.equal((await call('/employees/1',{token})).status,403);
      assert.equal((await call('/contracts/1/check-overlap',{method:'POST',token,body:{}})).status,403);
      assert.equal((await call('/payslips',{token})).status,200);
      assert.equal((await call('/payruns',{token})).status,403);
      await query("UPDATE users SET must_change_password=FALSE WHERE email='meera.joshi@peoplepay360.example'");
      const hr=await call('/auth/login',{method:'POST',body:{email:'meera.joshi@peoplepay360.example',password:process.env.SEED_PASSWORD||'Password123!'}});
      assert.equal((await call('/payslips',{token:hr.json.accessToken})).status,403);
      const own=await one("SELECT employee_id FROM users WHERE email='meera.joshi@peoplepay360.example'");
      const allocation=await one('SELECT id FROM allocations WHERE employee_id=$1 LIMIT 1',[own.employee_id]);
      assert.equal((await call(`/time-off/allocations/${allocation.id}/approve`,{method:'POST',token:hr.json.accessToken,body:{}})).status,403);
    });
    await t.test('showcase mode closes mutations and shared-account password changes',async()=>{
      const session=await call('/auth/login',{method:'POST',body:{email:'rohan.mehta@peoplepay360.example',password:process.env.SEED_PASSWORD||'Password123!'}});
      const token=session.json.accessToken;
      process.env.DEMO_READ_ONLY='true';
      try {
        assert.equal((await call('/auth/me',{token})).json.data.permissions.attendance.write,'none');
        assert.equal((await call('/attendance/check-in',{method:'POST',token,body:{}})).status,403);
        assert.equal((await call('/auth/change-password',{method:'POST',token,body:{currentPassword:'anything',newPassword:'AnythingElse123!'}})).status,403);
      } finally {process.env.DEMO_READ_ONLY='false';}
    });
    await t.test('SQL leave balance checks prevent overspending and revoking consumed grants',async()=>{
      const grant=await one("SELECT a.* FROM allocations a JOIN time_off_requests r ON r.employee_id=a.employee_id AND r.type_id=a.type_id AND r.state='approved' WHERE a.state='approved' LIMIT 1");
      await assert.rejects(query('DELETE FROM allocations WHERE id=$1',[grant.id]));
      await assert.rejects(query(`INSERT INTO time_off_requests(employee_id,type_id,date_from,date_to,duration,state)
        VALUES ($1,$2,$3,$3,999,'approved')`,[grant.employee_id,grant.type_id,grant.valid_to]));
    });
    await t.test('historical identity remains stable and future contract renewal is allowed',async()=>{
      const {getPayslip}=await import('../src/lib/payroll.js');
      const p=await one("SELECT * FROM payslips WHERE state='paid' ORDER BY period_end DESC LIMIT 1");
      const original=await getPayslip(p.id);
      await query("UPDATE employees SET name='Renamed Profile' WHERE id=$1",[p.employee_id]);
      assert.equal((await getPayslip(p.id)).employee_name,original.employee_name);
      await query('UPDATE employees SET name=$1 WHERE id=$2',[original.employee_name,p.employee_id]);
      await assert.rejects(query("UPDATE payslip_employee_details SET employee_name='Wrong' WHERE payslip_id=$1",[p.id]));
      await query("UPDATE contracts SET end_date='2027-12-31' WHERE id=$1",[p.contract_id]);
    });
    await t.test('half-day attendance and hourly leave affect payroll in roster units',async()=>{
      const {periodStats,contractForPeriod}=await import('../src/lib/payroll.js');
      const e=await one("INSERT INTO employees(name,schedule_id,join_date) VALUES ('Fractional fixture',1,'2025-01-01') RETURNING *");
      await query("INSERT INTO contracts(employee_id,name,start_date,wage,structure_id,schedule_id) VALUES ($1,'Fixture','2025-01-01',100000,1,1)",[e.id]);
      await query("INSERT INTO attendance(employee_id,check_in,check_out,status) VALUES ($1,'2026-09-01T09:00:00+05:30','2026-09-01T14:00:00+05:30','half_day')",[e.id]);
      const type=await one("INSERT INTO time_off_types(name,code,unit,requires_allocation,is_paid) VALUES ('Hourly fixture','HOURLY','hour',FALSE,FALSE) RETURNING id");
      await query("INSERT INTO time_off_requests(employee_id,type_id,date_from,date_to,duration,state) VALUES ($1,$2,'2026-09-01','2026-09-01',4,'approved')",[e.id,type.id]);
      const contract=await contractForPeriod(e.id,'2026-09-01','2026-09-01');
      const stats=await periodStats(e,contract,'2026-09-01','2026-09-01');
      assert.equal(stats.unpaidLeaveDays,0.5);
      assert.equal(stats.absentDays,0);
      assert.equal(stats.workedDays,0.5);
    });
    await t.test('refresh rotation rejects replay and invalidates the resulting access token',async()=>{
      const fresh=await call('/auth/refresh',{method:'POST',cookie:admin.cookie});
      assert.equal(fresh.status,200);
      assert.equal((await call('/auth/refresh',{method:'POST',cookie:admin.cookie})).status,401);
      assert.equal((await call('/auth/me',{token:fresh.json.accessToken})).status,401);
    });
    await t.test('allocation top-ups attribute consumed leave once, oldest grant first',async()=>{
      const e=await one("INSERT INTO employees(name,join_date,schedule_id) VALUES ('Top-up fixture','2025-01-01',1) RETURNING id");
      const type=await one("SELECT id FROM time_off_types WHERE code='PTO'");
      for(const amount of [10,5]) await query("INSERT INTO allocations(employee_id,type_id,amount,state,valid_from,valid_to) VALUES ($1,$2,$3,'approved','2026-01-01','2026-12-31')",[e.id,type.id,amount]);
      await query("INSERT INTO time_off_requests(employee_id,type_id,date_from,date_to,duration,state) VALUES ($1,$2,'2026-09-01','2026-09-04',4,'approved')",[e.id,type.id]);
      // Refresh replay above intentionally revoked admin, so use another fresh session.
      const session=await call('/auth/login',{method:'POST',body:{email:'admin@peoplepay360.example',password:'AuditNewPassword123!'}});
      const result=await call(`/time-off/allocations?employee_id=${e.id}`,{token:session.json.accessToken});
      assert.equal(result.status,200);
      assert.equal(result.json.data.reduce((sum,a)=>sum+a.taken,0),4);
      assert.equal(result.json.data.reduce((sum,a)=>sum+a.remaining,0),11);
    });
    await t.test('public demo login is opt-in and only opens the two designated read-only identities',async()=>{
      assert.deepEqual((await call('/auth/demo')).json.data.profiles,[]);
      assert.equal((await call('/auth/demo',{method:'POST',body:{profile:'admin'}})).status,404);
      process.env.DEMO_READ_ONLY='true';
      process.env.DEMO_LOGIN_ENABLED='true';
      const {ensureDemoAccounts}=await import('../src/lib/demo.js');
      try {
        await ensureDemoAccounts();
        await ensureDemoAccounts();
        assert.equal((await call('/auth/demo')).json.data.profiles.length,2);
        const owner=await one("SELECT * FROM users WHERE email='admin@peoplepay360.example'");
        assert.equal(owner.is_demo,false);
        assert.equal((await call('/auth/demo',{method:'POST',body:{profile:'owner',email:owner.email}})).status,400);
        for (const profile of ['admin','employee']) {
          const demo=await call('/auth/demo',{method:'POST',body:{profile}});
          assert.equal(demo.status,200);
          assert.equal(demo.json.user.role,profile);
          assert.equal(demo.json.user.must_change_password,false);
          assert.equal(demo.json.user.is_demo,true);
          assert.equal(demo.json.user.password_hash,undefined);
          assert.notEqual(demo.json.user.id,owner.id);
          const token=demo.json.accessToken;
          for(const endpoint of ['/auth/me','/me']) {
            const permissions=(await call(endpoint,{token})).json.data.permissions;
            assert.ok(Object.values(permissions).every(p=>p.write==='none' && p.delete==='none'));
          }
          const employees=(await call('/employees',{token})).json.data;
          assert.equal(profile==='employee'?employees.length:employees.length>20,profile==='employee'?1:true);
          const payslips=await call('/payslips',{token});
          assert.equal(payslips.status,200);
          assert.ok(payslips.json.data.length>0);
          if(profile==='employee') {
            assert.ok(payslips.json.data.every(p=>p.employee_id===demo.json.user.employee_id));
            assert.equal((await call('/users',{token})).status,403);
            assert.equal((await call('/dashboard',{token})).status,403);
          } else assert.equal((await call('/dashboard',{token})).status,200);
          for(const [path,method,body] of [
            ['/employees','POST',{name:'Demo mutation'}],['/users','POST',{}],
            ['/auth/change-password','POST',{currentPassword:'x',newPassword:'AnotherPassword360!'}],
            ['/users/'+owner.id,'PATCH',{is_active:false}],['/payruns/1/send','POST',{}],
          ]) assert.equal((await call(path,{token,method,body})).status,403);
          process.env.DEMO_READ_ONLY='false';
          assert.equal((await call('/employees',{token,method:'POST',body:{name:'Still blocked'}})).status,403);
          process.env.DEMO_READ_ONLY='true';
          const refreshed=await call('/auth/refresh',{method:'POST',cookie:demo.cookie});
          assert.equal(refreshed.status,200);
          assert.equal((await call('/auth/logout',{method:'POST',cookie:refreshed.cookie})).status,204);
          assert.equal((await call('/auth/me',{token:refreshed.json.accessToken})).status,401);
        }
        const ownerLogin=await call('/auth/login',{method:'POST',body:{email:owner.email,password:'AuditNewPassword123!'}});
        assert.equal(ownerLogin.status,200);
        assert.equal((await call('/auth/me',{token:ownerLogin.json.accessToken})).json.data.permissions.users.write,'all');
        await query("UPDATE users SET is_active=FALSE WHERE email='demo.admin@peoplepay360.example'");
        assert.equal((await call('/auth/demo',{method:'POST',body:{profile:'admin'}})).status,503);
        assert.equal((await call('/auth/demo')).json.data.profiles.length,1);
      } finally {
        process.env.DEMO_LOGIN_ENABLED='false';
        process.env.DEMO_READ_ONLY='false';
      }
    });
  } finally {
    if(server) await new Promise(resolve=>server.close(resolve));
    await db.close();
  }
});
