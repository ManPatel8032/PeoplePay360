-- Lock on employee_id serializes imports, auto-approved requests, approvals,
-- allocation top-ups and revocations, not just a particular API route.
CREATE FUNCTION guard_leave_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocated NUMERIC; taken NUMERIC; available_from DATE; available_to DATE;
BEGIN
  IF TG_OP='UPDATE' AND NEW.employee_id <> OLD.employee_id THEN
    RAISE EXCEPTION 'Reassigning leave records is not supported' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN
    PERFORM id FROM employees WHERE id=OLD.employee_id FOR UPDATE;
  ELSE
    PERFORM id FROM employees WHERE id=NEW.employee_id FOR UPDATE;
  END IF;
  IF TG_TABLE_NAME='allocations' THEN
    IF TG_OP<>'DELETE' AND NEW.state='approved' AND EXISTS(
      SELECT 1 FROM allocations a WHERE a.employee_id=NEW.employee_id AND a.type_id=NEW.type_id
      AND a.state='approved' AND a.id<>NEW.id
      AND daterange(a.valid_from,a.valid_to,'[]') && daterange(NEW.valid_from,NEW.valid_to,'[]')
      AND (a.valid_from<>NEW.valid_from OR a.valid_to IS DISTINCT FROM NEW.valid_to)
    ) THEN RAISE EXCEPTION 'Overlapping allocations must use the same validity window' USING ERRCODE='23514'; END IF;
    IF TG_OP IN ('UPDATE','DELETE') AND OLD.state='approved' THEN
      SELECT COALESCE(sum(amount),0) INTO allocated FROM allocations
        WHERE employee_id=OLD.employee_id AND type_id=OLD.type_id AND state='approved'
        AND valid_from=OLD.valid_from AND valid_to IS NOT DISTINCT FROM OLD.valid_to AND id<>OLD.id;
      IF TG_OP='UPDATE' AND NEW.state='approved' AND NEW.type_id=OLD.type_id
        AND NEW.valid_from=OLD.valid_from AND NEW.valid_to IS NOT DISTINCT FROM OLD.valid_to THEN allocated:=allocated+NEW.amount; END IF;
      SELECT COALESCE(sum(duration),0) INTO taken FROM time_off_requests WHERE employee_id=OLD.employee_id
        AND type_id=OLD.type_id AND state='approved' AND date_from>=OLD.valid_from
        AND (OLD.valid_to IS NULL OR date_to<=OLD.valid_to);
      IF taken>allocated THEN RAISE EXCEPTION 'This allocation funds approved leave and cannot be reduced or removed' USING ERRCODE='23514'; END IF;
    END IF;
  ELSIF TG_OP<>'DELETE' AND NEW.state='approved'
    AND (SELECT requires_allocation FROM time_off_types WHERE id=NEW.type_id) THEN
    SELECT COALESCE(sum(amount),0), min(valid_from), max(valid_to) INTO allocated,available_from,available_to
      FROM allocations WHERE employee_id=NEW.employee_id AND type_id=NEW.type_id AND state='approved'
      AND valid_from<=NEW.date_from AND (valid_to IS NULL OR valid_to>=NEW.date_to);
    SELECT COALESCE(sum(duration),0) INTO taken FROM time_off_requests WHERE employee_id=NEW.employee_id
      AND type_id=NEW.type_id AND state='approved' AND id<>NEW.id AND date_from>=available_from
      AND (available_to IS NULL OR date_to<=available_to);
    IF NEW.duration > allocated-taken THEN
      RAISE EXCEPTION 'Insufficient leave balance for these dates' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER leave_balance BEFORE INSERT OR UPDATE OR DELETE ON time_off_requests FOR EACH ROW EXECUTE FUNCTION guard_leave_balance();
CREATE TRIGGER allocation_balance BEFORE INSERT OR UPDATE OR DELETE ON allocations FOR EACH ROW EXECUTE FUNCTION guard_leave_balance();

CREATE FUNCTION guard_leave_type_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.unit<>OLD.unit OR NEW.is_paid<>OLD.is_paid OR NEW.requires_allocation<>OLD.requires_allocation)
    AND (EXISTS(SELECT 1 FROM time_off_requests WHERE type_id=OLD.id) OR EXISTS(SELECT 1 FROM allocations WHERE type_id=OLD.id)) THEN
    RAISE EXCEPTION 'Create a new leave type to change units or pay policy after use' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER leave_type_history BEFORE UPDATE ON time_off_types FOR EACH ROW EXECUTE FUNCTION guard_leave_type_history();
