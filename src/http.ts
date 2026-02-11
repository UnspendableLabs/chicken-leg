import { HttpClient, HttpClientResponse } from "@effect/platform";
import { Context, Effect, Layer, type Schema } from "effect";
import {
  GetContractResponse,
  GetLatestBlockResponse,
  GetBlockResponse,
  ListBlocksResponse,
  ListBlockTransactionsResponse,
  InspectTransactionResponse,
} from "./types.js";
import { KontorConfig } from "./config.js";

export type ChainId = "signet";

export class KontorClient extends Context.Tag("@app/KontorClient")<
  KontorClient,
  {
    readonly getContract: (
      contract: `${string}_${number}_${number}`,
    ) => Effect.Effect<Schema.Schema.Type<typeof GetContractResponse>, Error>;

    readonly getLatestBlock: () => Effect.Effect<
      Schema.Schema.Type<typeof GetLatestBlockResponse>,
      Error
    >;
    readonly getBlock: (params: {
      height: number;
    }) => Effect.Effect<Schema.Schema.Type<typeof GetBlockResponse>, Error>;
    readonly listBlocks: (params: {
      cursor: number;
      limit: number;
      order: "asc" | "desc";
    }) => Effect.Effect<Schema.Schema.Type<typeof ListBlocksResponse>, Error>;
    readonly listBlockTransactions: (params: {
      height: number;
      cursor: number | undefined;
      limit: number;
    }) => Effect.Effect<
      Schema.Schema.Type<typeof ListBlockTransactionsResponse>,
      Error
    >;
    readonly inspectTransaction: (params: {
      txid: string;
    }) => Effect.Effect<
      Schema.Schema.Type<typeof InspectTransactionResponse>,
      Error
    >;
  }
>() {
  static readonly layer = Layer.effect(
    KontorClient,
    Effect.gen(function* () {
      const { apiBaseUrl: base } = yield* KontorConfig;
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.tapRequest((request) =>
          Effect.logInfo("Sending HTTP request", {
            method: request.method,
            url: request.url,
            headers: request.headers,
          }),
        ),
      );

      const getLatestBlock = Effect.fn("KontorClient.getLatestBlock")(
        function* () {
          const response = yield* client.get(`${base}/blocks/latest`);
          return yield* HttpClientResponse.schemaBodyJson(
            GetLatestBlockResponse,
          )(response);
        },
      );

      const getBlock = Effect.fn("KontorClient.getBlock")(function* (params: {
        height: number;
      }) {
        const response = yield* client.get(`${base}/blocks/${params.height}`);
        return yield* HttpClientResponse.schemaBodyJson(GetBlockResponse)(
          response,
        );
      });

      const listBlocks = Effect.fn("KontorClient.listBlocks")(
        function* (params: {
          cursor: number;
          limit: number;
          order: "asc" | "desc";
        }) {
          const qs = new URLSearchParams({
            cursor: String(params.cursor),
            limit: String(params.limit),
            order: params.order,
          });
          const response = yield* client.get(`${base}/blocks?${qs}`);
          return yield* HttpClientResponse.schemaBodyJson(ListBlocksResponse)(
            response,
          );
        },
      );

      const listBlockTransactions = Effect.fn(
        "KontorClient.listBlockTransactions",
      )(function* (params: {
        height: number;
        cursor: number | undefined;
        limit: number;
      }) {
        const qs = new URLSearchParams({ limit: String(params.limit) });
        if (params.cursor !== undefined)
          qs.set("cursor", String(params.cursor));
        const response = yield* client.get(
          `${base}/blocks/${params.height}/transactions?${qs}`,
        );
        return yield* HttpClientResponse.schemaBodyJson(
          ListBlockTransactionsResponse,
        )(response);
      });

      const inspectTransaction = Effect.fn("KontorClient.inspectTransaction")(
        function* (params: { txid: string }) {
          const response = yield* client.get(
            `${base}/transactions/${params.txid}/inspect`,
          );
          return yield* HttpClientResponse.schemaBodyJson(
            InspectTransactionResponse,
          )(response);
        },
      );

      const getContract = Effect.fn("KontorClient.getContract")(function* (
        contract: `${string}_${number}_${number}`,
      ) {
        const response = yield* client.get(`${base}/contracts/${contract}`);
        return yield* HttpClientResponse.schemaBodyJson(GetContractResponse)(
          response,
        );
      });

      return {
        getContract: yield* Effect.cachedFunction(getContract),
        getLatestBlock,
        getBlock,
        listBlocks,
        listBlockTransactions,
        inspectTransaction,
      };
    }),
  );
}
