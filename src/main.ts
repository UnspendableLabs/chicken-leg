// src/main.ts

import { Config, Effect, Layer, pipe } from "effect";
import {
  NodeContext,
  NodeHttpClient,
  NodeRuntime,
} from "@effect/platform-node";
import { PgClient, PgMigrator } from "@effect/sql-pg";
import { fileURLToPath } from "node:url";

import { runKontorGoldenLoop } from "./sync.js";
import { KontorWs } from "./ws.js";
import { KontorClient } from "./http.js";

const app = runKontorGoldenLoop({
  chain: "signet",
  batchSize: 1000,
  startHeightIfEmpty: 283460,
  pollEvery: "30 seconds",
});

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

const KontorWsLive = KontorWs.layer("wss://signet.kontor.network:35001/ws");

const KontorHttpLive = KontorClient.layer;

const EnvLive = Layer.mergeAll(SqlLive, MigratorLive).pipe(
  Layer.provide(NodeContext.layer),
);

pipe(
  app,
  Effect.provide(EnvLive),
  Effect.provide(KontorHttpLive),
  Effect.provide(KontorWsLive),
  Effect.provide(NodeHttpClient.layer),
  NodeRuntime.runMain,
);
