\set ON_ERROR_STOP on
\timing on
\pset pager off

-- Required: -v addr=...
\if :{?addr}
\else
  \echo 'ERROR: missing psql var addr. Example: -v addr=deadbeef...'
  \quit 1
\endif

-- Optional: -v limit=...
\if :{?limit}
\else
  \set limit 50
\endif

\echo '--- transfers_for_address addr=' :addr ' limit=' :limit

-- Warmup: touch the dataset / partitions
SELECT count(*) AS warmup_count
FROM results
WHERE chain='signet' AND func='transfer';

-- ------------------------------------------------------------
-- 1) PERF: Transfers involving address (planner-friendly UNION ALL)
-- ------------------------------------------------------------
\echo '--- PLAN: transfers page'
EXPLAIN (ANALYZE, BUFFERS)
SELECT
  height,
  tx_index,
  txid,
  ok->>'src' AS src,
  ok->>'dst' AS dst,
  (ok->'amt'->>0)::numeric AS amount,
  CASE WHEN ok->>'src' = :'addr' THEN 'out' ELSE 'in' END AS direction
FROM (
  SELECT *
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'src' = :'addr'
  UNION ALL
  SELECT *
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'dst' = :'addr'
) r
ORDER BY height DESC, tx_index DESC
LIMIT :limit;

\echo '--- RESULT: transfers page'
SELECT
  height,
  tx_index,
  txid,
  ok->>'src' AS src,
  ok->>'dst' AS dst,
  (ok->'amt'->>0)::numeric AS amount,
  CASE WHEN ok->>'src' = :'addr' THEN 'out' ELSE 'in' END AS direction
FROM (
  SELECT *
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'src' = :'addr'
  UNION ALL
  SELECT *
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'dst' = :'addr'
) r
ORDER BY height DESC, tx_index DESC
LIMIT :limit;

-- ------------------------------------------------------------
-- 2) PERF: Balance for address
-- balance = sum(incoming) - sum(outgoing)
-- ------------------------------------------------------------
\echo '--- PLAN: balance'
EXPLAIN (ANALYZE, BUFFERS)
SELECT
  :'addr' AS holder,
  coalesce(sum(delta), 0) AS balance
FROM (
  SELECT ((ok->'amt'->>0)::numeric) AS delta
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'dst' = :'addr'

  UNION ALL

  SELECT -((ok->'amt'->>0)::numeric) AS delta
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'src' = :'addr'
) t;

\echo '--- RESULT: balance'
SELECT
  :'addr' AS holder,
  coalesce(sum(delta), 0) AS balance
FROM (
  SELECT ((ok->'amt'->>0)::numeric) AS delta
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'dst' = :'addr'

  UNION ALL

  SELECT -((ok->'amt'->>0)::numeric) AS delta
  FROM results
  WHERE chain='signet' AND func='transfer' AND ok->>'src' = :'addr'
) t;
