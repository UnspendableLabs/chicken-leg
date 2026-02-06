import { Schema } from "effect";

export class Block extends Schema.Class<Block>("Block")({
  network: Schema.String,
  height: Schema.Number,
  hash: Schema.String,
  relevant: Schema.Boolean,
}) {}

export class Transaction extends Schema.Class<Transaction>("Transaction")({
  network: Schema.String,
  id: Schema.Number,
  txid: Schema.String,
  height: Schema.Number,
  tx_index: Schema.Number,
}) {}

export class Result extends Schema.Class<Result>("Result")({
  network: Schema.String,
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
