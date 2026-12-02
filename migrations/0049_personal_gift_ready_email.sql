ALTER TABLE personal_gift_email_deliveries DROP CONSTRAINT personal_gift_email_deliveries_kind_check;
ALTER TABLE personal_gift_email_deliveries ADD CONSTRAINT personal_gift_email_deliveries_kind_check
  CHECK (kind IN ('paid', 'manage', 'recipient', 'ready'));
