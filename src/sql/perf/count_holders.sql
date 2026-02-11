\echo '--- count holders (UNION ALL + DISTINCT)'

\timing on

-- warm cache
SELECT count(*) FROM results WHERE func='transfer' AND chain='signet';

\echo 'PLAN'
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(DISTINCT holder) AS holders
FROM (
  SELECT ok->>'src' AS holder
  FROM results WHERE func='transfer' AND chain='signet'
  UNION ALL
  SELECT ok->>'dst' AS holder
  FROM results WHERE func='transfer' AND chain='signet'
) t;

\echo 'RESULT'
SELECT count(DISTINCT holder) AS holders
FROM (
  SELECT ok->>'src' AS holder
  FROM results WHERE func='transfer' AND chain='signet'
  UNION ALL
  SELECT ok->>'dst' AS holder
  FROM results WHERE func='transfer' AND chain='signet'
) t;

