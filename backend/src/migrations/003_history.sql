-- Permit ending an old contract after its last paid period to create a renewal.
CREATE OR REPLACE FUNCTION guard_contract_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE paid_through DATE;
BEGIN
  SELECT max(period_end) INTO paid_through FROM payslips WHERE contract_id=OLD.id AND state IN ('validated','paid');
  IF paid_through IS NOT NULL THEN
    IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'end_date'-'state')=(to_jsonb(OLD)-'end_date'-'state')
      AND NEW.state IN ('running','expired') AND (NEW.end_date IS NULL OR NEW.end_date>=paid_through) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'This contract is referenced by finalized payroll; create a renewal for future pay changes' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

-- Historical payslips retain the identity used at computation. This is an
-- intentional transaction snapshot, independent of today's employee profile.
ALTER TABLE employees DROP COLUMN employee_number;
ALTER TABLE employees ADD COLUMN employee_number TEXT GENERATED ALWAYS AS ('EMP-'||lpad(id::text,greatest(4,length(id::text)),'0')) STORED;
CREATE UNIQUE INDEX idx_emp_number ON employees(employee_number);
CREATE TABLE payslip_employee_details (
  payslip_id INTEGER PRIMARY KEY REFERENCES payslips(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  employee_number TEXT NOT NULL,
  department_name TEXT,
  bank_account TEXT,
  work_email TEXT
);
INSERT INTO payslip_employee_details
  SELECT p.id,e.name,e.employee_number,d.name,e.bank_account,e.work_email FROM payslips p
  JOIN employees e ON e.id=p.employee_id LEFT JOIN departments d ON d.id=e.department_id;
CREATE FUNCTION guard_payslip_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' AND EXISTS(SELECT 1 FROM payslips WHERE id=OLD.payslip_id AND state IN ('validated','paid')) THEN
    RAISE EXCEPTION 'Finalized payslip identity cannot be changed' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF EXISTS(SELECT 1 FROM payslips WHERE id=NEW.payslip_id AND state IN ('validated','paid')) THEN
    RAISE EXCEPTION 'Finalized payslip identity cannot be changed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lock_identity BEFORE INSERT OR UPDATE OR DELETE ON payslip_employee_details FOR EACH ROW EXECUTE FUNCTION guard_payslip_identity();

CREATE FUNCTION enforce_payslip_period() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE run payruns;
BEGIN
  SELECT * INTO run FROM payruns WHERE id=NEW.payrun_id FOR UPDATE;
  IF TG_OP='INSERT' AND (run.state NOT IN ('draft','computed') OR NEW.state<>'draft') THEN
    RAISE EXCEPTION 'New payslips require an open payrun and draft state' USING ERRCODE='23514';
  END IF;
  IF NEW.period_start<>run.period_start OR NEW.period_end<>run.period_end THEN
    RAISE EXCEPTION 'Payslip period must match its payrun' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payslip_period BEFORE INSERT OR UPDATE ON payslips FOR EACH ROW EXECUTE FUNCTION enforce_payslip_period();
