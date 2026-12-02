CREATE TABLE personal_gift_control_checkouts (
  gift_id uuid PRIMARY KEY REFERENCES personal_gifts(id) ON DELETE CASCADE,
  buyer_email text NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE payment_orders ADD COLUMN is_control_purchase boolean NOT NULL DEFAULT false;
CREATE TABLE personal_gift_email_suppressions (
  address_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE personal_gift_email_deliveries ADD COLUMN rights_version text;
CREATE TABLE personal_gift_review_permissions (
  gift_id uuid REFERENCES personal_gifts(id) ON DELETE CASCADE,
  admin_email text REFERENCES gift_content_reviewers(admin_email) ON DELETE CASCADE,
  case_reference text NOT NULL CHECK (length(trim(case_reference)) > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (gift_id, admin_email)
);
DROP TRIGGER personal_gift_facts_trigger ON personal_gifts;
CREATE TRIGGER personal_gift_facts_trigger AFTER INSERT OR UPDATE OF draft, photo_id, paid_at, published_at, is_test ON personal_gifts
  FOR EACH ROW WHEN (NEW.is_test OR current_setting('slovesto.fixture_analytics',true)='on'
    OR current_setting('slovesto.consented_gift_event',true)='on')
  EXECUTE FUNCTION capture_personal_gift_facts();
