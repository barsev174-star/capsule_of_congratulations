ALTER TABLE cards
  ADD COLUMN advertising_attribution jsonb,
  ADD COLUMN advertising_attribution_at timestamptz,
  ADD COLUMN first_invitation_at timestamptz,
  ADD COLUMN first_invitation_method text CHECK (first_invitation_method IN ('copy_link', 'copy_invitation', 'native_share')),
  ADD COLUMN first_external_participant_at timestamptz,
  ADD COLUMN third_external_participant_at timestamptz,
  ADD COLUMN purged_participation_counts jsonb;

ALTER TABLE contributions ADD COLUMN join_origin_verified boolean;

ALTER TABLE payment_attempts
  ADD COLUMN checkout_mode text CHECK (checkout_mode IN ('live', 'test'));

ALTER TABLE payment_orders
  ADD COLUMN confirmed_payment_mode text CHECK (confirmed_payment_mode IN ('live', 'test', 'unknown')),
  ADD COLUMN provider_confirmed_at timestamptz;

-- Use only the saved checkout and processed result, never the merchant's current mode.
CREATE FUNCTION robokassa_legacy_payment_mode(checkout_url text, attempt_flag text, event_flag text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN checkout_url IS NULL OR checkout_url NOT LIKE 'https://auth.robokassa.ru/Merchant/Index.aspx?%' THEN 'unknown'
    WHEN checkout_url ~* '[?&]IsTest=1(&|$)' THEN 'test'
    WHEN checkout_url ~* '[?&]IsTest=' AND checkout_url !~* '[?&]IsTest=0(&|$)' THEN 'unknown'
    WHEN COALESCE(attempt_flag, '0') = '1' OR COALESCE(event_flag, '0') = '1' THEN 'test'
    WHEN COALESCE(attempt_flag, '0') <> '0' OR COALESCE(event_flag, '0') <> '0' THEN 'unknown'
    ELSE 'live'
  END
$$;

WITH confirmation AS (
  SELECT o.id, min(e.processed_at) AS confirmed_at,
         min(robokassa_legacy_payment_mode(a.confirmation_url, a.provider_payload->'result'->>'IsTest', e.payload->>'IsTest')) AS first_mode,
         max(robokassa_legacy_payment_mode(a.confirmation_url, a.provider_payload->'result'->>'IsTest', e.payload->>'IsTest')) AS last_mode
  FROM payment_orders o
  JOIN payment_events e ON e.order_id = o.id AND e.provider = 'robokassa'
    AND e.event_type = 'payment_succeeded' AND e.processed_at <= now()
  JOIN payment_attempts a ON a.id = e.attempt_id AND a.order_id = o.id
    AND a.provider = 'robokassa' AND a.status = 'SUCCEEDED'
  WHERE o.paid_at <= now()
  GROUP BY o.id
)
UPDATE payment_orders o SET
  provider_confirmed_at = c.confirmed_at,
  confirmed_payment_mode = CASE WHEN c.first_mode = c.last_mode THEN c.first_mode ELSE 'unknown' END
FROM confirmation c WHERE c.id = o.id;

UPDATE payment_orders SET confirmed_payment_mode = 'unknown'
WHERE paid_at IS NOT NULL AND confirmed_payment_mode IS NULL;

WITH first_event AS (
  SELECT DISTINCT ON (card_id) card_id, context, created_at
  FROM telemetry_events
  WHERE kind = 'funnel' AND event = 'funnel.card_created' AND created_at <= now()
  ORDER BY card_id, created_at, id
), recovered AS (
  SELECT card_id, created_at, context, jsonb_strip_nulls(jsonb_build_object(
    'landing_type', context->>'landing_type',
    'landing_path', context->>'landing_path',
    'at', CASE WHEN context->>'first_touch_at' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$'
      THEN context->>'first_touch_at' END,
    'utm_source', CASE WHEN context->>'utm_source' ~* '^[a-z0-9][a-z0-9_.-]{0,63}$' AND context->>'utm_source' !~ '\d{7,}'
      THEN context->>'utm_source'
      WHEN context->>'referrer_host' ~* '^(yandex\.ru|ya\.ru|google\.com|google\.ru)$'
      THEN context->>'referrer_host' END,
    'utm_medium', CASE WHEN context->>'utm_medium' ~* '^[a-z0-9][a-z0-9_.-]{0,63}$' AND context->>'utm_medium' !~ '\d{7,}'
      THEN context->>'utm_medium' END,
    'utm_campaign', CASE WHEN context->>'utm_campaign' ~* '^[a-z0-9][a-z0-9_.-]{0,63}$' AND context->>'utm_campaign' !~ '\d{7,}'
      THEN context->>'utm_campaign' END
  )) AS touch
  FROM first_event
  WHERE (context->>'landing_type', context->>'landing_path') IN (
    ('home', '/'), ('teacher', '/gruppovaya-otkrytka/uchitelyu'),
    ('caregiver', '/gruppovaya-otkrytka/vospitatelyu'), ('colleague', '/gruppovaya-otkrytka/kollege'),
    ('birthday', '/gruppovaya-otkrytka/den-rozhdeniya'), ('new-year', '/gruppovaya-otkrytka/novyy-god')
  )
)
UPDATE cards c SET
  advertising_attribution_at = r.created_at,
  advertising_attribution = jsonb_build_object(
    'version', 1, 'model', 'legacy_first_touch', 'quality', 'first_touch_only', 'firstTouch', r.touch
  )
FROM recovered r WHERE c.id::text = r.card_id;

WITH first_seen AS (
  SELECT card_id, min(created_at) AS first_at
  FROM contributions
  WHERE source = 'participant' AND nullif(participant_token_hash, '') IS NOT NULL
  GROUP BY card_id, participant_token_hash
), ranked AS (
  SELECT card_id, first_at, row_number() OVER (PARTITION BY card_id ORDER BY first_at) AS position
  FROM first_seen
), milestones AS (
  SELECT card_id, min(first_at) AS first_at, min(first_at) FILTER (WHERE position = 3) AS third_at
  FROM ranked GROUP BY card_id
)
UPDATE cards c SET first_external_participant_at = m.first_at, third_external_participant_at = m.third_at
FROM milestones m WHERE c.id = m.card_id;
