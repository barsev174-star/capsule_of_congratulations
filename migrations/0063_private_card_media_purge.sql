CREATE TABLE private_card_media_purge (
  card_id uuid PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
  queued_at timestamptz NOT NULL DEFAULT now()
);
