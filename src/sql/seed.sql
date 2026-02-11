-- src/sql/seed.sql
--
-- Usage:  psql -v n_txs=100000 -f seed.sql
--   or:   psql -v n_txs=5000000 -f seed.sql
--
-- If n_txs is not supplied, defaults to 100000.
--
\set ON_ERROR_STOP on
\timing on
\pset pager off

-- Default n_txs to 100000 if not provided via -v
SELECT COALESCE(:'n_txs', '100000') AS n_txs \gset

SET search_path TO public;

-- Stash n_txs in a session GUC so DO blocks can read it
SELECT set_config('seed.n_txs', :'n_txs', false);

-- ------------------------------------------------------------
-- Clean slate: drop ALL existing child partitions of results
-- so we start completely fresh every run.
-- ------------------------------------------------------------
DO $$
DECLARE
  child record;
BEGIN
  FOR child IN
    SELECT inhrelid::regclass::text AS tbl
    FROM pg_inherits
    WHERE inhparent = 'results'::regclass
  LOOP
    EXECUTE format('DROP TABLE IF EXISTS %s CASCADE', child.tbl);
    RAISE NOTICE 'Dropped %', child.tbl;
  END LOOP;
END $$;

TRUNCATE TABLE results;

-- ------------------------------------------------------------
-- Partition setup
--
-- results is LIST-partitioned by chain, then RANGE by height.
-- We create the chain partition, then one RANGE sub-partition
-- for every bucket the seeded heights will touch.
--
-- Heights span:  base_height  ..  base_height + ceil(n_txs / 2000)
-- Bucket size N = 100,000  (so label = from_h / 1000)
-- ------------------------------------------------------------
DO $$
DECLARE
  chain       text   := 'signet';
  base_height bigint := 283462;
  n_txs       bigint := current_setting('seed.n_txs')::bigint;
  N           bigint := 100000;          -- partition bucket size
  txs_per_blk bigint := 20;             -- simulated txs per block

  max_height  bigint := base_height + (n_txs / txs_per_blk) + 1;
  from_h      bigint;
  to_h        bigint;
  label       bigint;
  chain_safe  text   := regexp_replace(chain, '[^a-z0-9_]', '', 'gi');
BEGIN
  -- 1) Create chain-level list partition
  EXECUTE format(
    $SQL$
      CREATE TABLE results_%1$s
      PARTITION OF results FOR VALUES IN (%2$L)
      PARTITION BY RANGE (height)
    $SQL$,
    chain_safe, chain
  );

  -- 2) Create every range sub-partition the data will touch
  from_h := (base_height / N) * N;

  WHILE from_h <= max_height LOOP
    to_h  := from_h + N;
    label := from_h / 1000;

    EXECUTE format(
      $SQL$
        CREATE TABLE results_%1$s_b%2$s
        PARTITION OF results_%1$s FOR VALUES FROM (%3$s) TO (%4$s)
      $SQL$,
      chain_safe, label, from_h, to_h
    );

    from_h := to_h;
  END LOOP;

  RAISE NOTICE 'Partitions ready for heights % .. % (% buckets)',
    (base_height / N) * N, from_h, (from_h - (base_height / N) * N) / N;
END $$;

-- ------------------------------------------------------------
-- Seed synthetic transfer results in batches with progress
--
-- signer/src drawn from 1000 accounts; dst drawn from the SAME
-- 1000 accounts (shared pool) so holders ~= 1000.
-- ------------------------------------------------------------
DO $$
DECLARE
  n_txs       bigint := current_setting('seed.n_txs')::bigint;
  base_height bigint := 283462;
  n_accounts  int    := 1000;
  batch_size  bigint := 500000;
  batch_from  bigint := 1;
  batch_to    bigint;
  inserted    bigint := 0;
  salt        bigint := (extract(epoch from clock_timestamp()) * 1000000)::bigint;
  t_start     timestamptz := clock_timestamp();
  t_batch     timestamptz;
BEGIN
  RAISE NOTICE 'Seed salt: %', salt;
  WHILE batch_from <= n_txs LOOP
    t_batch  := clock_timestamp();
    batch_to := LEAST(batch_from + batch_size - 1, n_txs);

    WITH gen AS (
      SELECT
        g.i,
        base_height + (g.i / 20) AS height,
        (g.i % 20)::int AS tx_index,
        (g.i % 3)::int   AS result_index,
        (g.i % n_accounts)::int          AS src_bucket,
        -- hash-based dst: non-uniform distribution (Zipf-like)
        (('x' || left(md5(g.i::text), 8))::bit(32)::int % n_accounts)::int AS dst_bucket,
        18::int AS decimals,
        -- wider amount range: use hash bits for more variation
        ((1::numeric + ('x' || substr(md5(g.i::text), 9, 8))::bit(32)::bigint % 10000000) * 1000000000::numeric) AS amount_n
      FROM generate_series(batch_from, batch_to) AS g(i)
    ),
    accounts AS (
      SELECT
        a.bucket,
        (md5(('addr-'||a.bucket)::text) || md5(('addr2-'||a.bucket)::text)) AS addr_hex
      FROM generate_series(0, n_accounts - 1) AS a(bucket)
    )
    INSERT INTO results (
      chain, height, tx_index, txid, op_index, result_index,
      previous_output, input_index, signer, op_type, gas_limit,
      contract, expr, name, bytes, func, gas_used, value, ok, err,
      sig_hash
    )
    SELECT
      'signet',
      gen.height,
      gen.tx_index,
      (md5(gen.i::text) || md5((gen.i * 7919)::text)),
      0,
      gen.result_index,
      ((md5(gen.i::text) || md5((gen.i * 7919)::text)) || ':0'),
      0,
      src.addr_hex,
      'Call',
      10000,
      'token_0_0',
      format(
        'transfer("%s", {r0: %s, r1: 0, r2: 0, r3: 0, sign: plus})',
        dst.addr_hex, gen.amount_n::text
      ),
      '',
      '',
      'transfer',
      101,
      format(
        'ok({src: "%s", dst: "%s", amt: {r0: %s, r1: 0, r2: 0, r3: 0, sign: plus}})',
        src.addr_hex, dst.addr_hex, gen.amount_n::text
      ),
      jsonb_build_object(
        'amt', jsonb_build_array(gen.amount_n::text, gen.decimals),
        'dst', dst.addr_hex,
        'src', src.addr_hex
      ),
      NULL,
      'c84c4bc446dd577d'
    FROM gen
    JOIN accounts src ON src.bucket = gen.src_bucket
    JOIN accounts dst ON dst.bucket = gen.dst_bucket;

    inserted := inserted + (batch_to - batch_from + 1);
    RAISE NOTICE '[%s] Inserted % / % rows (batch in %s)',
      to_char(clock_timestamp(), 'HH24:MI:SS'),
      inserted,
      n_txs,
      age(clock_timestamp(), t_batch);

    batch_from := batch_to + 1;
  END LOOP;

  RAISE NOTICE 'Seeding complete: % rows in %',
    inserted, age(clock_timestamp(), t_start);
END $$;

-- ------------------------------------------------------------
-- Verify
-- ------------------------------------------------------------
SELECT count(*) AS seeded_transfers
FROM results
WHERE func = 'transfer' AND chain = 'signet';

SELECT
  count(DISTINCT ok->>'src') AS unique_src,
  count(DISTINCT ok->>'dst') AS unique_dst,
  count(DISTINCT holder)     AS unique_either
FROM results r
CROSS JOIN LATERAL (VALUES (r.ok->>'src'), (r.ok->>'dst')) h(holder)
WHERE func = 'transfer' AND chain = 'signet';
