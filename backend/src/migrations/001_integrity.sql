-- This migration deliberately fails on conflicting legacy data. It never deletes
-- records or guesses which financial record is correct. Back up before upgrading.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Job titles are reusable across departments. An assignment's department is an
-- independent fact, constrained by this many-to-many relationship (3NF).
CREATE TABLE job_position_departments (
  job_position_id INTEGER NOT NULL REFERENCES job_positions(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  PRIMARY KEY (job_position_id, department_id)
);
INSERT INTO job_position_departments SELECT id, department_id FROM job_positions WHERE department_id IS NOT NULL;
ALTER TABLE job_positions DROP COLUMN department_id;
ALTER TABLE employees ADD CONSTRAINT employee_position_department FOREIGN KEY(job_position_id, department_id)
  REFERENCES job_position_departments(job_position_id, department_id);
ALTER TABLE contracts ADD CONSTRAINT contract_position_department FOREIGN KEY(job_position_id, department_id)
  REFERENCES job_position_departments(job_position_id, department_id);

ALTER TABLE users ADD CONSTRAINT users_one_login_per_employee UNIQUE(employee_id);
CREATE UNIQUE INDEX users_email_ci ON users(lower(btrim(email)));
CREATE UNIQUE INDEX employees_email_ci ON employees(lower(btrim(work_email))) WHERE work_email IS NOT NULL;
CREATE UNIQUE INDEX departments_name_ci ON departments(lower(btrim(name)));
CREATE UNIQUE INDEX positions_name_ci ON job_positions(lower(btrim(name)));
CREATE UNIQUE INDEX structures_code_ci ON salary_structures(upper(btrim(code)));
CREATE UNIQUE INDEX rules_code_ci ON salary_rules(structure_id, upper(btrim(code)));
ALTER TABLE users ADD CONSTRAINT users_auth_valid CHECK (failed_attempts >= 0 AND length(password_hash) = 60);

ALTER TABLE schedule_lines ALTER COLUMN start_time TYPE TIME USING start_time::time;
ALTER TABLE schedule_lines ALTER COLUMN end_time TYPE TIME USING end_time::time;
ALTER TABLE schedule_lines ADD CONSTRAINT schedule_line_duration CHECK (
  end_time > start_time AND break_minutes >= 0 AND break_minutes < EXTRACT(EPOCH FROM (end_time - start_time))/60
);
ALTER TABLE schedule_lines ADD CONSTRAINT schedule_lines_no_overlap EXCLUDE USING gist (
  schedule_id WITH =, day_of_week WITH =,
  numrange(EXTRACT(EPOCH FROM start_time), EXTRACT(EPOCH FROM end_time), '[)') WITH &&
);
ALTER TABLE contracts ADD CONSTRAINT contracts_positive_wage CHECK (wage > 0 AND wage <> 'NaN'::numeric);
ALTER TABLE contracts ADD CONSTRAINT running_contract_structure CHECK (state <> 'running' OR structure_id IS NOT NULL);
ALTER TABLE contracts ADD CONSTRAINT contracts_no_overlap EXCLUDE USING gist (
  employee_id WITH =, daterange(start_date, end_date, '[]') WITH &&
) WHERE (state IN ('running','expired'));
CREATE UNIQUE INDEX attendance_employee_day ON attendance(employee_id, ((check_in AT TIME ZONE 'Asia/Kolkata')::date));
-- Legacy imports may contain multiple open sessions. Preserve each row and close
-- superseded sessions at the next recorded check-in before enforcing uniqueness.
LOCK TABLE attendance IN SHARE ROW EXCLUSIVE MODE;
WITH ordered AS (
  SELECT id, check_out,
    lead(check_in) OVER (PARTITION BY employee_id ORDER BY check_in,id) AS next_check_in,
    count(*) FILTER (WHERE check_out IS NULL) OVER (
      PARTITION BY employee_id ORDER BY check_in,id
      ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING
    ) AS later_open_count
  FROM attendance
)
UPDATE attendance a
SET check_out = o.next_check_in
FROM ordered o
WHERE a.id = o.id AND o.check_out IS NULL AND o.later_open_count > 0;
CREATE UNIQUE INDEX attendance_one_open ON attendance(employee_id) WHERE check_out IS NULL;
ALTER TABLE allocations ADD CONSTRAINT allocation_valid CHECK (
  amount > 0 AND amount <> 'NaN'::numeric AND mod(amount,0.5)=0 AND (valid_to IS NULL OR valid_to >= valid_from)
);
-- Different validity windows would make attribution ambiguous. Top-ups may share
-- the exact window; all other overlapping windows are refused by the trigger below.
ALTER TABLE time_off_requests ADD CONSTRAINT request_duration_valid CHECK (duration > 0 AND duration <> 'NaN'::numeric AND mod(duration,0.5)=0);
ALTER TABLE time_off_requests ADD CONSTRAINT requests_no_overlap EXCLUDE USING gist (
  employee_id WITH =, daterange(date_from, date_to, '[]') WITH &&
) WHERE (state IN ('draft','to_approve','approved'));
ALTER TABLE payslips ADD CONSTRAINT payslips_no_overlap EXCLUDE USING gist (
  employee_id WITH =, daterange(period_start, period_end, '[]') WITH &&
) WHERE (state <> 'cancelled');
ALTER TABLE payslip_lines ADD CONSTRAINT payslip_rule_code_unique UNIQUE(payslip_id, code);
ALTER TABLE payslips ADD CONSTRAINT payslip_totals_valid CHECK (gross >= 0 AND net >= 0 AND gross <> 'NaN'::numeric AND net <> 'NaN'::numeric);
ALTER TABLE salary_rules ADD CONSTRAINT salary_rule_configuration CHECK (
  amount >= 0 AND amount <> 'NaN'::numeric AND sequence >= 0
  AND (compute_type <> 'percent' OR NULLIF(btrim(percent_base),'') IS NOT NULL)
  AND (compute_type <> 'formula' OR NULLIF(btrim(formula),'') IS NOT NULL)
);

-- Normalize the repeating warning collection; API responses still expose an array.
CREATE TABLE payslip_warnings (
  id SERIAL PRIMARY KEY,
  payslip_id INTEGER NOT NULL REFERENCES payslips(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('info','warning','error')),
  message TEXT NOT NULL CHECK (length(btrim(message)) > 0)
);
INSERT INTO payslip_warnings(payslip_id,level,message)
  SELECT p.id, w->>'level', w->>'message' FROM payslips p CROSS JOIN LATERAL jsonb_array_elements(p.warnings) w;
ALTER TABLE payslips DROP COLUMN warnings;
CREATE INDEX idx_warning_slip ON payslip_warnings(payslip_id);
CREATE VIEW payslip_warning_summary AS
  SELECT payslip_id, jsonb_agg(jsonb_build_object('level',level,'message',message) ORDER BY id) AS warnings
  FROM payslip_warnings GROUP BY payslip_id;

-- Uniform text at the storage boundary also covers SQL imports.
CREATE FUNCTION normalize_record_text() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE field TEXT; data JSONB := to_jsonb(NEW);
BEGIN
  FOREACH field IN ARRAY ARRAY['name','phone','bank_account','reason','note','notes'] LOOP
    IF data ? field THEN data := jsonb_set(data, ARRAY[field], COALESCE(to_jsonb(NULLIF(btrim(data->>field),'')), 'null'::jsonb)); END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['email','work_email'] LOOP
    IF data ? field THEN data := jsonb_set(data, ARRAY[field], COALESCE(to_jsonb(NULLIF(lower(btrim(data->>field)),'')), 'null'::jsonb)); END IF;
  END LOOP;
  IF data ? 'code' THEN data := jsonb_set(data,'{code}',to_jsonb(upper(btrim(data->>'code')))); END IF;
  IF data ? 'percent_base' AND data->>'percent_base' IS NOT NULL THEN data := jsonb_set(data,'{percent_base}',to_jsonb(upper(btrim(data->>'percent_base')))); END IF;
  NEW := jsonb_populate_record(NEW,data); RETURN NEW;
END $$;
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['departments','job_positions','working_schedules','employees','users','contracts','salary_structures','salary_rules','allocations','time_off_types','time_off_requests','attendance','payruns'] LOOP
    EXECUTE format('CREATE TRIGGER normalize_text BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION normalize_record_text()',t);
  END LOOP;
END $$;

CREATE FUNCTION guard_payroll_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='payruns' THEN
    IF TG_OP='DELETE' AND OLD.state IN ('validated','paid') THEN
      RAISE EXCEPTION 'Finalized payroll history cannot be deleted' USING ERRCODE='23514';
    ELSIF TG_OP='UPDATE' AND OLD.state IN ('validated','paid') THEN
      IF OLD.state='validated' AND NEW.state='paid' AND (to_jsonb(NEW)-'state')=(to_jsonb(OLD)-'state') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Finalized payroll history cannot be modified' USING ERRCODE='23514';
    END IF;
  ELSE
    IF TG_OP='DELETE' AND OLD.state IN ('validated','paid') THEN
      RAISE EXCEPTION 'Finalized payslips cannot be deleted' USING ERRCODE='23514';
    ELSIF TG_OP='UPDATE' AND OLD.state IN ('validated','paid') THEN
      IF (NEW.state=OLD.state OR (OLD.state='validated' AND NEW.state='paid'))
         AND (to_jsonb(NEW)-'state'-'sent_at')=(to_jsonb(OLD)-'state'-'sent_at') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Finalized payslips cannot be modified' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' AND NEW.state <> OLD.state AND NOT (
     (OLD.state='draft' AND NEW.state IN ('computed','cancelled')) OR
     (OLD.state='computed' AND NEW.state IN ('computed','validated','cancelled')) OR
     (OLD.state='validated' AND NEW.state='paid')) THEN
    RAISE EXCEPTION 'Invalid payroll state transition: % to %',OLD.state,NEW.state USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER trg_payruns_immutable ON payruns;
DROP TRIGGER trg_payslips_immutable ON payslips;
CREATE TRIGGER trg_payruns_immutable BEFORE UPDATE OR DELETE ON payruns FOR EACH ROW EXECUTE FUNCTION guard_payroll_history();
CREATE TRIGGER trg_payslips_immutable BEFORE UPDATE OR DELETE ON payslips FOR EACH ROW EXECUTE FUNCTION guard_payroll_history();

CREATE FUNCTION guard_payslip_children() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target INTEGER;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT id INTO target FROM payslips WHERE id=OLD.payslip_id AND state IN ('validated','paid') FOR UPDATE;
    IF FOUND THEN RAISE EXCEPTION 'Finalized payslip details cannot be changed' USING ERRCODE='23514'; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT id INTO target FROM payslips WHERE id=NEW.payslip_id AND state IN ('validated','paid') FOR UPDATE;
    IF FOUND THEN RAISE EXCEPTION 'Finalized payslip details cannot be changed' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER lock_lines BEFORE INSERT OR UPDATE OR DELETE ON payslip_lines FOR EACH ROW EXECUTE FUNCTION guard_payslip_children();
CREATE TRIGGER lock_warnings BEFORE INSERT OR UPDATE OR DELETE ON payslip_warnings FOR EACH ROW EXECUTE FUNCTION guard_payslip_children();

CREATE FUNCTION guard_contract_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM payslips WHERE contract_id=OLD.id AND state IN ('validated','paid')) THEN
    RAISE EXCEPTION 'This contract is referenced by finalized payroll; create a new contract for future changes' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lock_contract_history BEFORE UPDATE OR DELETE ON contracts FOR EACH ROW EXECUTE FUNCTION guard_contract_history();

-- Historical facts must not disappear via employee deletion or SET NULL actions.
ALTER TABLE payslips DROP CONSTRAINT payslips_employee_id_fkey;
ALTER TABLE payslips ADD FOREIGN KEY(employee_id) REFERENCES employees(id) ON DELETE RESTRICT;
ALTER TABLE payslips DROP CONSTRAINT payslips_contract_id_fkey;
ALTER TABLE payslips ADD FOREIGN KEY(contract_id) REFERENCES contracts(id) ON DELETE RESTRICT;
ALTER TABLE payslips DROP CONSTRAINT payslips_structure_id_fkey;
ALTER TABLE payslips ADD FOREIGN KEY(structure_id) REFERENCES salary_structures(id) ON DELETE RESTRICT;
CREATE INDEX idx_position_dept ON job_position_departments(department_id);
CREATE INDEX idx_users_employee ON users(employee_id);
CREATE INDEX idx_contract_structure ON contracts(structure_id);
CREATE INDEX idx_employee_schedule ON employees(schedule_id);
CREATE INDEX idx_refresh_expiry ON refresh_tokens(expires_at);
