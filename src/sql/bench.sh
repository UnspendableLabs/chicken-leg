#!/usr/bin/env bash
#
# bench.sh — run perf experiments via POST /query and write results
#
# Usage:  bash src/sql/bench.sh [base_url]
#   base_url defaults to http://localhost:3000
#
set -euo pipefail

BASE_URL="${1:-http://localhost:3000}"
RESULTS_DIR="$(cd "$(dirname "$0")/results" && pwd)"
SIGNATURE="record transfer { src: string, dst: string, amt: decimal }"

# A known address from the seed data (bucket 0)
_md5() { echo -n "$1" | md5 -q; }
ADDR="$(_md5 'addr-0')$(_md5 'addr2-0')"

# Nanosecond timestamp (macOS-compatible via python3 fallback)
_now_ns() { python3 -c 'import time; print(int(time.time()*1e9))'; }

run_experiment() {
  local name="$1"
  local query="$2"
  local params="${3:-[]}"

  local body
  body=$(jq -n \
    --arg sig "$SIGNATURE" \
    --arg q "$query" \
    --argjson p "$params" \
    '{signature: $sig, query: $q, params: $p}')

  echo "--- $name"

  local start_ns end_ns elapsed_ms
  start_ns=$(_now_ns)

  local response
  response=$(curl -s -X POST "$BASE_URL/query" \
    -H 'Content-Type: application/json' \
    -d "$body")

  end_ns=$(_now_ns)
  elapsed_ms=$(( (end_ns - start_ns) / 1000000 ))

  local row_count
  row_count=$(echo "$response" | jq '.rows | length')
  local expanded_sql
  expanded_sql=$(echo "$response" | jq -r '.expanded_sql')

  local result
  result=$(jq -n \
    --arg name "$name" \
    --arg query "$query" \
    --argjson params "$params" \
    --arg expanded_sql "$expanded_sql" \
    --argjson rows "$(echo "$response" | jq '.rows')" \
    --argjson row_count "$row_count" \
    --argjson elapsed_ms "$elapsed_ms" \
    --arg timestamp "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    '{
      experiment: $name,
      query: $query,
      params: $params,
      expanded_sql: $expanded_sql,
      row_count: $row_count,
      elapsed_ms: $elapsed_ms,
      timestamp: $timestamp,
      rows: $rows
    }')

  local outfile="$RESULTS_DIR/${name}.json"
  echo "$result" > "$outfile"
  echo "  rows: $row_count  time: ${elapsed_ms}ms  -> $outfile"
}

echo "=== bench.sh  base=$BASE_URL  addr=$ADDR"
echo ""

# 1. All balances (top 20)
run_experiment "balance_all" \
  "SELECT holder, sum(delta) AS balance FROM (SELECT dst AS holder, (amt->>0)::numeric AS delta FROM transfer UNION ALL SELECT src, -(amt->>0)::numeric FROM transfer) t GROUP BY holder ORDER BY balance DESC LIMIT 20"

# 2. Balance for address
run_experiment "balance_for_address" \
  "SELECT coalesce(sum(delta),0) AS balance FROM (SELECT (amt->>0)::numeric AS delta FROM transfer WHERE dst = \$1 UNION ALL SELECT -(amt->>0)::numeric FROM transfer WHERE src = \$1) t" \
  "[\"$ADDR\"]"

# 3. Count holders
run_experiment "count_holders" \
  "SELECT count(DISTINCT holder) AS holders FROM (SELECT src AS holder FROM transfer UNION ALL SELECT dst FROM transfer) t"

# 4. Transfers for account
run_experiment "transfers_for_account" \
  "SELECT height, tx_index, txid, src, dst, amt, CASE WHEN src = \$1 THEN 'out' ELSE 'in' END AS direction FROM transfer WHERE src = \$1 OR dst = \$1 ORDER BY height DESC, tx_index DESC LIMIT \$2" \
  "[\"$ADDR\", 50]"

echo ""
echo "=== done.  Results in $RESULTS_DIR/"
