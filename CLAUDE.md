## Project Context

This project is an Ethereum indexer inspired by [golden-axe](https://github.com/indexsupply/golden-axe), an Ethereum indexer written in Rust by indexsupply.

## Reference Material

Reference implementations and SDKs are available in `.reference/`:

- **`.reference/golden-axe/`** — The Rust Ethereum indexer this project is inspired by. Refer to its architecture and indexing approach when designing equivalent functionality.
- **`.reference/kontor-sdk/`** — The `@kontor/kontor-sdk` package. Use this to understand the Kontor data model, types, and API surface. The `site/` directory contains usage patterns and examples.
- **`.reference/effect/`** — The Effect library source (see Effect Best Practices below).

<!-- effect-solutions:start -->
## Effect Best Practices

**IMPORTANT:** Always consult effect-solutions before writing Effect code.

1. Run `effect-solutions list` to see available guides
2. Run `effect-solutions show <topic>...` for relevant patterns (supports multiple topics)
3. Search `.reference/effect/` for real implementations (run `effect-solutions setup` first)

Topics: quick-start, project-setup, tsconfig, basics, services-and-layers, data-modeling, error-handling, config, testing, cli.

Never guess at Effect patterns - check the guide first.
<!-- effect-solutions:end -->

## Running Bench Experiments

Step-by-step procedure. See also `PERF.md`.

### Pitfalls

- **`DATABASE` not `DATABASE_URL`**: The server reads `DATABASE` env var (just the DB name, e.g. `kontor_indexer_bench`). It is NOT a connection URL.
- **Sync must be disabled**: Set `START_HEIGHT=999999999` so the sync loop idles. Otherwise it fetches real chain data and pollutes the bench DB.
- **Port conflicts**: Default port is 3001. If the dev server is running, use `PORT=3002` (or another free port). Pass the same base URL to `bench.sh`.
- **Schema must be fresh**: `_schema.sql` uses plain `CREATE TABLE` (no `IF NOT EXISTS`). To re-migrate, `dropdb` + `createdb` first.
- **bench.sh default port**: The script defaults to `http://localhost:3000`. Always pass the actual URL as `$1`.

### Commands

```bash
# 1. Fresh DB (drop if exists, create, migrate, seed)
dropdb --if-exists kontor_indexer_bench
createdb kontor_indexer_bench
psql kontor_indexer_bench -f src/migrations/_schema.sql
psql kontor_indexer_bench -v n_txs=100000 -f src/sql/seed.sql

# 2. Start server (run in background)
DATABASE=kontor_indexer_bench CHAIN=signet PORT=3002 START_HEIGHT=999999999 npx tsx src/main.ts

# 3. Run bench (in a separate terminal / after server is listening)
bash src/sql/bench.sh http://localhost:3002

# 4. Check results
ls src/sql/results/
jq '{experiment, row_count, elapsed_ms}' src/sql/results/*.json
```

### Expected results (100k seed, ~50k transfers)

| Experiment | Expected rows |
|---|---|
| balance_all | 20 |
| balance_for_address | 1 |
| count_holders | 1 |
| transfers_for_account | 50 |

If `balance_all` returns < 20 rows or `transfers_for_account` returns 0, the server is likely hitting the wrong DB (check `DATABASE` env var).

### Verification

Quick sanity check that the API sees seeded data:

```bash
curl -s -X POST http://localhost:3002/query \
  -H "Content-Type: application/json" \
  -d '{"signature":"record transfer { src: string, dst: string, amt: decimal }","query":"SELECT count(*) as cnt FROM transfer"}' \
  | jq '.rows'
# Should show cnt ~= 50030 (for 100k seed)
```
