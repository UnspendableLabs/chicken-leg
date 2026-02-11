# Kontor Indexer

A blockchain indexer for Kontor that syncs contract call results and exposes them via a query API.

## Query API

The indexer runs an HTTP server (default port 3001) with a `POST /query` endpoint. You provide a WIT record signature and a SQL query, and the server expands it into a CTE against the `results` table.

### `POST /query`

**Request body:**

- `signature` (required) — WIT record signature defining the shape of the data
- `query` (required) — SQL query referencing the record name as a table
- `params` (optional) — Bind parameters for `$1`, `$2`, etc.
- `contract` (optional) — Filter by contract name
- `chain` (optional) — Defaults to the configured chain

**Example:**

```bash
curl -s -X POST http://localhost:3001/query \
  -H "Content-Type: application/json" \
  -d '{
    "signature": "record transfer { src: string, dst: string, amt: decimal }",
    "query": "SELECT * FROM transfer LIMIT 5"
  }' | jq .
```

**Response:**

```json
{
  "rows": [
    {
      "src": "b3ecf730274bcf55db37a3c829ef6702f2e7cf05762b47f2f1fb0e12ce704513",
      "dst": "8546953638888b3a0645d49feac7c073c1cfc113c4e5a97bfd9bfefc0383117e",
      "amt": ["5000000000000000000", 18],
      "chain": "signet",
      "height": "283462",
      "tx_index": 30,
      "txid": "72c7e2a37c91af7c4075fa473c6beb968325a1d7821ae72461f9ef5c971036c7",
      "signer": "b3ecf730274bcf55db37a3c829ef6702f2e7cf05762b47f2f1fb0e12ce704513",
      "contract": "token_0_0",
      "func": "transfer",
      "gas_used": 101
    }
  ],
  "expanded_sql": "WITH transfer AS NOT MATERIALIZED (\n  SELECT\n    ok->>'src' AS src,\n    ok->>'dst' AS dst,\n    ok->'amt' AS amt,\n    chain, height, tx_index, txid, signer, contract, func, gas_used\n  FROM results\n  WHERE chain = 'signet' AND sig_hash = 'c84c4bc446dd577d' AND ok IS NOT NULL\n)\nSELECT * FROM transfer LIMIT 5"
}
```

### `GET /healthz`

Returns `ok` — useful for load balancer health checks.

## Configuration

Environment variables:

| Variable | Default | Description |
|---|---|---|
| `DATABASE` | (required) | PostgreSQL database name |
| `CHAIN` | `signet` | Chain identifier |
| `API_BASE_URL` | `https://signet.kontor.network:35001/api` | Kontor API base URL |
| `WS_URL` | `wss://signet.kontor.network:35001/ws` | Kontor WebSocket URL |
| `BATCH_SIZE` | `1000` | Number of blocks to fetch per batch |
| `START_HEIGHT` | `283460` | Block height to start from if DB is empty |
| `POLL_EVERY` | `30 seconds` | Polling interval for new blocks |
| `PORT` | `3001` | HTTP server port |
