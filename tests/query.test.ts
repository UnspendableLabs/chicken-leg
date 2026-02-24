import { describe, expect, it } from "vitest";
import {
  parseSignature,
  computeSigHash,
  computeSigHashFromOutput,
  witTypeToSql,
  expandQuery,
} from "../src/query.js";

// --- parseSignature ---

describe("parseSignature", () => {
  it("parses a simple record signature", () => {
    const result = parseSignature(
      "record transfer { src: string, dst: string, amt: decimal }",
    );
    expect(result).toEqual({
      name: "transfer",
      fields: [
        { name: "src", type: "string" },
        { name: "dst", type: "string" },
        { name: "amt", type: "decimal" },
      ],
    });
  });

  it("parses a single-field record", () => {
    const result = parseSignature("record burn { src: string }");
    expect(result).toEqual({
      name: "burn",
      fields: [{ name: "src", type: "string" }],
    });
  });

  it("parses a record with kebab-case name", () => {
    const result = parseSignature("record task-id { id: u64 }");
    expect(result).toEqual({
      name: "task-id",
      fields: [{ name: "id", type: "u64" }],
    });
  });

  it("parses an empty record", () => {
    const result = parseSignature("record empty { }");
    expect(result).toEqual({ name: "empty", fields: [] });
  });

  it("throws on invalid signature", () => {
    expect(() => parseSignature("not a record")).toThrow("Invalid record signature");
  });
});

// --- computeSigHash ---

describe("computeSigHash", () => {
  it("produces a deterministic hash", () => {
    const fields = [
      { name: "src", type: "string" },
      { name: "dst", type: "string" },
      { name: "amt", type: "decimal" },
    ];
    const h1 = computeSigHash(fields);
    const h2 = computeSigHash(fields);
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(16);
  });

  it("is independent of field order", () => {
    const a = computeSigHash([
      { name: "src", type: "string" },
      { name: "dst", type: "string" },
    ]);
    const b = computeSigHash([
      { name: "dst", type: "string" },
      { name: "src", type: "string" },
    ]);
    expect(a).toBe(b);
  });

  it("differs when field types differ", () => {
    const a = computeSigHash([{ name: "x", type: "string" }]);
    const b = computeSigHash([{ name: "x", type: "u64" }]);
    expect(a).not.toBe(b);
  });

  it("differs when field names differ", () => {
    const a = computeSigHash([{ name: "src", type: "string" }]);
    const b = computeSigHash([{ name: "dst", type: "string" }]);
    expect(a).not.toBe(b);
  });
});

// --- computeSigHashFromOutput ---

describe("computeSigHashFromOutput", () => {
  it("computes hash from output components", () => {
    const output = {
      type: "result<record, error>" as const,
      components: [
        { type: "string", name: "src" },
        { type: "string", name: "dst" },
        { type: "decimal", name: "amt" },
      ],
    };
    const hash = computeSigHashFromOutput(output);
    expect(hash).not.toBeNull();
    expect(hash).toHaveLength(16);

    // Should match hash computed from same fields via parseSignature
    const { fields } = parseSignature(
      "record transfer { src: string, dst: string, amt: decimal }",
    );
    expect(hash).toBe(computeSigHash(fields));
  });

  it("returns null for output with no components", () => {
    const output = { type: "decimal" as const };
    expect(computeSigHashFromOutput(output)).toBeNull();
  });

  it("returns null for undefined output", () => {
    expect(computeSigHashFromOutput(undefined)).toBeNull();
  });
});

// --- witTypeToSql ---

describe("witTypeToSql", () => {
  it("extracts string field as text", () => {
    expect(witTypeToSql("src", "string")).toBe("ok->>'src' AS src");
  });

  it("casts bool field", () => {
    expect(witTypeToSql("active", "bool")).toBe(
      "(ok->>'active')::boolean AS active",
    );
  });

  it("casts u64 field to numeric", () => {
    expect(witTypeToSql("amount", "u64")).toBe(
      "(ok->>'amount')::numeric AS amount",
    );
  });

  it("casts s32 field to numeric", () => {
    expect(witTypeToSql("offset", "s32")).toBe(
      "(ok->>'offset')::numeric AS offset",
    );
  });

  it("casts integer field to numeric", () => {
    expect(witTypeToSql("count", "integer")).toBe(
      "(ok->>'count')::numeric AS count",
    );
  });

  it("keeps decimal field as jsonb", () => {
    expect(witTypeToSql("amt", "decimal")).toBe("ok->'amt' AS amt");
  });

  it("keeps record field as jsonb", () => {
    expect(witTypeToSql("metadata", "record")).toBe(
      "ok->'metadata' AS metadata",
    );
  });

  it("keeps list field as jsonb", () => {
    expect(witTypeToSql("items", "list<string>")).toBe(
      "ok->'items' AS items",
    );
  });

  it("extracts enum field as text", () => {
    expect(witTypeToSql("status", "enum")).toBe("ok->>'status' AS status");
  });

  it("keeps variant field as jsonb", () => {
    expect(witTypeToSql("event", "variant")).toBe("ok->'event' AS event");
  });

  it("unwraps option<string> to text extraction", () => {
    expect(witTypeToSql("name", "option<string>")).toBe(
      "ok->>'name' AS name",
    );
  });

  it("unwraps option<decimal> to jsonb", () => {
    expect(witTypeToSql("balance", "option<decimal>")).toBe(
      "ok->'balance' AS balance",
    );
  });

  it("unwraps option<u64> to numeric", () => {
    expect(witTypeToSql("count", "option<u64>")).toBe(
      "(ok->>'count')::numeric AS count",
    );
  });

  it("converts kebab-case field name to snake_case in alias", () => {
    expect(witTypeToSql("created-at", "string")).toBe(
      "ok->>'created-at' AS created_at",
    );
  });

  it("extracts contract-address field as text", () => {
    expect(witTypeToSql("addr", "contract-address")).toBe("ok->>'addr' AS addr");
  });
});

// --- expandQuery ---

describe("expandQuery", () => {
  const sig = "record transfer { src: string, dst: string, amt: decimal }";

  it("expands a simple query with CTE", () => {
    const sql = expandQuery({
      signature: sig,
      chain: "signet",
      query: "SELECT src, dst, amt FROM transfer WHERE src = $1",
    });
    expect(sql).toContain("WITH");
    expect(sql).toContain("transfer AS NOT MATERIALIZED");
    expect(sql).toContain("ok->>'src' AS src");
    expect(sql).toContain("ok->>'dst' AS dst");
    expect(sql).toContain("ok->'amt' AS amt");
    expect(sql).toContain("chain = 'signet'");
    expect(sql).toContain("sig_hash = '");
    expect(sql).toContain("ok IS NOT NULL");
    // base columns
    expect(sql).toContain("height");
    expect(sql).toContain("tx_index");
    expect(sql).toContain("txid");
    expect(sql).toContain("signer");
    // user query preserved verbatim
    expect(sql).toContain(
      "SELECT src, dst, amt FROM transfer WHERE src = $1",
    );
  });

  it("includes contract filter when provided", () => {
    const sql = expandQuery({
      signature: sig,
      chain: "signet",
      contract: "token_0_0",
      query: "SELECT * FROM transfer",
    });
    expect(sql).toContain("contract = 'token_0_0'");
  });

  it("does not modify the user query", () => {
    const query =
      "SELECT src FROM transfer WHERE dst = 'abc' ORDER BY height DESC LIMIT 10";
    const sql = expandQuery({
      signature: sig,
      chain: "signet",
      query,
    });
    expect(sql).toContain(query);
  });

  it("converts kebab-case record name to snake_case CTE name", () => {
    const sql = expandQuery({
      signature: "record get-balance { acc: string, amt: decimal }",
      chain: "signet",
      query: "SELECT acc, amt FROM get_balance",
    });
    expect(sql).toContain("get_balance AS NOT MATERIALIZED");
  });

  it("uses sig_hash for filtering, not func name", () => {
    const sql = expandQuery({
      signature: sig,
      chain: "signet",
      query: "SELECT * FROM transfer",
    });
    expect(sql).toContain("sig_hash = '");
    // func should NOT appear in the WHERE clause
    expect(sql).not.toMatch(/func\s*=/);
  });

  it("produces consistent sig_hash for same fields regardless of signature name", () => {
    const sql1 = expandQuery({
      signature: "record transfer { src: string, dst: string, amt: decimal }",
      chain: "signet",
      query: "SELECT * FROM transfer",
    });
    const sql2 = expandQuery({
      signature: "record attach { amt: decimal, dst: string, src: string }",
      chain: "signet",
      query: "SELECT * FROM attach",
    });
    // Extract sig_hash values
    const hash1 = sql1.match(/sig_hash = '([^']+)'/)?.[1];
    const hash2 = sql2.match(/sig_hash = '([^']+)'/)?.[1];
    expect(hash1).toBe(hash2);
  });
});
