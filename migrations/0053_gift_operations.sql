CREATE TABLE gift_content_reviewers(admin_email text PRIMARY KEY);
CREATE TABLE gift_resource_status(
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), checked_at timestamptz NOT NULL,
  free_kib bigint NOT NULL CHECK(free_kib>=0), used_percent smallint NOT NULL CHECK(used_percent BETWEEN 0 AND 100),
  backup_at timestamptz
);
