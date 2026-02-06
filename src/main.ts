// src/main.ts
import { Config, Effect, Fiber, Layer, pipe, Queue, Stream } from "effect";
import { NodeContext, NodeRuntime } from "@effect/platform-node";
import { PgClient, PgMigrator } from "@effect/sql-pg";
import { SqlClient } from "@effect/sql";
import { fileURLToPath } from "node:url";

import { kontorBlockProducerStream, type BlockRow } from "./producer.js";

import {
  createKontorIndexerClient,
  webSocket,
  signet,
  http,
} from "@kontor/kontor-sdk"; // Adjust import based on your Kontor client library

const kontorPublicClient_ = createKontorIndexerClient({
  transport: { websocket: webSocket(), http: http() },
  chain: signet,
});

// const handleBlock = (b: BlockRow) =>
//   Effect.gen(function* () {
//     const sql = yield* SqlClient.SqlClient;
//
//     // example: persist block
//     yield* sql`
//       INSERT INTO blocks (chain, height, hash)
//       VALUES (${b.chain}, ${b.height}, ${b.hash}) ON CONFLICT (chain, height) DO NOTHING
//     `;
//   });

const producer = (queue: Queue.Queue<BlockRow>) =>
  kontorBlockProducerStream({
    chain: "signet",
    client: kontorPublicClient_,
    batchSize: 100,
  }).pipe(Stream.runForEach((b) => Queue.offer(queue, b).pipe(Effect.asVoid)));

const consumer = (queue: Queue.Queue<BlockRow>) =>
  Effect.forever(
    Queue.take(queue).pipe(
      Effect.tap((b) => Effect.log(`consuming ${b.chain}:${b.height}`)),
    ),
  );

const app = Effect.scoped(
  Effect.gen(function* () {
    const queue = yield* Queue.bounded<BlockRow>(10_000);

    const prod = yield* producer(queue).pipe(Effect.forkScoped);
    const cons = yield* consumer(queue).pipe(Effect.forkScoped);

    yield* Effect.all([Fiber.join(prod), Fiber.join(cons)], { concurrency: 2 });

    // optionally wait consumer to drain/exit
    yield* Fiber.join(cons);
  }),
);

const SqlLive = PgClient.layerConfig({
  database: Config.string("DATABASE"),
});

const MigratorLive = PgMigrator.layer({
  loader: PgMigrator.fromFileSystem(
    // @ts-ignore
    fileURLToPath(new URL("migrations", import.meta.url)),
  ),
  schemaDirectory: "src/migrations",
}).pipe(Layer.provide(SqlLive));

const EnvLive = Layer.mergeAll(SqlLive, MigratorLive).pipe(
  Layer.provide(NodeContext.layer),
);

pipe(app, Effect.provide(EnvLive), NodeRuntime.runMain);
