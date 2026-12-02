ALTER TABLE personal_gifts
  ADD COLUMN free_granted_at timestamptz,
  ADD COLUMN access_revoked_at timestamptz,
  DROP CONSTRAINT personal_gift_paid_lifetime,
  DROP CONSTRAINT personal_gift_paid_publication,
  ADD CHECK ((publication_status='PUBLISHED')=(published_at IS NOT NULL));
ALTER TABLE personal_gift_publications
  ADD COLUMN link_version integer NOT NULL DEFAULT 0,
  DROP CONSTRAINT personal_gift_publications_kind_check,
  ADD CHECK (kind IN ('PAID','FREE','TEST'));
CREATE UNIQUE INDEX personal_gift_one_handoff ON personal_gift_publications(gift_id) WHERE kind <> 'TEST';

-- Recover the order recorded by the old revocation operation.
UPDATE personal_gifts g SET payment_status='PAID',active_paid_order_id=o.id,
  access_revoked_at=coalesce(o.revoked_at,g.updated_at)
FROM payment_orders o WHERE g.payment_status='REVOKED' AND o.personal_gift_reference=g.id
  AND o.status='REVOKED' AND o.provider_confirmed_at IS NOT NULL;
UPDATE payment_orders SET status=CASE WHEN EXISTS (SELECT 1 FROM payment_refunds r
  WHERE r.order_id=payment_orders.id AND r.status='SUCCEEDED') THEN 'PARTIALLY_REFUNDED' ELSE 'PAID' END
WHERE personal_gift_reference IS NOT NULL AND status='REVOKED' AND provider_confirmed_at IS NOT NULL;
