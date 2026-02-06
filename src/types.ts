import { Schema } from "effect";

export class Contract extends Schema.Class<Contract>("Contract")({
  wit: Schema.String,
}) {}

export class Block extends Schema.Class<Block>("Block")({
  height: Schema.Number,
  hash: Schema.String,
  relevant: Schema.Boolean,
}) {}

export class Transaction extends Schema.Class<Transaction>("Transaction")({
  id: Schema.Number,
  txid: Schema.String,
  height: Schema.Number,
  tx_index: Schema.Number,
}) {}

export class Result extends Schema.Class<Result>("Result")({
  id: Schema.Number,
  height: Schema.Number,
  tx_index: Schema.NullOr(Schema.Number),
  input_index: Schema.NullOr(Schema.Number),
  op_index: Schema.NullOr(Schema.Number),
  result_index: Schema.Number,
  func: Schema.String,
  gas: Schema.Number,
  value: Schema.NullOr(Schema.String),
  contract: Schema.String,
  txid: Schema.NullOr(Schema.String),
}) {}

// --- add Schema for OpMetadata (matches your generated type) ---
export class OpMetadata extends Schema.Class<OpMetadata>("OpMetadata")({
  previous_output: Schema.String,
  input_index: Schema.Number,
  signer: Schema.Unknown, // refine later if you want to model Signer union
}) {}

// --- add Schemas for Op union variants (matches your generated Op type) ---
export const OpPublish = Schema.Struct({
  Publish: Schema.Struct({
    metadata: OpMetadata,
    gas_limit: Schema.Number,
    name: Schema.String,
    bytes: Schema.Array(Schema.Number),
  }),
});

export const OpCall = Schema.Struct({
  Call: Schema.Struct({
    metadata: OpMetadata,
    gas_limit: Schema.Number,
    contract: Schema.String,
    expr: Schema.String,
  }),
});

export const OpIssuance = Schema.Struct({
  Issuance: Schema.Struct({
    metadata: OpMetadata,
  }),
});

export const Op = Schema.Union(OpPublish, OpCall, OpIssuance);

export class OpWithResult extends Schema.Class<OpWithResult>("OpWithResult")({
  op: Op,
  result: Schema.NullOr(Result),
}) {}

export const ResultResponse = <A, I, R>(item: Schema.Schema<A, I, R>) =>
  Schema.Struct({
    result: item,
  });

export class PaginationMeta extends Schema.Class<PaginationMeta>(
  "PaginationMeta",
)({
  next_cursor: Schema.optional(Schema.String),
  next_offset: Schema.optional(Schema.Number),
  has_more: Schema.Boolean,
  total_count: Schema.Number,
}) {}

export const PaginatedResponse = <A, I, R>(item: Schema.Schema<A, I, R>) =>
  Schema.Struct({
    results: Schema.Array(item),
    pagination: PaginationMeta,
  });

export const GetContractResponse = ResultResponse(Contract);

export const GetLatestBlockResponse = ResultResponse(Block);

export const GetBlockResponse = ResultResponse(Block);

export const ListBlocksResponse = ResultResponse(PaginatedResponse(Block));

export const ListBlockTransactionsResponse = ResultResponse(
  PaginatedResponse(Transaction),
);

export const InspectTransactionResponse = ResultResponse(
  Schema.Array(OpWithResult),
);
