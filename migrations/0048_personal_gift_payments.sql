CREATE SEQUENCE personal_gift_invoice_seq AS integer START WITH 1000000000 MAXVALUE 2147483647;

ALTER TABLE payment_orders
  ALTER COLUMN card_id DROP NOT NULL,
  ADD COLUMN personal_gift_id uuid REFERENCES personal_gifts(id) ON DELETE SET NULL,
  ADD COLUMN personal_gift_reference uuid,
  ADD CONSTRAINT payment_order_target CHECK (
    (card_id IS NOT NULL AND personal_gift_reference IS NULL AND personal_gift_id IS NULL)
    OR (card_id IS NULL AND personal_gift_reference IS NOT NULL
      AND (personal_gift_id IS NULL OR personal_gift_id = personal_gift_reference))
  ),
  ADD CONSTRAINT personal_gift_order_owner UNIQUE (personal_gift_reference, id);

CREATE UNIQUE INDEX personal_gift_one_order
  ON payment_orders(personal_gift_reference)
  WHERE personal_gift_reference IS NOT NULL AND status = 'CREATED';

ALTER TABLE personal_gifts
  ADD COLUMN active_paid_order_id uuid,
  ADD COLUMN published_at timestamptz,
  ADD CONSTRAINT personal_gift_active_order
    FOREIGN KEY (id, active_paid_order_id) REFERENCES payment_orders(personal_gift_reference, id),
  DROP CONSTRAINT personal_gift_paid_publication,
  ADD CONSTRAINT personal_gift_paid_order_required CHECK ((payment_status = 'PAID') = (active_paid_order_id IS NOT NULL)),
  ADD CONSTRAINT personal_gift_paid_publication CHECK (
    (publication_status = 'DRAFT' AND published_at IS NULL)
    OR (publication_status = 'PUBLISHED' AND published_at IS NOT NULL AND payment_status <> 'UNPAID')
  );

CREATE UNIQUE INDEX personal_gift_one_paid_publication
  ON personal_gift_publications(gift_id) WHERE kind = 'PAID';

CREATE TABLE personal_gift_email_deliveries (
  gift_id uuid NOT NULL REFERENCES personal_gifts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('paid', 'manage', 'recipient')),
  last_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  PRIMARY KEY (gift_id, kind)
);
