import { Config, Effect, Layer, pipe } from "effect";
import { NodeContext, NodeHttpClient, NodeRuntime } from "@effect/platform-node";
import { PgClient, PgMigrator } from "@effect/sql-pg";
import { fileURLToPath } from "node:url";

import { sync } from "./sync.js";
import { KontorWs } from "./ws.js";
import { KontorClient } from "./http.js";
import { KontorConfig } from "./config.js";
import { ApiLive } from "./api.js";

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

const AppLive = KontorClient.layer.pipe(
  Layer.provideMerge(KontorWs.layer),
  Layer.provideMerge(KontorConfig.layer),
  Layer.provideMerge(Layer.mergeAll(SqlLive, MigratorLive)),
  Layer.provide(NodeHttpClient.layer),
  Layer.provide(NodeContext.layer),
);

const app = Effect.gen(function* () {
  const config = yield* KontorConfig;

  // Start sync loop in background
  yield* Effect.forkScoped(
    sync({
      chain: config.chain,
      batchSize: config.batchSize,
      startHeightIfEmpty: config.startHeightIfEmpty,
      pollEvery: config.pollEvery,
    }),
  );

  // Start API server (blocks forever)
  return yield* Layer.launch(ApiLive(config.port));
});

pipe(app, Effect.scoped, Effect.provide(AppLive), NodeRuntime.runMain);
