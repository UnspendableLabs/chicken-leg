// src/kontor-ws.ts

import { Context, Effect, Layer, Stream, Duration } from "effect";

const ns = "kontor-ws";

export class KontorWs extends Context.Tag("KontorWs")<
  KontorWs,
  {
    /** Debounced stream that emits unit signals on each WS event */
    readonly events: Stream.Stream<void>;
  }
>() {
  static readonly layer = (url: string) =>
    Layer.scoped(
      KontorWs,
      Effect.gen(function* () {
        const { createKontorIndexerClient, webSocket, signet } =
          yield* Effect.promise(() => import("@kontor/kontor-sdk"));

        const client = createKontorIndexerClient({
          chain: signet,
          transport: webSocket(url),
        });

        const events = Stream.asyncScoped<void>((emit) =>
          Effect.gen(function* () {
            yield* Effect.log(`[${ns}] watchEvents registering`);

            const unwatch = client.watchEvents({
              onEvent: (event) => {
                void Effect.log(
                  `[${ns}] ws event: ${JSON.stringify(event)}`,
                ).pipe(Effect.runFork);
                void emit.single(undefined);
              },
              onError: (err) => {
                void Effect.logError(`[${ns}] ws error: ${String(err)}`).pipe(
                  Effect.runFork,
                );
              },
            });

            yield* Effect.log(`[${ns}] watchEvents registered`);

            yield* Effect.addFinalizer(() =>
              Effect.gen(function* () {
                yield* Effect.log(`[${ns}] cleanup — unregistering listener`);
                try {
                  (unwatch as any)?.();
                } catch {}
              }),
            );
          }),
        ).pipe(Stream.debounce(Duration.millis(200)));

        return { events };
      }),
    );
}
