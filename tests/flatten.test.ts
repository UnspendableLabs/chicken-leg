import { describe, expect, it } from "vitest";
import { flattenOptions, extractOkType } from "../src/flatten.js";

// --- extractOkType ---

describe("extractOkType", () => {
  it("extracts record from result<record, error>", () => {
    expect(extractOkType("result<record, error>")).toBe("record");
  });

  it("extracts option<record> from result<option<record>, error>", () => {
    expect(extractOkType("result<option<record>, error>")).toBe(
      "option<record>",
    );
  });

  it("extracts string from result<string, error>", () => {
    expect(extractOkType("result<string, error>")).toBe("string");
  });

  it("returns null for non-result types", () => {
    expect(extractOkType("string")).toBeNull();
    expect(extractOkType("record")).toBeNull();
  });
});

// --- flattenOptions ---

describe("flattenOptions", () => {
  it("passes scalars through unchanged", () => {
    expect(flattenOptions("hello", { type: "string" })).toBe("hello");
    expect(flattenOptions(42, { type: "u64" })).toBe(42);
    expect(flattenOptions(true, { type: "bool" })).toBe(true);
    expect(flattenOptions("tok_1_2", { type: "contract-address" })).toBe(
      "tok_1_2",
    );
    expect(flattenOptions("active", { type: "enum" })).toBe("active");
  });

  it("passes null and undefined through", () => {
    expect(flattenOptions(null, { type: "string" })).toBeNull();
    expect(flattenOptions(undefined, { type: "string" })).toBeUndefined();
  });

  it("unwraps option some", () => {
    expect(flattenOptions(["some", "hello"], { type: "option<string>" })).toBe(
      "hello",
    );
  });

  it("unwraps option none to null", () => {
    expect(flattenOptions(["none"], { type: "option<string>" })).toBeNull();
  });

  it("unwraps nested options", () => {
    // option<option<string>> with ["some", ["some", "inner"]]
    expect(
      flattenOptions(["some", ["some", "inner"]], {
        type: "option<option<string>>",
      }),
    ).toBe("inner");

    // option<option<string>> with ["some", ["none"]]
    expect(
      flattenOptions(["some", ["none"]], { type: "option<option<string>>" }),
    ).toBeNull();
  });

  it("flattens record fields with option types", () => {
    const param = {
      type: "record",
      components: [
        { type: "string", name: "src" },
        { type: "option<string>", name: "memo" },
        { type: "u64", name: "amt" },
      ],
    };
    const value = {
      src: "alice",
      memo: ["some", "payment"],
      amt: 100,
    };
    expect(flattenOptions(value, param)).toEqual({
      src: "alice",
      memo: "payment",
      amt: 100,
    });
  });

  it("flattens record fields with option none", () => {
    const param = {
      type: "record",
      components: [
        { type: "string", name: "src" },
        { type: "option<string>", name: "memo" },
      ],
    };
    const value = {
      src: "alice",
      memo: ["none"],
    };
    expect(flattenOptions(value, param)).toEqual({
      src: "alice",
      memo: null,
    });
  });

  it("flattens list elements with option types", () => {
    const param = {
      type: "list<option<string>>",
    };
    const value = [["some", "a"], ["none"], ["some", "b"]];
    expect(flattenOptions(value, param)).toEqual(["a", null, "b"]);
  });

  it("does not flatten variant shape", () => {
    const param = {
      type: "variant",
      components: [
        { type: "string", name: "transfer" },
        { type: "u64", name: "burn" },
      ],
    };
    const value = ["transfer", "alice"];
    expect(flattenOptions(value, param)).toEqual(["transfer", "alice"]);
  });

  it("flattens option payload inside variant", () => {
    const param = {
      type: "variant",
      components: [{ type: "option<string>", name: "maybe-transfer" }],
    };
    const value = ["maybe-transfer", ["some", "alice"]];
    expect(flattenOptions(value, param)).toEqual(["maybe-transfer", "alice"]);
  });

  it("handles option<record> — unwraps then recurses into record", () => {
    const param = {
      type: "option<record>",
      components: [
        { type: "string", name: "src" },
        { type: "option<u64>", name: "count" },
      ],
    };
    const value = ["some", { src: "alice", count: ["some", 5] }];
    expect(flattenOptions(value, param)).toEqual({
      src: "alice",
      count: 5,
    });
  });

  it("handles option<record> with none", () => {
    const param = {
      type: "option<record>",
      components: [{ type: "string", name: "src" }],
    };
    expect(flattenOptions(["none"], param)).toBeNull();
  });

  it("flattens list<record> elements with option fields", () => {
    const param = {
      type: "list<record>",
      components: [
        { type: "string", name: "src" },
        { type: "option<u64>", name: "amt" },
      ],
    };
    const value = [
      { src: "alice", amt: ["some", 100] },
      { src: "bob", amt: ["none"] },
    ];
    expect(flattenOptions(value, param)).toEqual([
      { src: "alice", amt: 100 },
      { src: "bob", amt: null },
    ]);
  });
});
