import { Data } from "effect";

export class WaitError extends Data.TaggedError("WaitError")<{}> {}

export class RetryError extends Data.TaggedError("RetryError")<{
  readonly msg: string;
}> {}

export class FatalError extends Data.TaggedError("FatalError")<{
  readonly msg: string;
}> {}

// #[derive(Debug)]
// pub enum Error {
//     Wait,
//     Retry(String),
//     Fatal(eyre::Report),
// }
