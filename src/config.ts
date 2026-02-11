import { Config, Context, Duration, Effect, Layer } from "effect";

export class KontorConfig extends Context.Tag("@app/KontorConfig")<
  KontorConfig,
  {
    readonly chain: string;
    readonly apiBaseUrl: string;
    readonly wsUrl: string;
    readonly batchSize: number;
    readonly startHeightIfEmpty: number;
    readonly pollEvery: Duration.Duration;
    readonly port: number;
  }
>() {
  static readonly layer = Layer.effect(
    KontorConfig,
    Effect.gen(function* () {
      const chain = yield* Config.string("CHAIN").pipe(
        Config.orElse(() => Config.succeed("signet")),
      );
      const apiBaseUrl = yield* Config.string("API_BASE_URL").pipe(
        Config.orElse(() =>
          Config.succeed("https://signet.kontor.network:35001/api"),
        ),
      );
      const wsUrl = yield* Config.string("WS_URL").pipe(
        Config.orElse(() =>
          Config.succeed("wss://signet.kontor.network:35001/ws"),
        ),
      );
      const batchSize = yield* Config.integer("BATCH_SIZE").pipe(
        Config.orElse(() => Config.succeed(1000)),
      );
      const startHeightIfEmpty = yield* Config.integer("START_HEIGHT").pipe(
        Config.orElse(() => Config.succeed(283460)),
      );
      const pollEvery = yield* Config.duration("POLL_EVERY").pipe(
        Config.orElse(() => Config.succeed(Duration.decode("30 seconds"))),
      );
      const port = yield* Config.integer("PORT").pipe(
        Config.orElse(() => Config.succeed(3001)),
      );
      return KontorConfig.of({
        chain,
        apiBaseUrl,
        wsUrl,
        batchSize,
        startHeightIfEmpty,
        pollEvery,
        port,
      });
    }),
  );

  static readonly testLayer = Layer.succeed(KontorConfig, {
    chain: "signet",
    apiBaseUrl: "http://localhost:3000/api",
    wsUrl: "ws://localhost:3000/ws",
    batchSize: 10,
    startHeightIfEmpty: 100,
    pollEvery: Duration.decode("1 seconds"),
    port: 3001,
  });
}
