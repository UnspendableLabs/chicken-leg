import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  HttpMiddleware,
  HttpServer,
} from "@effect/platform";
import { SqlClient } from "@effect/sql";
import { Effect, Layer, Schema } from "effect";
import { NodeHttpServer } from "@effect/platform-node";
import { createServer } from "node:http";
import { expandQuery } from "./query.js";
import { KontorConfig } from "./config.js";

const QueryRequest = Schema.Struct({
  signature: Schema.String,
  query: Schema.String,
  params: Schema.optional(Schema.Array(Schema.Unknown)),
  contract: Schema.optional(Schema.String),
  chain: Schema.optional(Schema.String),
});

const SqlRequest = Schema.Struct({
  query: Schema.String,
  params: Schema.optional(Schema.Array(Schema.Unknown)),
});

const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Indexer Query UI</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; background: #0d1117; color: #c9d1d9; padding: 24px; max-width: 960px; margin: 0 auto; }
  h1 { font-size: 20px; margin-bottom: 16px; color: #e6edf3; }
  label { display: block; font-size: 13px; color: #8b949e; margin-bottom: 4px; margin-top: 12px; }
  input, textarea, select, button { font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace; font-size: 13px; background: #161b22; color: #c9d1d9; border: 1px solid #30363d; border-radius: 6px; padding: 8px 10px; width: 100%; }
  textarea { min-height: 100px; resize: vertical; }
  select { cursor: pointer; }
  button { background: #238636; border-color: #238636; color: #fff; cursor: pointer; width: auto; padding: 8px 20px; margin-top: 12px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; font-weight: 500; }
  button:hover { background: #2ea043; }
  button:disabled { opacity: 0.6; cursor: not-allowed; }
  .meta { margin-top: 16px; font-size: 12px; color: #8b949e; }
  .meta span { margin-right: 16px; }
  .error { margin-top: 16px; padding: 12px; background: #3d1f28; border: 1px solid #f85149; border-radius: 6px; color: #f85149; font-size: 13px; white-space: pre-wrap; }
  .expanded { margin-top: 12px; }
  .expanded summary { font-size: 12px; color: #8b949e; cursor: pointer; }
  .expanded pre { margin-top: 8px; padding: 12px; background: #161b22; border: 1px solid #30363d; border-radius: 6px; font-size: 12px; overflow-x: auto; white-space: pre-wrap; }
  table { margin-top: 16px; width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; padding: 8px 10px; border-bottom: 2px solid #30363d; color: #8b949e; font-weight: 600; position: sticky; top: 0; background: #0d1117; }
  td { padding: 6px 10px; border-bottom: 1px solid #21262d; font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace; max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  tr:hover td { background: #161b22; }
  .table-wrap { max-height: 500px; overflow: auto; border: 1px solid #30363d; border-radius: 6px; margin-top: 16px; }
  .hint { font-size: 11px; color: #484f58; margin-top: 4px; }
</style>
</head>
<body>
<h1>Indexer Query</h1>

<label for="mode">Mode</label>
<select id="mode">
  <option value="sql">Direct SQL (blocks, transactions, results)</option>
  <option value="query">Signature Query (expanded tables)</option>
</select>

<label for="sample">Sample Queries</label>
<select id="sample">
  <option value="">— custom —</option>
  <optgroup label="Direct SQL" data-mode="sql">
    <option value="count_blocks">Count blocks</option>
    <option value="recent_blocks">Recent blocks</option>
    <option value="count_transactions">Count transactions</option>
    <option value="count_results">Count results</option>
    <option value="recent_results">Recent results</option>
    <option value="gas_by_block">Gas used by block</option>
  </optgroup>
  <optgroup label="Signature Query" data-mode="query">
    <option value="balance_all">All balances (top 20)</option>
    <option value="balance_for_address">Balance for address</option>
    <option value="count_holders">Count holders</option>
    <option value="transfers_for_account">Transfers for account</option>
  </optgroup>
</select>

<div id="sig-row">
<label for="sig">Signature</label>
<input id="sig" value="record transfer { src: string, dst: string, amt: decimal }">
</div>

<label for="sql">SQL</label>
<textarea id="sql" placeholder="SELECT ..."></textarea>
<div class="hint">Cmd/Ctrl+Enter to run</div>

<label for="params">Params (JSON array)</label>
<input id="params" value="[]" placeholder='["value1", 50]'>

<button id="run">Run</button>

<div id="result"></div>

<script>
const SAMPLES = {
  count_blocks: {
    mode: "sql",
    sql: "SELECT count(*) AS cnt FROM blocks",
    params: "[]"
  },
  recent_blocks: {
    mode: "sql",
    sql: "SELECT chain, height, hash FROM blocks ORDER BY height DESC LIMIT 20",
    params: "[]"
  },
  count_transactions: {
    mode: "sql",
    sql: "SELECT count(*) AS cnt FROM transactions",
    params: "[]"
  },
  count_results: {
    mode: "sql",
    sql: "SELECT count(*) AS cnt FROM results",
    params: "[]"
  },
  recent_results: {
    mode: "sql",
    sql: "SELECT chain, height, tx_index, txid, op_type, contract, func, sig_hash FROM results ORDER BY height DESC, tx_index DESC LIMIT 20",
    params: "[]"
  },
  gas_by_block: {
    mode: "sql",
    sql: "SELECT height, count(*) AS ops, sum(gas_used) AS total_gas, max(gas_used) AS max_gas, round(avg(gas_used)) AS avg_gas FROM results WHERE gas_used IS NOT NULL GROUP BY height ORDER BY height DESC LIMIT 20",
    params: "[]"
  },
  balance_all: {
    mode: "query",
    sig: "record transfer { src: string, dst: string, amt: decimal }",
    sql: "SELECT holder, sum(delta) AS balance FROM (SELECT dst AS holder, (amt->>0)::numeric AS delta FROM transfer UNION ALL SELECT src, -(amt->>0)::numeric FROM transfer) t GROUP BY holder ORDER BY balance DESC LIMIT 20",
    params: "[]"
  },
  balance_for_address: {
    mode: "query",
    sig: "record transfer { src: string, dst: string, amt: decimal }",
    sql: "SELECT coalesce(sum(delta),0) AS balance FROM (SELECT (amt->>0)::numeric AS delta FROM transfer WHERE dst = \\$1 UNION ALL SELECT -(amt->>0)::numeric FROM transfer WHERE src = \\$1) t",
    params: '["YOUR_ADDRESS_HERE"]'
  },
  count_holders: {
    mode: "query",
    sig: "record transfer { src: string, dst: string, amt: decimal }",
    sql: "SELECT count(DISTINCT holder) AS holders FROM (SELECT src AS holder FROM transfer UNION ALL SELECT dst FROM transfer) t",
    params: "[]"
  },
  transfers_for_account: {
    mode: "query",
    sig: "record transfer { src: string, dst: string, amt: decimal }",
    sql: "SELECT height, tx_index, txid, src, dst, amt, CASE WHEN src = \\$1 THEN 'out' ELSE 'in' END AS direction FROM transfer WHERE src = \\$1 OR dst = \\$1 ORDER BY height DESC, tx_index DESC LIMIT \\$2",
    params: '["YOUR_ADDRESS_HERE", 50]'
  }
};

const $mode = document.getElementById("mode");
const $sample = document.getElementById("sample");
const $sigRow = document.getElementById("sig-row");
const $sig = document.getElementById("sig");
const $sql = document.getElementById("sql");
const $params = document.getElementById("params");
const $run = document.getElementById("run");
const $result = document.getElementById("result");

function updateMode() {
  $sigRow.style.display = $mode.value === "query" ? "" : "none";
}
$mode.addEventListener("change", updateMode);
updateMode();

$sample.addEventListener("change", () => {
  const s = SAMPLES[$sample.value];
  if (!s) return;
  $mode.value = s.mode;
  updateMode();
  if (s.sig) $sig.value = s.sig;
  $sql.value = s.sql;
  $params.value = s.params;
});

async function run() {
  $run.disabled = true;
  $run.textContent = "Running...";
  $result.innerHTML = "";
  const start = performance.now();
  try {
    let params;
    try { params = JSON.parse($params.value || "[]"); } catch { throw new Error("Invalid JSON in params field"); }
    const mode = $mode.value;
    const endpoint = mode === "query" ? "/query" : "/sql";
    const payload = mode === "query"
      ? { signature: $sig.value, query: $sql.value, params }
      : { query: $sql.value, params };
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || data.error || JSON.stringify(data));
    const elapsed = Math.round(performance.now() - start);
    const rows = data.rows || [];
    let html = '<div class="meta"><span>' + rows.length + ' row' + (rows.length !== 1 ? 's' : '') + '</span><span>' + elapsed + ' ms</span></div>';
    if (data.expanded_sql) {
      html += '<details class="expanded"><summary>Expanded SQL</summary><pre>' + esc(data.expanded_sql) + '</pre></details>';
    }
    if (rows.length > 0) {
      const cols = Object.keys(rows[0]);
      html += '<div class="table-wrap"><table><thead><tr>' + cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>';
      for (const row of rows) {
        html += '<tr>' + cols.map(c => '<td title="' + esc(fmt(row[c])) + '">' + esc(fmt(row[c])) + '</td>').join('') + '</tr>';
      }
      html += '</tbody></table></div>';
    }
    $result.innerHTML = html;
  } catch (e) {
    $result.innerHTML = '<div class="error">' + esc(e.message) + '</div>';
  } finally {
    $run.disabled = false;
    $run.textContent = "Run";
  }
}

function fmt(v) { if (v == null) return ''; if (typeof v === 'object') return JSON.stringify(v); return String(v); }
function esc(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }

$run.addEventListener("click", run);
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); run(); }
});
</script>
</body>
</html>`;

const router = HttpRouter.empty.pipe(
  HttpRouter.get(
    "/",
    HttpServerResponse.html(indexHtml),
  ),
  HttpRouter.get(
    "/healthz",
    HttpServerResponse.text("ok").pipe(HttpMiddleware.withLoggerDisabled),
  ),
  HttpRouter.post(
    "/query",
    Effect.gen(function* () {
      const body = yield* HttpServerRequest.schemaBodyJson(QueryRequest);
      const config = yield* KontorConfig;
      const sql = yield* SqlClient.SqlClient;

      const chain = body.chain ?? config.chain;
      const expandedSql = expandQuery({
        signature: body.signature,
        query: body.query,
        chain,
        ...(body.contract != null ? { contract: body.contract } : {}),
      });

      const rows = yield* sql.unsafe(
        expandedSql,
        (body.params as any[]) ?? [],
      );

      return yield* HttpServerResponse.json({
        rows,
        expanded_sql: expandedSql,
      });
    }),
  ),
  HttpRouter.post(
    "/sql",
    Effect.gen(function* () {
      const body = yield* HttpServerRequest.schemaBodyJson(SqlRequest);
      const sql = yield* SqlClient.SqlClient;

      const rows = yield* sql.unsafe(
        body.query,
        (body.params as any[]) ?? [],
      );

      return yield* HttpServerResponse.json({ rows });
    }),
  ),
);

export const ApiLive = (port: number) =>
  router.pipe(
    HttpServer.serve(HttpMiddleware.logger),
    HttpServer.withLogAddress,
    Layer.provide(NodeHttpServer.layer(() => createServer(), { port })),
  );
