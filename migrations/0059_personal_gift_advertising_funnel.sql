ALTER TABLE personal_gifts ADD COLUMN analytics_test_at timestamptz;

ALTER TABLE personal_gift_visits
  ADD COLUMN entry_kind text CHECK (entry_kind IN ('landing','demo','editor')),
  ADD COLUMN browser_family text CHECK (browser_family IN ('yandex','edge','chromium','firefox','safari','other')),
  ADD COLUMN metrika_visit_key text,
  ADD COLUMN is_test boolean NOT NULL DEFAULT false;

CREATE TABLE personal_gift_visit_links (
  visit_key uuid NOT NULL,
  product_type text NOT NULL,
  gift_id uuid NOT NULL REFERENCES personal_gifts(id) ON DELETE CASCADE,
  PRIMARY KEY (visit_key,product_type,gift_id),
  FOREIGN KEY (visit_key,product_type) REFERENCES personal_gift_visits(visit_key,product_type) ON DELETE CASCADE
);
CREATE INDEX personal_gift_visit_links_gift_idx ON personal_gift_visit_links(gift_id);

CREATE TABLE personal_gift_visit_events (
  visit_key uuid NOT NULL,
  product_type text NOT NULL,
  event text NOT NULL CHECK (event IN ('landing','demo_click','demo_start','demo_ready','demo_error','editor_entry','editor_ready','editor_error')),
  detail text NOT NULL DEFAULT '' CHECK (detail IN ('','webgl','resource','timeout','initialization','draft')),
  duration_ms integer CHECK (duration_ms BETWEEN 0 AND 120000),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (visit_key,product_type,event,detail),
  FOREIGN KEY (visit_key,product_type) REFERENCES personal_gift_visits(visit_key,product_type) ON DELETE CASCADE
);
CREATE INDEX personal_gift_visit_events_period_idx ON personal_gift_visit_events(occurred_at);

ALTER TABLE personal_gift_facts
  ADD COLUMN checkout_clicked_at timestamptz,
  ADD COLUMN checkout_error_at timestamptz,
  ADD COLUMN checkout_error_kind text CHECK(checkout_error_kind IN ('validation','provider','internal'));

CREATE OR REPLACE FUNCTION metrika_gift_exclusion(gift personal_gifts)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN gift.is_test OR gift.analytics_test_at IS NOT NULL OR EXISTS (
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

-- Owner confirmed these two specific unpaid drafts as their own checks.
UPDATE personal_gifts g SET analytics_test_at=now()
WHERE g.product_type='snow-globe' AND g.analytics_test_at IS NULL
  AND date_trunc('milliseconds',g.created_at) IN ('2026-12-04T07:38:39.381+00'::timestamptz, '2026-12-04T09:48:02.945+00'::timestamptz)
  AND g.payment_status='UNPAID' AND g.free_granted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM payment_orders o WHERE o.personal_gift_reference=g.id);

CREATE FUNCTION personal_gift_test_visit(v personal_gift_visits)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT v.is_test OR (EXISTS (
    SELECT 1 FROM personal_gift_visit_links l WHERE (l.visit_key,l.product_type)=(v.visit_key,v.product_type)
  ) AND NOT EXISTS (
    SELECT 1 FROM personal_gift_visit_links l JOIN personal_gifts g ON g.id=l.gift_id
    WHERE (l.visit_key,l.product_type)=(v.visit_key,v.product_type) AND NOT g.is_test AND g.analytics_test_at IS NULL
  ))
$$;

CREATE FUNCTION metrika_test_gift_demo(visit text, entity uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(bool_and(personal_gift_test_visit(v)),false)
  FROM personal_gift_visits v
  WHERE v.metrika_visit_key=visit AND md5(visit || ':' || v.product_type)::uuid=entity
$$;
