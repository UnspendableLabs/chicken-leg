// src/sync.ts

import { Data } from "effect";
import { Effect, Queue, Stream, Schedule, Duration } from "effect";
import { SqlClient } from "@effect/sql";
import {
  parseWit as parseWit_,
  getWitItem,
  decodeFunctionResult,
} from "@kontor/kontor-sdk";

import { KontorClient } from "./http.js";
import { KontorWs } from "./ws.js";
import type { Block, Transaction, OpWithResult, OpMetadata } from "./types.js";
import { Op, ListBlockTransactionsResponse } from "./types.js";
import { Schema } from "effect";

const ns = "kontor-dl";

type Wake = { _tag: "Wake"; reason: "boot" | "poll" | "ws" };

// Derived type for the Op union
type OpType = Schema.Schema.Type<typeof Op>;

// Tagged errors
export class WaitError extends Data.TaggedError("WaitError")<{}> {}

export class RetryError extends Data.TaggedError("RetryError")<{
  readonly msg: string;
}> {}

export class FatalError extends Data.TaggedError("FatalError")<{
  readonly msg: string;
}> {}

const stringify = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );

export const parseWit = (wit: string) => {
  const lines = wit.split("\n");
  const relevant: string[] = [];
  let inWorld = false;
  let buffer = "";
  let depth = 0;

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.includes("world root {")) {
      inWorld = true;
      depth = 1;
      continue;
    }

    if (
      !inWorld ||
      !trimmed ||
      trimmed.startsWith("import") ||
      trimmed.startsWith("use")
    ) {
      continue;
    }

    // Track brace depth
    for (const ch of trimmed) {
      if (ch === "{") depth++;
      if (ch === "}") depth--;
    }

    // End of world block
    if (depth === 0) break;

    buffer += " " + trimmed;

    if (trimmed.endsWith(";") || trimmed.endsWith("}")) {
      const statement = buffer
        .trim()
        .replace(/\s+/g, " ")
        .replace(/async\s+/g, "")
        .replace(/,\s*}/g, " }"); // clean trailing commas in records
      if (statement && statement !== "}") {
        relevant.push(statement);
      }
      buffer = "";
    }
  }

  return relevant;
};

// --- Helpers to extract fields from the typed Op union ---
const extractSigner = (op: OpType): string | null => {
  const meta = extractMetadata(op);
  if (
    typeof meta.signer === "object" &&
    meta.signer !== null &&
    "XOnlyPubKey" in (meta.signer as any)
  ) {
    return (meta.signer as any).XOnlyPubKey;
  }
  return null;
};

const extractMetadata = (op: OpType): OpMetadata => {
  if ("Publish" in op) return op.Publish.metadata;
  if ("Call" in op) return op.Call.metadata;
  if ("Issuance" in op) return op.Issuance.metadata;
  throw new Error("Unknown op variant");
};

const extractOpType = (op: OpType): string => {
  if ("Publish" in op) return "Publish";
  if ("Call" in op) return "Call";
  if ("Issuance" in op) return "Issuance";
  return "unknown";
};

const extractGasLimit = (op: OpType): number | null => {
  if ("Publish" in op) return op.Publish.gas_limit;
  if ("Call" in op) return op.Call.gas_limit;
  return null;
};

// --- DB helpers ---

const localLatestFromDb = (chain: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ height: bigint; hash: string }>`
      SELECT height, hash FROM blocks
      WHERE chain = ${chain}
      ORDER BY height DESC LIMIT 1
    `;
    if (rows.length === 0) {
      yield* Effect.log(`[${ns}] no blocks found in db`);
      return null;
    }
    yield* Effect.log(`[${ns}] local latest: ${rows[0]!.height}`);
    return { height: Number(rows[0]!.height), hash: rows[0]!.hash };
  });

const insertBlock = (chain: string, b: Block) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO blocks (chain, height, hash)
      VALUES (${chain}, ${b.height}, ${b.hash})
      ON CONFLICT (chain, height) DO NOTHING
    `;
  });

const insertBlocks = (chain: string, blocks: readonly Block[]) =>
  Effect.gen(function* () {
    if (blocks.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    const valuesList = blocks
      .map((_, idx) => `($${idx * 3 + 1}, $${idx * 3 + 2}, $${idx * 3 + 3})`)
      .join(", ");
    const params = blocks.flatMap((b) => [chain, b.height, b.hash]);
    yield* sql.unsafe(
      `INSERT INTO blocks (chain, height, hash) VALUES ${valuesList}
       ON CONFLICT (chain, height) DO NOTHING`,
      params,
    );
  });

const insertTransactions = (chain: string, txs: readonly Transaction[]) =>
  Effect.gen(function* () {
    if (txs.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    const valuesList = txs
      .map(
        (_, idx) =>
          `($${idx * 4 + 1}, $${idx * 4 + 2}, $${idx * 4 + 3}, $${idx * 4 + 4})`,
      )
      .join(", ");
    const params = txs.flatMap((tx) => [
      chain,
      tx.txid,
      tx.height,
      tx.tx_index,
    ]);
    yield* sql.unsafe(
      `INSERT INTO transactions (chain, txid, height, tx_index) VALUES ${valuesList}`,
      params,
    );
  });

/** Flattened row we persist — derived from OpWithResult + Transaction context */
interface ResultInsertRow {
  chain: string;
  height: number;
  tx_index: number;
  txid: string;
  op_index: number;
  result_index: number;
  previous_output: string;
  input_index: number;
  signer: string | null;
  op_type: string;
  gas_limit: number | null;
  contract: string;
  expr: string | null;
  name: string | null;
  bytes: string | null;
  func: string;
  gas_used: number | null;
  value: string | null;
  ok: unknown | null;
  err: string | null;
}

const flattenOpWithResults = (
  chain: string,
  tx: Transaction,
  opsWithResults: readonly OpWithResult[],
) =>
  Effect.gen(function* () {
    const client = yield* KontorClient;
    const rows: ResultInsertRow[] = [];

    for (let opIndex = 0; opIndex < opsWithResults.length; opIndex++) {
      const { op, result } = opsWithResults[opIndex]!;
      if (!result) continue;

      const meta = extractMetadata(op);

      // Fetch the contract to get the function signature
      const contractResponse = yield* client
        .getContract(result.contract as `${string}_${number}_${number}`)
        .pipe(
          Effect.mapError(
            (e) =>
              new RetryError({
                msg: `getContract(${result.contract}) failed: ${e}`,
              }),
          ),
        );

      const wit = parseWit(contractResponse.result.wit);
      const parsedWit = parseWit_(wit);

      const witItem = yield* Effect.try(() =>
        getWitItem({ wit: parsedWit, name: result.func }),
      ).pipe(
        Effect.tapError((e) =>
          Effect.logWarning(
            `[${ns}] getWitItem failed for ${result.contract}/${result.func}: ${e}`,
          ),
        ),
        Effect.orElseSucceed(() => null),
      );

      const decoded: any = yield* Effect.try(() =>
        decodeFunctionResult({
          wit: parsedWit,
          functionName: result.func,
          data: result.value ?? "",
        }),
      ).pipe(
        Effect.tapError((e) =>
          Effect.logWarning(
            `[${ns}] decodeFunctionResult failed for ${result.contract}/${result.func}: ${e}`,
          ),
        ),
        Effect.orElseSucceed(() => null),
      );

      yield* Effect.log(
        `parsed wit for contract ${result.contract}, func ${result.func}: ${witItem}`,
      );

      rows.push({
        chain,
        height: tx.height,
        tx_index: tx.tx_index,
        txid: tx.txid,
        op_index: opIndex,
        result_index: result.result_index,
        previous_output: meta.previous_output,
        input_index: meta.input_index,
        signer: extractSigner(op),
        op_type: extractOpType(op),
        gas_limit: extractGasLimit(op),
        contract: result.contract,
        expr: "Call" in op ? op.Call.expr : null,
        name: "Publish" in op ? op.Publish.name : null,
        bytes: "Publish" in op ? JSON.stringify(op.Publish.bytes) : null,
        func: result.func,
        gas_used: result.gas ?? null,
        value: result.value,
        ok: decoded && decoded[0] === "ok" ? decoded[1] : null,
        err: decoded && decoded[0] === "err" ? decoded[1] : null,
      });
    }

    return rows;
  });

const insertResults = (results: readonly ResultInsertRow[]) =>
  Effect.gen(function* () {
    if (results.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    const cols = 20;
    const valuesList = results
      .map((_, idx) => {
        const base = idx * cols;
        return `(${Array.from({ length: cols }, (_, i) => `$${base + i + 1}`).join(", ")})`;
      })
      .join(", ");
    const params = results.flatMap((r) => [
      r.chain,
      r.height,
      r.tx_index,
      r.txid,
      r.op_index,
      r.result_index,
      r.previous_output,
      r.input_index,
      r.signer,
      r.op_type,
      r.gas_limit,
      r.contract,
      r.expr,
      r.name,
      r.bytes,
      r.func,
      r.gas_used,
      r.value,
      r.ok ? stringify(r.ok) : null,
      r.err ? stringify(r.err) : null,
    ]);
    yield* sql.unsafe(
      `INSERT INTO results (
        chain, height, tx_index, txid, op_index, result_index,
        previous_output, input_index, signer, op_type, gas_limit,
        contract, expr, name, bytes, func, gas_used, value,
        ok, err
      ) VALUES ${valuesList}`,
      params,
    );
  });

const deleteBlocksFrom = (chain: string, fromHeight: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* Effect.log(
      `[${ns}] deleting blocks, txs, results from height ${fromHeight} (reorg)`,
    );
    yield* sql`DELETE FROM results WHERE chain = ${chain} AND height >= ${fromHeight}`;
    yield* sql`DELETE FROM transactions WHERE chain = ${chain} AND height >= ${fromHeight}`;
    yield* sql`DELETE FROM blocks WHERE chain = ${chain} AND height >= ${fromHeight}`;
  });

const setupPartition = (chain: string, height: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const N = 100_000;
    const from = Math.floor(height / N) * N;
    const to = from + N;
    const label = Math.floor(from / 1_000_000);
    const chainSafe = chain.replace(/[^a-z0-9_]/gi, "");
    yield* sql.unsafe(`
      CREATE TABLE IF NOT EXISTS blocks_${chainSafe}
      PARTITION OF blocks FOR VALUES IN ('${chain}') PARTITION BY RANGE (height);
      CREATE TABLE IF NOT EXISTS blocks_${chainSafe}_b${label}
      PARTITION OF blocks_${chainSafe} FOR VALUES FROM (${from}) TO (${to});
      CREATE TABLE IF NOT EXISTS transactions_${chainSafe}
      PARTITION OF transactions FOR VALUES IN ('${chain}') PARTITION BY RANGE (height);
      CREATE TABLE IF NOT EXISTS transactions_${chainSafe}_b${label}
      PARTITION OF transactions_${chainSafe} FOR VALUES FROM (${from}) TO (${to});
      CREATE TABLE IF NOT EXISTS results_${chainSafe}
      PARTITION OF results FOR VALUES IN ('${chain}') PARTITION BY RANGE (height);
      CREATE TABLE IF NOT EXISTS results_${chainSafe}_b${label}
      PARTITION OF results_${chainSafe} FOR VALUES FROM (${from}) TO (${to});
    `);
  });

// --- API calls via KontorClient service ---

const getTipHeight = Effect.gen(function* () {
  const client = yield* KontorClient;
  yield* Effect.log(`[${ns}] fetching tip height...`);
  const { result } = yield* client
    .getLatestBlock()
    .pipe(
      Effect.mapError(
        (e) => new RetryError({ msg: `getTipHeight failed: ${e}` }),
      ),
    );
  yield* Effect.log(`[${ns}] tip height: ${result.height}`);
  return result.height;
});

const getBlockByHeight = (height: number) =>
  Effect.gen(function* () {
    const client = yield* KontorClient;
    const { result } = yield* client
      .getBlock({ height })
      .pipe(
        Effect.mapError(
          (e) => new RetryError({ msg: `getBlock(${height}) failed: ${e}` }),
        ),
      );
    return result;
  });

const listBlocksPaginated = (cursor: number, limit: number) =>
  Effect.gen(function* () {
    const client = yield* KontorClient;
    const fetchFrom = cursor > 0 ? cursor - 1 : cursor;

    yield* Effect.log(
      `[${ns}] fetching blocks from ${fetchFrom} (limit: ${limit})`,
    );

    const { result } = yield* client
      .listBlocks({ cursor: fetchFrom, limit: limit + 1, order: "asc" })
      .pipe(
        Effect.mapError(
          (e) =>
            new RetryError({
              msg: `listBlocks(cursor=${fetchFrom}) failed: ${e}`,
            }),
        ),
      );

    if (!result.results || result.results.length === 0) {
      return {
        blocks: [] as Block[],
        prevBlock: null as Block | null,
        hasMore: false,
      };
    }

    const blocks = [...result.results];
    let prevBlock: Block | null = null;

    if (cursor > 0 && blocks.length > 0 && blocks[0]!.height === cursor - 1) {
      prevBlock = blocks.shift()!;
    }

    return {
      blocks,
      prevBlock,
      hasMore: result.pagination.has_more,
      nextCursor: result.pagination.next_cursor,
    };
  });

const getBlockTransactions = (chain: string, height: number) =>
  Effect.gen(function* () {
    const client = yield* KontorClient;
    yield* Effect.log(`[${ns}] fetching transactions for block ${height}`);

    const allTxs: Transaction[] = [];
    let cursor: number | undefined = undefined;
    let hasMore = true;

    while (hasMore) {
      const r: Schema.Schema.Type<typeof ListBlockTransactionsResponse> =
        yield* client
          .listBlockTransactions({
            height,
            cursor: cursor ?? height,
            limit: 100,
          })
          .pipe(
            Effect.mapError(
              (e) =>
                new RetryError({
                  msg: `getBlockTransactions(${height}) failed: ${e}`,
                }),
            ),
          );

      if (!r.result.results || r.result.results.length === 0) break;

      allTxs.push(...r.result.results);

      hasMore = r.result.pagination.has_more;
      cursor = r.result.pagination.next_cursor
        ? Number(r.result.pagination.next_cursor)
        : undefined;
    }

    yield* Effect.log(
      `[${ns}] fetched ${allTxs.length} transactions for block ${height}`,
    );

    const allResults: ResultInsertRow[] = [];

    for (const tx of allTxs) {
      const { result: opsWithResults } = yield* client
        .inspectTransaction({ txid: tx.txid })
        .pipe(
          Effect.mapError(
            (e) =>
              new RetryError({
                msg: `transactionInspect(${tx.txid}) failed: ${e}`,
              }),
          ),
        );

      if (!opsWithResults || opsWithResults.length === 0) continue;

      const rows = yield* flattenOpWithResults(chain, tx, opsWithResults);
      allResults.push(...rows);
    }

    yield* Effect.log(
      `[${ns}] extracted ${allResults.length} results from ${allTxs.length} transactions`,
    );

    return { transactions: allTxs, results: allResults };
  });

// --- Init & catch-up ---

const initBlocks = (chain: string, startHeight: number) =>
  Effect.gen(function* () {
    const local = yield* localLatestFromDb(chain);
    if (local !== null) {
      yield* Effect.log(`[${ns}] blocks table already initialized`);
      return;
    }
    yield* Effect.log(
      `[${ns}] initializing blocks table at height ${startHeight}`,
    );
    yield* setupPartition(chain, startHeight);
    const block = yield* getBlockByHeight(startHeight);
    yield* insertBlock(chain, block);
    yield* Effect.log(`[${ns}] initialized with block ${startHeight}`);
  });

const catchUpPass = (args: {
  chain: string;
  batchSize: number;
  startHeightIfEmpty: number;
}) =>
  Effect.gen(function* () {
    yield* Effect.log(`[${ns}] catchUpPass starting...`);

    const local = yield* localLatestFromDb(args.chain);
    const cursor = local?.height ?? args.startHeightIfEmpty - 1;
    const tip = yield* getTipHeight;

    if (!Number.isFinite(tip)) {
      return yield* new RetryError({ msg: "tip not finite" });
    }
    if (cursor >= tip) {
      yield* Effect.log(`[${ns}] up-to-date cursor=${cursor} tip=${tip}`);
      return yield* new WaitError();
    }

    const from = cursor + 1;
    const limit = Math.min(args.batchSize, tip - cursor);

    yield* Effect.log(
      `[${ns}] downloading from ${from} (limit: ${limit}, tip=${tip})`,
    );

    const { blocks, prevBlock } = yield* listBlocksPaginated(from, limit);

    if (local && prevBlock && local.hash !== prevBlock.hash) {
      yield* Effect.logWarning(
        `[${ns}] REORG at height ${local.height}: local=${local.hash} remote=${prevBlock.hash}`,
      );
      yield* deleteBlocksFrom(args.chain, local.height);
      return yield* new RetryError({
        msg: "reorg detected, deleted blocks and retrying",
      });
    }

    if (blocks.length === 0) {
      return yield* new WaitError();
    }

    const relevantBlocks = blocks.filter((b) => b.relevant);
    let allTxs: Transaction[] = [];
    let allResults: ResultInsertRow[] = [];

    for (const block of relevantBlocks) {
      const { transactions, results } = yield* getBlockTransactions(
        args.chain,
        block.height,
      );
      allTxs.push(...transactions);
      allResults.push(...results);
    }

    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* setupPartition(
          args.chain,
          Math.max(...blocks.map((b) => b.height)),
        );
        yield* insertBlocks(args.chain, blocks);
        if (allTxs.length > 0) yield* insertTransactions(args.chain, allTxs);
        if (allResults.length > 0) yield* insertResults(allResults);
      }),
    );

    const lastHeight = blocks[blocks.length - 1]?.height ?? 0;
    const stillBehind = lastHeight < tip;

    yield* Effect.log(
      `[${ns}] inserted ${blocks.length} blocks (${blocks[0]?.height}→${lastHeight})` +
        (allTxs.length > 0
          ? ` with ${allTxs.length} txs, ${allResults.length} results`
          : "") +
        (stillBehind ? ` — ${tip - lastHeight} remaining` : " — caught up!"),
    );

    return stillBehind;
  });

// --- Golden loop ---

export const runKontorGoldenLoop = (args: {
  chain: string;
  batchSize: number;
  startHeightIfEmpty: number;
  pollEvery: Duration.DurationInput;
  sleepBetweenBatches?: Duration.DurationInput;
}) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { events } = yield* KontorWs;

      yield* initBlocks(args.chain, args.startHeightIfEmpty);

      const wakeQ = yield* Queue.sliding<Wake>(1);
      yield* Queue.offer(wakeQ, { _tag: "Wake", reason: "boot" });

      // Poll timer
      yield* Stream.fromSchedule(Schedule.spaced(args.pollEvery))
        .pipe(
          Stream.runForEach(() =>
            Queue.offer(wakeQ, { _tag: "Wake", reason: "poll" }),
          ),
        )
        .pipe(Effect.forkScoped);

      // WS events
      yield* events
        .pipe(
          Stream.map((): Wake => ({ _tag: "Wake", reason: "ws" })),
          Stream.runForEach((w) => Queue.offer(wakeQ, w)),
        )
        .pipe(Effect.forkScoped);

      yield* Effect.log(
        `[${ns}] START chain=${args.chain} batch=${args.batchSize}` +
          ` startIfEmpty=${args.startHeightIfEmpty} poll=${String(args.pollEvery)}`,
      );

      yield* Effect.forever(
        Effect.gen(function* () {
          const wake = yield* Queue.take(wakeQ);
          yield* Effect.log(`[${ns}] woke: ${wake.reason}`);

          const shouldContinue = yield* catchUpPass({
            chain: args.chain,
            batchSize: args.batchSize,
            startHeightIfEmpty: args.startHeightIfEmpty,
          }).pipe(
            Effect.catchTags({
              WaitError: () =>
                Effect.gen(function* () {
                  yield* Effect.log(`[${ns}] caught up, waiting for next wake`);
                  return false;
                }),
              RetryError: (e: RetryError) =>
                Effect.gen(function* () {
                  yield* Effect.logError(`[${ns}] retry error: ${e.msg}`);
                  yield* Effect.sleep("5 seconds");
                  return false;
                }),
            }),
          );

          if (shouldContinue) {
            if (args.sleepBetweenBatches) {
              yield* Effect.sleep(args.sleepBetweenBatches);
            }
            yield* Queue.offer(wakeQ, { _tag: "Wake", reason: "boot" });
          }
        }),
      );
    }),
  );
