-- Install the same guard on databases which already ran 0050.
DROP TRIGGER personal_gift_facts_trigger ON personal_gifts;
CREATE TRIGGER personal_gift_facts_trigger
  AFTER INSERT OR UPDATE OF draft, photo_id, paid_at, published_at, is_test ON personal_gifts
  FOR EACH ROW WHEN (NEW.is_test OR current_setting('slovesto.fixture_analytics',true)='on')
  EXECUTE FUNCTION capture_personal_gift_facts();
