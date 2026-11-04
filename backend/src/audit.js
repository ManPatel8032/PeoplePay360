import {query,one,pool} from './db.js';

// Read-only; runs before migration, so an older database can be inspected safely.
const checks={
  duplicate_user_emails:`SELECT lower(trim(email)) AS email,count(*)::int AS count FROM users GROUP BY 1 HAVING count(*)>1`,
  duplicate_employee_emails:`SELECT lower(trim(work_email)) AS email,count(*)::int AS count FROM employees WHERE work_email IS NOT NULL GROUP BY 1 HAVING count(*)>1`,
  duplicate_user_links:`SELECT employee_id,count(*)::int AS count FROM users WHERE employee_id IS NOT NULL GROUP BY 1 HAVING count(*)>1`,
  contract_overlaps:`SELECT a.id AS first_id,b.id AS second_id FROM contracts a JOIN contracts b ON a.employee_id=b.employee_id AND a.id<b.id
    WHERE a.state IN ('running','expired') AND b.state IN ('running','expired') AND a.start_date<=COALESCE(b.end_date,'infinity') AND b.start_date<=COALESCE(a.end_date,'infinity')`,
  duplicate_attendance:`SELECT employee_id,(check_in AT TIME ZONE 'Asia/Kolkata')::date AS day,count(*)::int AS count FROM attendance GROUP BY 1,2 HAVING count(*)>1`,
  multiple_open_shifts:`SELECT employee_id,count(*)::int AS count FROM attendance WHERE check_out IS NULL GROUP BY 1 HAVING count(*)>1`,
  payslip_overlaps:`SELECT a.id AS first_id,b.id AS second_id FROM payslips a JOIN payslips b ON a.employee_id=b.employee_id AND a.id<b.id
    WHERE a.state<>'cancelled' AND b.state<>'cancelled' AND a.period_start<=b.period_end AND b.period_start<=a.period_end`,
  leave_overlaps:`SELECT a.id AS first_id,b.id AS second_id FROM time_off_requests a JOIN time_off_requests b ON a.employee_id=b.employee_id AND a.id<b.id
    WHERE a.state IN ('draft','to_approve','approved') AND b.state IN ('draft','to_approve','approved') AND a.date_from<=b.date_to AND b.date_from<=a.date_to`,
  invalid_allocations:`SELECT id FROM allocations WHERE amount<=0 OR mod(amount,0.5)<>0 OR valid_to<valid_from`,
  invalid_contracts:`SELECT id FROM contracts WHERE wage<=0 OR end_date<start_date OR (state='running' AND structure_id IS NULL)`,
  invalid_schedule_lines:`SELECT id FROM schedule_lines WHERE end_time::time<=start_time::time OR break_minutes<0
    OR break_minutes>=extract(epoch FROM (end_time::time-start_time::time))/60`,
  contracts_before_join:`SELECT c.id FROM contracts c JOIN employees e ON e.id=c.employee_id WHERE c.start_date<e.join_date`,
  attendance_during_approved_leave:`SELECT a.id AS attendance_id,r.id AS request_id FROM attendance a JOIN time_off_requests r
    ON a.employee_id=r.employee_id AND (a.check_in AT TIME ZONE 'Asia/Kolkata')::date BETWEEN r.date_from AND r.date_to WHERE r.state='approved'`,
};
try {
  const exists=await one("SELECT to_regclass('public.employees') AS name");
  if(!exists.name) {console.log('Database is empty; ready for migrations.');}
  else {
    const findings={};
    for(const [name,sql] of Object.entries(checks)) {
      const rows=await query(sql);findings[name]={count:rows.length,examples:rows.slice(0,10)};
    }
    console.log(JSON.stringify(findings,null,2));
    if(Object.values(findings).some(f=>f.count)) process.exitCode=1;
  }
} catch(err){console.error(err.message);process.exitCode=1;}
finally {await pool.end();}
