// src/sync/kontor-producer.ts
import { Effect, Stream, Ref, Chunk, Schedule, Duration } from "effect";
import { SqlClient } from "@effect/sql";
import type {
  KontorIndexerClient,
  WebSocketTransport,
  HttpTransport,
} from "@kontor/kontor-sdk";
import { signet } from "@kontor/kontor-sdk";

// ---- Your DB row shape (what the producer emits) ----
export interface BlockRow {
  chain: string;
  height: number;
  hash: string;
}

const ns = "kontor-producer";

/**
 * Small helper: log start/end + duration of an effect.
 */
const timed = <A, E, R>(label: string, eff: Effect.Effect<A, E, R>) =>
  Effect.timed(eff).pipe(
    Effect.flatMap(([duration, value]) =>
      Effect.log(
        `[${ns}] ${label} ok in ${Duration.toMillis(duration)}ms`,
      ).pipe(Effect.as(value)),
    ),
    Effect.tapErrorCause((cause) =>
      Effect.logError(`[${ns}] ${label} FAILED: ${cause}`),
    ),
  );

// ---- Pull cursor directly from your blocks table ----
export const localLatestFromDb = (chain: string) =>
  timed(
    `localLatestFromDb(chain=${chain})`,
    Effect.gen(function* () {
      yield* Effect.log(`[${ns}] localLatestFromDb: querying blocks table...`);

      const sql = yield* SqlClient.SqlClient;

      const rows = yield* sql<{ height: bigint; hash: string }>`
        SELECT height, hash
        FROM blocks
        WHERE chain = ${chain}
        ORDER BY height DESC
        LIMIT 1
      `;

      yield* Effect.log(
        `[${ns}] localLatestFromDb: rows=${rows.length}${
          rows.length
            ? ` topHeight=${rows[0]!.height} topHash=${rows[0]!.hash}`
            : ""
        }`,
      );

      if (rows.length === 0) {
        return { height: 283560, hash: "" };
      }
      return { height: Number(rows[0]!.height), hash: rows[0]!.hash };
    }),
  );

// ---- Bridge: watchEvents -> Stream triggers ----
export const kontorWatchEventsTriggerStream = (
  client: KontorIndexerClient<WebSocketTransport, typeof signet>,
) => {
  return Stream.asyncScoped<unknown>((emit) =>
    Effect.sync(() => {
      void Effect.log(`[${ns}] watchEvents: registering...`).pipe(
        // fire-and-forget log
        Effect.runFork,
      );

      const unwatch = client.watchEvents({
        onEvent: (e: unknown) => {
          // NOTE: don't stringify huge events
          void Effect.log(`[${ns}] watchEvents: onEvent`).pipe(Effect.runFork);
          void emit.single({ _tag: "Trigger" as const, at: Date.now() });
        },
        onError: (err: unknown) => {
          void Effect.logError(
            `[${ns}] watchEvents: onError: ${String(err)}`,
          ).pipe(Effect.runFork);
          void emit.single({ _tag: "WsError" as const, err, at: Date.now() });
        },
      });

      void Effect.log(`[${ns}] watchEvents: registered`).pipe(Effect.runFork);

      return Effect.sync(() => {
        void Effect.log(`[${ns}] watchEvents: unwatch called`).pipe(
          Effect.runFork,
        );
        // handle libs that return void vs function
        try {
          // if unwatch is a function, call it; otherwise just ignore
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (unwatch as any)?.();
        } catch (e) {
          void Effect.logError(
            `[${ns}] watchEvents: unwatch threw: ${String(e)}`,
          ).pipe(Effect.runFork);
        }
      });
    }),
  ).pipe(
    Stream.tap((t) =>
      Effect.log(`[${ns}] wsTrigger raw: ${JSON.stringify(t)}`),
    ),
    Stream.debounce(200),
    Stream.tap((t) =>
      Effect.log(`[${ns}] wsTrigger debounced: ${JSON.stringify(t)}`),
    ),
    Stream.retry(Schedule.exponential("250 millis").pipe(Schedule.jittered)),
  );
};

// ---- Authoritative fetchers using your action getBlock(...) ----
const getTipHeight = (
  client: KontorIndexerClient<HttpTransport, typeof signet>,
) =>
  timed(
    `getTipHeight()`,
    Effect.tryPromise({
      try: async () => {
        const b = await client.getLatestBlock();
        const h = Number(b.result?.height);
        return h;
      },
      catch: (e) => e,
    }).pipe(Effect.tap((h) => Effect.log(`[${ns}] getTipHeight: tip=${h}`))),
  );

const getBlockByHeight = (
  client: KontorIndexerClient<HttpTransport, typeof signet>,
  chain: string,
  height: number,
) =>
  timed(
    `getBlockByHeight(height=${height})`,
    Effect.tryPromise({
      try: async () => {
        const b = await client.getBlock({ height });
        const block = b.result!;
        return {
          chain,
          height: Number(block.height),
          hash: String(block.hash),
        } satisfies BlockRow;
      },
      catch: (e) => e,
    }).pipe(
      Effect.tap((b) =>
        Effect.log(
          `[${ns}] getBlockByHeight: got ${b.chain}:${b.height} ${b.hash}`,
        ),
      ),
    ),
  );

// ---- The producer stream (lossless via catch-up) ----
export const kontorBlockProducerStream = (args: {
  chain: string;
  client: KontorIndexerClient<any, typeof signet>; // (still your shape)
  batchSize: number;
}) => {
  const wsTriggers = kontorWatchEventsTriggerStream(
    args.client as KontorIndexerClient<WebSocketTransport, typeof signet>,
  );

  const pollTriggers = Stream.fromSchedule(
    Schedule.spaced(Duration.seconds(5)),
  ).pipe(
    Stream.as({ _tag: "Poll" as const, at: Date.now() }),
    Stream.tap((t) => Effect.log(`[${ns}] pollTrigger: ${JSON.stringify(t)}`)),
  );

  const triggers = Stream.merge(wsTriggers, pollTriggers).pipe(
    Stream.tap((t) =>
      Effect.log(`[${ns}] trigger(merged): ${JSON.stringify(t)}`),
    ),
  );

  return Stream.unwrapScoped(
    Effect.gen(function* () {
      yield* Effect.log(
        `[${ns}] START kontorBlockProducerStream chain=${args.chain} batchSize=${args.batchSize}`,
      );

      const initial = yield* localLatestFromDb(args.chain);
      yield* Effect.log(
        `[${ns}] initial cursor from DB: height=${initial.height} hash=${initial.hash}`,
      );

      const cursorRef = yield* Ref.make(initial);

      const fetchGapOnce = timed(
        `fetchGapOnce(chain=${args.chain})`,
        Effect.gen(function* () {
          yield* Effect.log(`[${ns}] fetchGapOnce: begin`);

          const cursor = yield* Ref.get(cursorRef);
          yield* Effect.log(
            `[${ns}] fetchGapOnce: cursor.height=${cursor.height} cursor.hash=${cursor.hash}`,
          );

          // IMPORTANT: this is the call most likely to hang if your client isn't HTTP-capable
          const tip = yield* getTipHeight(
            args.client as KontorIndexerClient<HttpTransport, typeof signet>,
          );

          yield* Effect.log(`[${ns}] fetchGapOnce: tip=${tip}`);

          if (!Number.isFinite(tip)) {
            yield* Effect.logError(
              `[${ns}] fetchGapOnce: tip is not a finite number (tip=${String(tip)}). ` +
                `This often means the client action failed or returned unexpected shape.`,
            );
            return Chunk.empty<BlockRow>();
          }

          if (tip <= cursor.height) {
            yield* Effect.log(
              `[${ns}] fetchGapOnce: no gap (tip=${tip} <= cursor=${cursor.height})`,
            );
            return Chunk.empty<BlockRow>();
          }

          const from = cursor.height + 1;
          const to = Math.min(tip, cursor.height + args.batchSize);

          yield* Effect.log(
            `[${ns}] fetchGapOnce: gap detected from=${from} to=${to} (tip=${tip})`,
          );

          const blocks: BlockRow[] = [];
          for (let h = from; h <= to; h++) {
            blocks.push(
              yield* getBlockByHeight(
                args.client as KontorIndexerClient<
                  HttpTransport,
                  typeof signet
                >,
                args.chain,
                h,
              ),
            );
          }

          yield* Effect.log(
            `[${ns}] fetchGapOnce: fetched blocks=${blocks.length}`,
          );

          const last = blocks[blocks.length - 1]!;
          yield* Ref.set(cursorRef, { height: last.height, hash: last.hash });

          yield* Effect.log(
            `[${ns}] fetchGapOnce: cursor advanced to height=${last.height} hash=${last.hash}`,
          );

          return Chunk.fromIterable(blocks);
        }),
      );

      return triggers.pipe(
        Stream.tap(() =>
          Effect.log(`[${ns}] trigger received -> running fetchGapOnce`),
        ),
        Stream.mapEffect(() => fetchGapOnce),
        Stream.tap((chunk) =>
          Effect.log(
            `[${ns}] fetchGapOnce returned chunk size=${Chunk.size(chunk)}`,
          ),
        ),
        Stream.mapConcatChunk((c) => c),
        Stream.tap((b) =>
          Effect.log(`[${ns}] EMIT block ${b.chain}:${b.height} ${b.hash}`),
        ),
      );
    }),
  ).pipe(
    Stream.tapErrorCause((cause) =>
      Effect.logError(`[${ns}] STREAM FAILED: ${cause}`),
    ),
    Stream.retry(Schedule.exponential("500 millis").pipe(Schedule.jittered)),
  );
};
