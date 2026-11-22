// Use with payment_orders aliased as o. now() is stable within a PostgreSQL transaction.
export const provenLiveRobokassaSql = `(
  (o.confirmed_payment_mode = 'live' AND o.provider = 'robokassa' AND o.provider_confirmed_at <= now())
  OR (o.confirmed_payment_mode IS NULL AND EXISTS (
    SELECT 1 FROM payment_events e
    JOIN payment_attempts a ON a.id = e.attempt_id AND a.order_id = o.id
    WHERE e.order_id = o.id AND e.provider = 'robokassa' AND e.event_type = 'payment_succeeded'
      AND e.processed_at <= now() AND a.provider = 'robokassa' AND a.status = 'SUCCEEDED'
      AND robokassa_legacy_payment_mode(a.confirmation_url, a.provider_payload->'result'->>'IsTest', e.payload->>'IsTest') = 'live'
  ))
)`;
