ALTER TABLE personal_gift_facts ADD COLUMN analytics_test_at timestamptz;

UPDATE personal_gift_facts f SET analytics_test_at=g.analytics_test_at
FROM personal_gifts g WHERE g.id=f.gift_id AND g.analytics_test_at IS NOT NULL;

CREATE FUNCTION keep_personal_gift_analytics_test() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE personal_gift_facts SET analytics_test_at=NEW.analytics_test_at
  WHERE gift_id=NEW.id AND analytics_test_at IS NULL;
  RETURN NEW;
END
$$;

-- Runs after personal_gift_facts_trigger when both triggers run on a new gift.
CREATE TRIGGER retain_gift_analytics_test
AFTER INSERT OR UPDATE OF analytics_test_at ON personal_gifts
FOR EACH ROW WHEN (NEW.analytics_test_at IS NOT NULL) EXECUTE FUNCTION keep_personal_gift_analytics_test();
