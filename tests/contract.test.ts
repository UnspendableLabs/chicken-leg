import { describe, expect, it } from "vitest";
import { parseWit } from "../src/contract.js";

describe("parseWit", () => {
  it("extracts export statements from world root block", () => {
    const wit = `
package test:pkg;

world root {
  export get-balance: func(account: string) -> string;
  export transfer: func(from: string, to: string, amount: u64) -> result<string, string>;
}
`;
    const result = parseWit(wit);
    expect(result).toEqual([
      "export get-balance: func(account: string) -> string;",
      "export transfer: func(from: string, to: string, amount: u64) -> result<string, string>;",
    ]);
  });

  it("skips import and use statements", () => {
    const wit = `
world root {
  import wasi:io/streams;
  use wasi:io/types.{input-stream};
  export hello: func() -> string;
}
`;
    const result = parseWit(wit);
    expect(result).toEqual(["export hello: func() -> string;"]);
  });

  it("removes async keyword", () => {
    const wit = `
world root {
  export async do-something: func() -> string;
}
`;
    const result = parseWit(wit);
    expect(result).toEqual(["export do-something: func() -> string;"]);
  });

  it("returns empty array for empty world block", () => {
    const wit = `
world root {
}
`;
    const result = parseWit(wit);
    expect(result).toEqual([]);
  });

  it("returns empty array when no world block exists", () => {
    const wit = `
package test:pkg;
interface something {
  export foo: func();
}
`;
    const result = parseWit(wit);
    expect(result).toEqual([]);
  });
});
