# Perf benchmarks

## Setup

Create benchmark DB, migrate, and seed:

```bash
createdb kontor_indexer_bench
psql kontor_indexer_bench -f src/migrations/_schema.sql
psql kontor_indexer_bench -v n_txs=100000 -f src/sql/seed.sql
```

For a larger dataset (5M rows):

```bash
psql kontor_indexer_bench -v n_txs=5000000 -f src/sql/seed.sql
```

## Run benchmarks

Start the server against the bench DB:

```bash
DATABASE=kontor_indexer_bench CHAIN=signet START_HEIGHT=999999999 npx tsx src/main.ts
```

Run the bench script (server must be running):

```bash
bash src/sql/bench.sh
```

Results are written as JSON files to `src/sql/results/`.

## Raw SQL experiments

The original raw SQL experiments are in `src/sql/perf/` and can be run directly against the bench DB:

```bash
psql kontor_indexer_bench -f src/sql/perf/balance_all.sql
```
