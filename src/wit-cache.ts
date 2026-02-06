import { Effect, Cache, Duration, Context, Layer, Ref } from "effect";
import type { KontorIndexerClient, HttpTransport } from "@kontor/kontor-sdk";
import { signet } from "@kontor/kontor-sdk";
import { RetryError } from "./sync";

/**
 * Parsed WIT specification for a contract
 */
export interface ContractWit {
  contract: string;
  raw: string; // The raw WIT string
  lines: readonly string[]; // Parsed into single-line statements
}

/**
 * Service for fetching contract WIT specifications
 */
export class WitService extends Effect.Service<WitService>()("WitService", {
  effect: Effect.succeed({
    get: (contract: string): Effect.Effect<ContractWit, RetryError> =>
      Effect.dieMessage("WitService not implemented"),
  }),
}) {}

/**
 * Parse WIT string into single-line statements
 */
export const parseWit = (wit: string): readonly string[] => {
  // Remove the package/world declarations and imports
  const lines = wit.split("\n");
  const relevant: string[] = [];
  let inWorld = false;
  let buffer = "";

  for (const line of lines) {
    const trimmed = line.trim();

    // Start capturing after "world root {"
    if (trimmed.includes("world root {")) {
      inWorld = true;
      continue;
    }

    // Skip empty lines and imports
    if (
      !inWorld ||
      !trimmed ||
      trimmed.startsWith("import") ||
      trimmed.startsWith("use")
    ) {
      continue;
    }

    // End of world block
    if (trimmed === "}") {
      break;
    }

    // Accumulate lines until we hit a semicolon or closing brace
    buffer += " " + trimmed;

    if (trimmed.endsWith(";") || trimmed.endsWith("}")) {
      // Clean up the accumulated statement
      const statement = buffer
        .trim()
        .replace(/\s+/g, " ") // Normalize whitespace
        .replace(/async\s+/g, "") // Remove async keyword
        .replace(/borrow<([^>]+)>/g, "$1"); // Simplify borrow syntax

      if (statement && statement !== "}") {
        relevant.push(statement);
      }
      buffer = "";
    }
  }

  return relevant;
};

/**
 * Fetch contract WIT from the API
 */
const fetchContractWit = (
  client: KontorIndexerClient<HttpTransport, typeof signet>,
  contract: string,
) =>
  Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: async () => {
        const response = await client.getContract({
          contractAddress: contract as any,
        });
        return response.result?.wit;
      },
      catch: (e) =>
        new RetryError({
          msg: `getContract(${contract}) failed: ${String(e)}`,
        }),
    });

    if (!result) {
      return yield* new RetryError({
        msg: `No WIT found for contract ${contract}`,
      });
    }

    const lines = parseWit(result);

    return {
      contract,
      raw: result,
      lines,
    } satisfies ContractWit;
  });

/**
 * Live implementation - fetches WIT from API
 */
export const WitServiceLive = (
  client: KontorIndexerClient<HttpTransport, typeof signet>,
) =>
  Layer.succeed(
    WitService,
    WitService.of({
      _tag: "WitService",
      get: (contract: string) => fetchContractWit(client, contract),
    }),
  );

/**
 * Caching wrapper layer - adds in-memory cache with TTL
 */
export const WitServiceCached = (options?: {
  capacity?: number; // Max number of contracts to cache (default: 1000)
  timeToLive?: Duration.DurationInput; // How long to cache (default: 1 hour)
}) =>
  Layer.effect(
    WitService,
    Effect.gen(function* () {
      // Get the underlying service
      const underlyingService = yield* WitService;

      // Create a cache with TTL and capacity limits
      const cache = yield* Cache.make({
        capacity: options?.capacity ?? 1000,
        timeToLive: options?.timeToLive ?? Duration.hours(1),
        lookup: (contract: string) => underlyingService.get(contract),
      });

      // Return a new service implementation that uses the cache
      return WitService.of({
        _tag: "WitService",
        get: (contract: string) => cache.get(contract),
      });
    }),
  );

/**
 * Complete layer with live implementation + caching
 */
export const makeWitServiceLayer = (
  client: KontorIndexerClient<HttpTransport, typeof signet>,
  options?: {
    capacity?: number;
    timeToLive?: Duration.DurationInput;
  },
) => Layer.provide(WitServiceCached(options), WitServiceLive(client));

/**
 * Example usage in your indexer
 */
export const exampleUsage = (
  client: KontorIndexerClient<HttpTransport, typeof signet>,
) =>
  Effect.gen(function* () {
    // Get the WIT service
    const witService = yield* WitService;

    // Fetch a contract's WIT (will be cached)
    const tokenWit = yield* witService.get("token_0_0");

    console.log("Contract:", tokenWit.contract);
    console.log("Parsed WIT lines:");
    tokenWit.lines.forEach((line) => console.log("  ", line));

    // Subsequent calls for the same contract are instant (cached)
    const tokenWitAgain = yield* witService.get("token_0_0");

    return tokenWit;
  }).pipe(
    Effect.provide(
      makeWitServiceLayer(client, {
        capacity: 1000,
        timeToLive: "1 hour",
      }),
    ),
  );
