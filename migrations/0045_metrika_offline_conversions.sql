CREATE TABLE metrika_consent_grants (
  id text PRIMARY KEY,
  consent_version text NOT NULL,
  privacy_version text NOT NULL,
  expires_at timestamptz NOT NULL,
  withdrawn_at timestamptz
);
CREATE INDEX metrika_consent_expiry_idx ON metrika_consent_grants (expires_at);

CREATE TABLE metrika_organizer_visits (
  id text PRIMARY KEY,
  consent_id text NOT NULL REFERENCES metrika_consent_grants (id) ON DELETE CASCADE,
  counter_id text NOT NULL,
  started_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  is_direct boolean NOT NULL,
  yclid text,
  client_id text
);
CREATE INDEX metrika_visits_consent_idx ON metrika_organizer_visits (consent_id);
CREATE INDEX metrika_visits_expiry_idx ON metrika_organizer_visits (expires_at);

-- A card can commit before the browser's first-party capture request completes.
ALTER TABLE cards ADD COLUMN metrika_visit_key text;
CREATE INDEX cards_metrika_visit_idx ON cards (metrika_visit_key) WHERE metrika_visit_key IS NOT NULL;

ALTER TABLE outbox_events
  ADD COLUMN occurred_at timestamptz,
  ADD COLUMN delivery_status text CHECK (delivery_status IN
    ('pending', 'sending', 'submitted', 'error', 'unknown', 'processed', 'unmatchable')),
  ADD COLUMN delivery_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN delivery_next_at timestamptz,
  ADD COLUMN delivery_lease_id uuid,
  ADD COLUMN delivery_lease_until timestamptz,
  ADD COLUMN delivery_attempted_at timestamptz,
  ADD COLUMN delivery_counter_id text,
  ADD COLUMN delivery_upload_id text,
  ADD COLUMN delivery_result jsonb;

CREATE UNIQUE INDEX outbox_metrika_card_goal_idx ON outbox_events (aggregate_id, event_type)
  WHERE aggregate_type = 'card' AND event_type IN
    ('metrika.card_created', 'metrika.card_first_participant', 'metrika.card_activated', 'metrika.card_paid');
CREATE INDEX outbox_metrika_due_idx ON outbox_events (delivery_next_at)
  WHERE delivery_next_at IS NOT NULL AND delivery_status IS NOT NULL;

CREATE FUNCTION enqueue_metrika_card_goal(goal text, card_id uuid, event_at timestamptz, event_payload jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload, occurred_at,
                            delivery_status, delivery_next_at, delivery_result)
  SELECT gen_random_uuid(), goal, 'card', c.id, event_payload, event_at,
         CASE WHEN c.metrika_visit_key IS NULL THEN 'unmatchable' ELSE 'pending' END,
         CASE WHEN c.metrika_visit_key IS NOT NULL THEN clock_timestamp() END,
         CASE WHEN c.metrika_visit_key IS NULL THEN '{"reason":"no_consented_visit"}'::jsonb END
  FROM cards c WHERE c.id = card_id AND c.is_test = false
  ON CONFLICT (aggregate_id, event_type) WHERE aggregate_type = 'card' AND event_type IN
    ('metrika.card_created', 'metrika.card_first_participant', 'metrika.card_activated', 'metrika.card_paid')
  DO NOTHING
$$;

CREATE FUNCTION queue_metrika_card_milestones()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM enqueue_metrika_card_goal('metrika.card_created', NEW.id, NEW.created_at);
  ELSIF OLD.purged_participation_counts IS NOT DISTINCT FROM NEW.purged_participation_counts THEN
    IF OLD.first_external_participant_at IS NULL AND NEW.first_external_participant_at IS NOT NULL THEN
      PERFORM enqueue_metrika_card_goal('metrika.card_first_participant', NEW.id, NEW.first_external_participant_at);
    END IF;
    IF OLD.third_external_participant_at IS NULL AND NEW.third_external_participant_at IS NOT NULL THEN
      PERFORM enqueue_metrika_card_goal('metrika.card_activated', NEW.id, NEW.third_external_participant_at);
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER metrika_card_milestones
AFTER INSERT OR UPDATE OF first_external_participant_at, third_external_participant_at ON cards
FOR EACH ROW WHEN (NEW.is_test = false)
EXECUTE FUNCTION queue_metrika_card_milestones();

CREATE FUNCTION queue_metrika_first_payment()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  confirmed payment_orders%ROWTYPE;
BEGIN
  SELECT o.* INTO confirmed FROM payment_orders o
  JOIN payment_attempts a ON a.id = NEW.attempt_id AND a.order_id = o.id
  WHERE o.id = NEW.order_id AND o.provider = 'robokassa' AND o.confirmed_payment_mode = 'live'
    AND o.provider_confirmed_at IS NOT NULL AND o.paid_at IS NOT NULL AND o.payable_amount > 0
    AND a.provider = 'robokassa' AND a.status = 'SUCCEEDED';
  IF NOT FOUND THEN RETURN NEW; END IF;

  -- Confirmation already holds the card lock. Earlier paid orders remain paid facts after refunds.
  IF NOT EXISTS (
    SELECT 1 FROM payment_orders earlier
    WHERE earlier.card_id = confirmed.card_id AND earlier.id <> confirmed.id AND earlier.provider = 'robokassa'
      AND earlier.confirmed_payment_mode = 'live' AND earlier.provider_confirmed_at IS NOT NULL
      AND earlier.paid_at IS NOT NULL
  ) THEN
    PERFORM enqueue_metrika_card_goal('metrika.card_paid', confirmed.card_id, confirmed.provider_confirmed_at,
      jsonb_build_object('amountKopecks', confirmed.payable_amount, 'currency', confirmed.currency));
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER metrika_first_payment
AFTER INSERT ON payment_events
FOR EACH ROW WHEN (NEW.provider = 'robokassa' AND NEW.event_type = 'payment_succeeded' AND NEW.processed_at IS NOT NULL)
EXECUTE FUNCTION queue_metrika_first_payment();
