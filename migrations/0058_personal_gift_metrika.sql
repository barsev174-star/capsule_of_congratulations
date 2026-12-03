ALTER TABLE personal_gifts ADD COLUMN metrika_visit_key text;
ALTER TABLE outbox_events ADD COLUMN metrika_visit_key text;

CREATE UNIQUE INDEX outbox_metrika_gift_goal_idx ON outbox_events (aggregate_type, aggregate_id, event_type)
  WHERE aggregate_type IN ('personal_gift', 'personal_gift_demo') AND delivery_status IS NOT NULL;
CREATE INDEX outbox_metrika_gift_visit_idx ON outbox_events (metrika_visit_key)
  WHERE metrika_visit_key IS NOT NULL AND delivery_status IN ('pending', 'error');

CREATE FUNCTION metrika_gift_exclusion(gift personal_gifts)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN gift.is_test OR EXISTS (
      SELECT 1 FROM payment_orders o WHERE o.personal_gift_reference=gift.id AND o.confirmed_payment_mode='test'
    ) THEN 'test_gift'
    WHEN EXISTS (
      SELECT 1 FROM payment_orders o WHERE o.personal_gift_reference=gift.id AND o.is_control_purchase
    ) THEN 'control_purchase'
    WHEN gift.free_granted_at IS NOT NULL OR EXISTS (
      SELECT 1 FROM admin_action_events e WHERE e.object_type='personal_gift' AND e.object_id=gift.id::text
        AND e.action='gift.grant' AND e.result='succeeded'
    ) THEN 'free_grant'
  END
$$;

CREATE FUNCTION enqueue_metrika_gift_goal(goal text, kind text, entity uuid, visit text,
  event_at timestamptz, event_payload jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF visit IS NULL OR event_at IS NULL THEN RETURN; END IF;
  IF kind='personal_gift' AND NOT EXISTS (
    SELECT 1 FROM personal_gifts g WHERE g.id=entity AND metrika_gift_exclusion(g) IS NULL
  ) THEN RETURN; END IF;
  INSERT INTO outbox_events(id,event_type,aggregate_type,aggregate_id,payload,occurred_at,
    delivery_status,delivery_next_at,metrika_visit_key)
  VALUES(gen_random_uuid(),'metrika.'||goal,kind,entity,event_payload,event_at,'pending',clock_timestamp(),visit)
  ON CONFLICT (aggregate_type,aggregate_id,event_type)
    WHERE aggregate_type IN ('personal_gift','personal_gift_demo') AND delivery_status IS NOT NULL
  DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  -- Analytics errors must not roll back a gift or its payment. Do not log event payloads.
  RAISE WARNING 'personal gift Metrika enqueue failed (% / %)', goal, SQLSTATE;
END
$$;

CREATE FUNCTION queue_metrika_gift_facts()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  visit text;
BEGIN
  IF NEW.is_test THEN RETURN NEW; END IF;
  SELECT g.metrika_visit_key INTO visit FROM personal_gifts g WHERE g.id=NEW.gift_id;
  IF visit IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    PERFORM enqueue_metrika_gift_goal('gift_created','personal_gift',NEW.gift_id,visit,NEW.created_at);
  END IF;
  IF TG_OP='INSERT' OR OLD.started_at IS NULL THEN
    PERFORM enqueue_metrika_gift_goal('gift_started','personal_gift',NEW.gift_id,visit,NEW.started_at);
  END IF;
  IF TG_OP='INSERT' OR OLD.ready_at IS NULL THEN
    PERFORM enqueue_metrika_gift_goal('gift_ready','personal_gift',NEW.gift_id,visit,NEW.ready_at);
  END IF;
  IF TG_OP='INSERT' OR OLD.previewed_at IS NULL THEN
    PERFORM enqueue_metrika_gift_goal('gift_previewed','personal_gift',NEW.gift_id,visit,NEW.previewed_at);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER metrika_gift_facts
AFTER INSERT OR UPDATE OF started_at,ready_at,previewed_at ON personal_gift_facts
FOR EACH ROW EXECUTE FUNCTION queue_metrika_gift_facts();

CREATE FUNCTION queue_metrika_gift_checkout()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM enqueue_metrika_gift_goal('gift_checkout_started','personal_gift',g.id,g.metrika_visit_key,o.created_at)
  FROM payment_orders o JOIN personal_gifts g ON g.id=o.personal_gift_reference
  WHERE o.id=NEW.order_id AND o.provider='robokassa' AND o.status='CREATED' AND o.payable_amount>0
    AND NOT o.is_control_purchase;
  RETURN NEW;
END
$$;

CREATE TRIGGER metrika_gift_checkout AFTER INSERT ON payment_attempts
FOR EACH ROW WHEN (NEW.provider='robokassa' AND NEW.checkout_mode='live' AND NEW.status='PENDING')
EXECUTE FUNCTION queue_metrika_gift_checkout();

CREATE FUNCTION queue_metrika_gift_paid()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM enqueue_metrika_gift_goal('gift_paid','personal_gift',g.id,g.metrika_visit_key,o.provider_confirmed_at,
    jsonb_build_object('amountKopecks',o.payable_amount,'currency',o.currency))
  FROM payment_orders o JOIN personal_gifts g ON g.id=o.personal_gift_reference
  JOIN payment_attempts a ON a.id=NEW.attempt_id AND a.order_id=o.id
  WHERE o.id=NEW.order_id AND o.provider='robokassa' AND o.status='PAID'
    AND o.paid_at IS NOT NULL AND o.confirmed_payment_mode='live' AND o.payable_amount>0 AND o.currency='RUB'
    AND a.provider='robokassa' AND a.checkout_mode='live' AND a.status='SUCCEEDED' AND NOT o.is_control_purchase;
  RETURN NEW;
END
$$;

CREATE TRIGGER metrika_gift_paid AFTER INSERT ON payment_events
FOR EACH ROW WHEN (NEW.provider='robokassa' AND NEW.event_type='personal_gift_payment_succeeded' AND NEW.processed_at IS NOT NULL)
EXECUTE FUNCTION queue_metrika_gift_paid();
