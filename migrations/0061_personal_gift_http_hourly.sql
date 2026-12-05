CREATE TABLE personal_gift_http_hourly (
  hour_start timestamptz NOT NULL,
  product_type text NOT NULL,
  page text NOT NULL CHECK (page IN ('landing', 'demo', 'editor')),
  status_class smallint NOT NULL CHECK (status_class BETWEEN 0 AND 5),
  requests bigint NOT NULL CHECK (requests > 0),
  errors bigint NOT NULL CHECK (errors BETWEEN 0 AND requests),
  redirects bigint NOT NULL CHECK (redirects BETWEEN 0 AND requests),
  duration_sum_ms bigint NOT NULL CHECK (duration_sum_ms >= 0),
  duration_max_ms integer NOT NULL CHECK (duration_max_ms >= 0),
  PRIMARY KEY (hour_start, product_type, page, status_class)
);
