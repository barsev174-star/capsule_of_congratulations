CREATE TABLE metrika_privacy_daily (
  day date NOT NULL,
  outcome text NOT NULL CHECK (outcome IN (
    'allowed', 'page_context', 'page_fragment', 'page_query',
    'entry_context', 'entry_fragment', 'entry_query', 'referrer'
  )),
  checks bigint NOT NULL CHECK (checks > 0),
  PRIMARY KEY (day, outcome)
);
