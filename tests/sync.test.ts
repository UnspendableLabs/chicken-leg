import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer, Stream } from "effect";
import { SqlClient } from "@effect/sql";

import { catchUpPass, type RetryError } from "../src/sync.js";
import { KontorClient } from "../src/http.js";
import { KontorWs } from "../src/ws.js";
import type { Block } from "../src/types.js";

// --- Mock helpers ---

const makeBlock = (height: number, hash?: string, relevant = true): Block =>
  ({ height, hash: hash ?? `hash-${height}`, relevant }) as Block;

const makeTestKontorClient = (opts: {
  tipHeight: number;
  blocks: Block[];
  prevBlock?: Block | null;
}) =>
  Layer.succeed(KontorClient, {
    getLatestBlock: () =>
      Effect.succeed({
        result: makeBlock(opts.tipHeight),
      }),
    getBlock: (params: { height: number }) =>
      Effect.succeed({
        result: makeBlock(params.height),
      }),
    listBlocks: (_params: {
      cursor: number;
      limit: number;
      order: "asc" | "desc";
    }) =>
      Effect.succeed({
        result: {
          results: [
            ...(opts.prevBlock ? [opts.prevBlock] : []),
            ...opts.blocks,
          ],
          pagination: { has_more: false, total_count: opts.blocks.length },
        },
      }),
    listBlockTransactions: (_params: {
      height: number;
      cursor: number | undefined;
      limit: number;
    }) =>
      Effect.succeed({
        result: {
          results: [],
          pagination: { has_more: false, total_count: 0 },
        },
      }),
    inspectTransaction: (_params: { txid: string }) =>
      Effect.succeed({ result: [] }),
    getContract: (_contract: `${string}_${number}_${number}`) =>
      Effect.succeed({ result: { wit: "" } }),
  } as any);

const makeTestKontorWs = () =>
  Layer.succeed(KontorWs, {
    events: Stream.empty,
  });

const makeTestSql = (opts: {
  localLatest: { height: bigint; hash: string } | null;
  insertedBlocks: Block[];
}) => {
  const insertedBlocks = opts.insertedBlocks;

  // Track calls for assertions
  const calls: { method: string; args: unknown[] }[] = [];

  // The SqlClient tagged template literal function
  const sqlFn = Object.assign(
    (...args: unknown[]) => {
      const strings = args[0] as TemplateStringsArray;
      const query = strings.join("?");
      calls.push({ method: "query", args });

      if (query.includes("SELECT height, hash FROM blocks")) {
        if (opts.localLatest) {
          return Effect.succeed([opts.localLatest]);
        }
        return Effect.succeed([]);
      }

      return Effect.succeed([]);
    },
    {
      unsafe: (query: string, params?: unknown[]) => {
        calls.push({ method: "unsafe", args: [query, params] });
        return Effect.succeed([]);
      },
      withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => effect,
    },
  );

  return {
    layer: Layer.succeed(SqlClient.SqlClient, sqlFn as any),
    calls,
    insertedBlocks,
  };
};

// --- Tests ---

describe("catchUpPass", () => {
  it.effect("returns WaitError when already caught up", () =>
    Effect.gen(function* () {
      const sql = makeTestSql({
        localLatest: { height: 100n, hash: "hash-100" },
        insertedBlocks: [],
      });

      const testLayer = Layer.mergeAll(
        makeTestKontorClient({ tipHeight: 100, blocks: [] }),
        makeTestKontorWs(),
        sql.layer,
      );

      const exit = yield* catchUpPass({
        chain: "signet",
        batchSize: 10,
        startHeightIfEmpty: 1,
      }).pipe(Effect.provide(testLayer), Effect.exit);

      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const error = exit.cause;
        expect(error._tag).toBe("Fail");
        if (error._tag === "Fail") {
          expect(error.error._tag).toBe("WaitError");
        }
      }
    }),
  );

  it.effect("fetches and inserts blocks when behind tip", () =>
    Effect.gen(function* () {
      const blocks = [makeBlock(101), makeBlock(102), makeBlock(103)];
      const sql = makeTestSql({
        localLatest: { height: 100n, hash: "hash-100" },
        insertedBlocks: [],
      });

      const testLayer = Layer.mergeAll(
        makeTestKontorClient({
          tipHeight: 103,
          blocks,
          prevBlock: makeBlock(100, "hash-100"),
        }),
        makeTestKontorWs(),
        sql.layer,
      );

      const result = yield* catchUpPass({
        chain: "signet",
        batchSize: 1000,
        startHeightIfEmpty: 1,
      }).pipe(Effect.provide(testLayer));

      // Should return false (not still behind) since we fetched up to tip
      expect(result).toBe(false);

      // Should have called unsafe INSERT for blocks
      const insertCalls = sql.calls.filter(
        (c) =>
          c.method === "unsafe" &&
          typeof c.args[0] === "string" &&
          (c.args[0] as string).includes("INSERT INTO blocks"),
      );
      expect(insertCalls.length).toBeGreaterThan(0);
    }),
  );

  it.effect("detects reorg when hashes don't match", () =>
    Effect.gen(function* () {
      const sql = makeTestSql({
        localLatest: { height: 100n, hash: "hash-100" },
        insertedBlocks: [],
      });

      const testLayer = Layer.mergeAll(
        makeTestKontorClient({
          tipHeight: 105,
          blocks: [makeBlock(101)],
          // prevBlock hash doesn't match local
          prevBlock: makeBlock(100, "different-hash"),
        }),
        makeTestKontorWs(),
        sql.layer,
      );

      const exit = yield* catchUpPass({
        chain: "signet",
        batchSize: 10,
        startHeightIfEmpty: 1,
      }).pipe(Effect.provide(testLayer), Effect.exit);

      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const error = exit.cause;
        expect(error._tag).toBe("Fail");
        if (error._tag === "Fail") {
          expect(error.error._tag).toBe("RetryError");
          expect((error.error as RetryError).msg).toContain("reorg");
        }
      }
    }),
  );

  it.effect("returns true when still behind tip after batch", () =>
    Effect.gen(function* () {
      const blocks = [makeBlock(101), makeBlock(102)];
      const sql = makeTestSql({
        localLatest: { height: 100n, hash: "hash-100" },
        insertedBlocks: [],
      });

      const testLayer = Layer.mergeAll(
        makeTestKontorClient({
          tipHeight: 200,
          blocks,
          prevBlock: makeBlock(100, "hash-100"),
        }),
        makeTestKontorWs(),
        sql.layer,
      );

      const result = yield* catchUpPass({
        chain: "signet",
        batchSize: 2,
        startHeightIfEmpty: 1,
      }).pipe(Effect.provide(testLayer));

      // Should return true — still behind tip
      expect(result).toBe(true);
    }),
  );
});
