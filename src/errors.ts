import { Schema } from "effect";

export class WaitError extends Schema.TaggedError<WaitError>()(
  "WaitError",
  {},
) {}

export class RetryError extends Schema.TaggedError<RetryError>()(
  "RetryError",
  {
    msg: Schema.String,
  },
) {}

export class FatalError extends Schema.TaggedError<FatalError>()(
  "FatalError",
  {
    msg: Schema.String,
  },
) {}
