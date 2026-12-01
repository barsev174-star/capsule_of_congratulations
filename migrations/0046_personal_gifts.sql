CREATE TABLE personal_gifts (
  id uuid PRIMARY KEY,
  product_type text NOT NULL,
  template_version text NOT NULL,
  schema_version integer NOT NULL DEFAULT 1,
  creator_key_hash text NOT NULL UNIQUE,
  guest_hash text NOT NULL,
  buyer_email text,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  draft jsonb NOT NULL DEFAULT 'null',
  readiness text NOT NULL DEFAULT 'INCOMPLETE' CHECK (readiness IN ('INCOMPLETE', 'READY')),
  payment_status text NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID', 'REFUNDED', 'REVOKED')),
  publication_status text NOT NULL DEFAULT 'DRAFT' CHECK (publication_status IN ('DRAFT', 'PUBLISHED')),
  price_kopecks integer NOT NULL CHECK (price_kopecks > 0),
  attribution jsonb,
  photo_id uuid,
  photo_crop jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days',
  CONSTRAINT personal_gift_paid_lifetime CHECK (
    payment_status <> 'PAID' OR (paid_at IS NOT NULL AND expires_at = paid_at + interval '12 months')
  ),
  CONSTRAINT personal_gift_paid_publication CHECK (publication_status <> 'PUBLISHED' OR payment_status = 'PAID'),
  CONSTRAINT personal_gift_photo_crop_pair CHECK ((photo_id IS NULL) = (photo_crop IS NULL))
);
CREATE INDEX personal_gifts_expiry ON personal_gifts(expires_at);
CREATE INDEX personal_gifts_buyer ON personal_gifts(buyer_email, updated_at DESC) WHERE buyer_email IS NOT NULL;

CREATE TABLE personal_gift_media (
  id uuid PRIMARY KEY,
  gift_id uuid NOT NULL REFERENCES personal_gifts(id) ON DELETE CASCADE,
  role text NOT NULL,
  file_bytes bytea NOT NULL,
  mime_type text NOT NULL,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  consent_version text NOT NULL,
  consent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (gift_id, id)
);
ALTER TABLE personal_gifts ADD FOREIGN KEY (id, photo_id) REFERENCES personal_gift_media(gift_id, id);

CREATE TABLE personal_gift_publications (
  id uuid PRIMARY KEY,
  gift_id uuid NOT NULL REFERENCES personal_gifts(id) ON DELETE CASCADE,
  template_version text NOT NULL,
  schema_version integer NOT NULL,
  revision integer NOT NULL,
  draft jsonb NOT NULL,
  kind text NOT NULL CHECK (kind IN ('TEST', 'PAID')),
  photo_id uuid,
  photo_crop jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (gift_id, photo_id) REFERENCES personal_gift_media(gift_id, id),
  UNIQUE (gift_id, revision, kind)
);

CREATE TABLE personal_gift_tokens (
  token_hash text PRIMARY KEY,
  purpose text NOT NULL CHECK (purpose IN ('edit', 'manage', 'recipient')),
  gift_id uuid NOT NULL REFERENCES personal_gifts(id) ON DELETE CASCADE,
  publication_id uuid REFERENCES personal_gift_publications(id) ON DELETE CASCADE,
  CHECK ((purpose = 'recipient') = (publication_id IS NOT NULL))
);

ALTER TABLE organizer_magic_links ADD COLUMN claim_personal_gift_id uuid REFERENCES personal_gifts(id) ON DELETE CASCADE;
CREATE INDEX organizer_magic_links_personal_gift ON organizer_magic_links(claim_personal_gift_id)
  WHERE claim_personal_gift_id IS NOT NULL;
