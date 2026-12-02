ALTER TABLE personal_gifts ADD COLUMN is_test boolean NOT NULL DEFAULT false;
UPDATE personal_gifts g SET is_test=true WHERE EXISTS (
  SELECT 1 FROM payment_orders o WHERE o.personal_gift_reference=g.id AND o.confirmed_payment_mode='test'
) OR EXISTS (SELECT 1 FROM personal_gift_publications p WHERE p.gift_id=g.id AND p.kind='TEST');

CREATE TABLE personal_gift_facts (
  gift_id uuid PRIMARY KEY,
  product_type text NOT NULL,
  created_at timestamptz NOT NULL,
  is_test boolean NOT NULL,
  started_at timestamptz,
  basics_at timestamptz,
  ready_at timestamptz,
  previewed_at timestamptz,
  published_at timestamptz,
  opened_at timestamptz,
  completed_at timestamptz,
  qr_downloaded_at timestamptz,
  shared_at timestamptz,
  current_ready boolean NOT NULL DEFAULT false,
  content jsonb,
  paid_content jsonb,
  attribution jsonb,
  device text
);
CREATE INDEX personal_gift_facts_cohort ON personal_gift_facts(created_at, product_type) WHERE NOT is_test;
CREATE INDEX personal_gift_order_history ON payment_orders(personal_gift_reference, created_at DESC)
  WHERE personal_gift_reference IS NOT NULL;

CREATE TABLE personal_gift_visits (
  visit_key uuid NOT NULL,
  product_type text NOT NULL,
  visited_at timestamptz NOT NULL DEFAULT now(),
  demo_at timestamptz,
  create_at timestamptz,
  attribution jsonb NOT NULL,
  device text NOT NULL,
  PRIMARY KEY (visit_key, product_type)
);
CREATE INDEX personal_gift_visits_period ON personal_gift_visits(visited_at);

CREATE FUNCTION capture_personal_gift_facts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  notes integer := 0;
  main_letter boolean := false;
  name_set boolean;
  sender_set boolean;
  title_set boolean;
  filling boolean;
  shape jsonb;
  moment timestamptz;
BEGIN
  name_set := COALESCE(NEW.draft->>'recipient' ~ '[^[:space:]]', false);
  sender_set := COALESCE(NEW.draft->>'sender' ~ '[^[:space:]]', false);
  title_set := COALESCE(NEW.draft->>'title' ~ '[^[:space:]]', false);
  moment := NEW.updated_at;
  IF NEW.product_type='snow-globe' AND jsonb_typeof(NEW.draft->'notes')='array' THEN
    SELECT count(*) INTO notes FROM jsonb_array_elements(NEW.draft->'notes') AS note WHERE note->>'body' ~ '[^[:space:]]';
    main_letter := COALESCE(NEW.draft->'main'->'enabled'='true'::jsonb AND NEW.draft->'main'->>'body' ~ '[^[:space:]]',false);
    shape := jsonb_build_object('notes',notes,'main',main_letter,'photo',NEW.photo_id IS NOT NULL,'title',title_set,
      'theme',CASE NEW.draft->>'theme' WHEN 'dawn' THEN 'dawn' WHEN 'evening' THEN 'evening' END);
  END IF;
  filling := name_set OR sender_set OR title_set OR main_letter OR notes>0 OR NEW.photo_id IS NOT NULL OR COALESCE(NEW.draft->>'theme'='dawn',false);
  INSERT INTO personal_gift_facts(gift_id,product_type,created_at,is_test,started_at,basics_at,ready_at,published_at,current_ready,content,paid_content,attribution)
  VALUES(NEW.id,NEW.product_type,NEW.created_at,NEW.is_test,CASE WHEN filling THEN moment END,
    CASE WHEN name_set AND sender_set AND title_set THEN moment END,CASE WHEN NEW.readiness='READY' THEN moment END,
    NEW.published_at,NEW.readiness='READY',shape,CASE WHEN NEW.paid_at IS NOT NULL THEN shape END,
    CASE WHEN NEW.attribution->>'consentObserved'='true' THEN NEW.attribution END)
  ON CONFLICT(gift_id) DO UPDATE SET
    is_test=EXCLUDED.is_test,
    started_at=COALESCE(personal_gift_facts.started_at,EXCLUDED.started_at),
    basics_at=COALESCE(personal_gift_facts.basics_at,EXCLUDED.basics_at),
    ready_at=COALESCE(personal_gift_facts.ready_at,EXCLUDED.ready_at),
    published_at=EXCLUDED.published_at,
    current_ready=EXCLUDED.current_ready, content=EXCLUDED.content,
    paid_content=COALESCE(personal_gift_facts.paid_content,EXCLUDED.paid_content);
  RETURN NEW;
END $$;

CREATE TRIGGER personal_gift_facts_trigger
  AFTER INSERT OR UPDATE OF draft, photo_id, paid_at, published_at, is_test ON personal_gifts
  FOR EACH ROW WHEN (NEW.is_test OR current_setting('slovesto.fixture_analytics',true)='on') EXECUTE FUNCTION capture_personal_gift_facts();

UPDATE personal_gifts SET draft=draft WHERE is_test OR current_setting('slovesto.fixture_analytics',true)='on';

ALTER TABLE admin_action_events ADD COLUMN reason text;
