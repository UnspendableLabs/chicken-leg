\echo '--- total balances per holder (PLAN)'
\timing on

-- warm cache
SELECT count(*) FROM results WHERE func='transfer' AND chain='signet';

-- 1) PLAN + timing
EXPLAIN (ANALYZE, BUFFERS)
SELECT
  holder,
  sum(delta) AS balance
FROM (
  SELECT ok->>'dst' AS holder, ((ok->'amt'->>0)::numeric) AS delta
  FROM results
  WHERE func='transfer' AND chain='signet'

  UNION ALL

  SELECT ok->>'src' AS holder, -((ok->'amt'->>0)::numeric)
  FROM results
  WHERE func='transfer' AND chain='signet'
) t
GROUP BY holder
ORDER BY balance DESC
LIMIT 20;

\echo '--- total balances per holder (RESULTS)'

-- 2) ACTUAL RESULTS
SELECT
  holder,
  sum(delta) AS balance
FROM (
  SELECT ok->>'dst' AS holder, ((ok->'amt'->>0)::numeric) AS delta
  FROM results
  WHERE func='transfer' AND chain='signet'

  UNION ALL

  SELECT ok->>'src' AS holder, -((ok->'amt'->>0)::numeric)
  FROM results
  WHERE func='transfer' AND chain='signet'
) t
GROUP BY holder
ORDER BY balance DESC
LIMIT 20;

