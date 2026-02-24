import { createHash } from "node:crypto";
import type { WitParameter } from "@kontor/kontor-sdk";

const NUMERIC_TYPES = new Set([
  "u8", "u16", "u32", "u64",
  "s8", "s16", "s32", "s64",
  "integer",
]);

const TEXT_TYPES = new Set(["string", "enum", "contract-address"]);

const BASE_COLUMNS = "chain, height, tx_index, txid, signer, contract, func, gas_used";

/** Convert a kebab-case name to snake_case for SQL identifiers. */
const toSnakeCase = (name: string): string => name.replace(/-/g, "_");

/**
 * Resolve the effective WIT type string, unwrapping option<T>.
 */
const resolveType = (type: string): string => {
  const m = type.match(/^option<(.+)>$/);
  return m ? resolveType(m[1]!) : type;
};

/**
 * Parse a record signature string into a name and field list.
 *
 * @example
 *   parseSignature("record transfer { src: string, dst: string, amt: decimal }")
 *   // => { name: "transfer", fields: [{name: "src", type: "string"}, ...] }
 */
export const parseSignature = (
  signature: string,
): { name: string; fields: { name: string; type: string }[] } => {
  const m = signature.match(/^record\s+([\w-]+)\s*\{([^}]*)\}$/);
  if (!m) throw new Error(`Invalid record signature: ${signature}`);

  const name = m[1]!;
  const body = m[2]!.trim();
  if (!body) return { name, fields: [] };

  const fields = body.split(",").map((part) => {
    const parts = part.trim().split(/:\s*/);
    const fname = parts[0];
    const ftype = parts[1];
    if (!fname || !ftype) throw new Error(`Invalid field in signature: ${part.trim()}`);
    return { name: fname.trim(), type: ftype.trim() };
  });

  return { name, fields };
};

/**
 * Compute a deterministic hash of a record's fields.
 *
 * The hash is independent of the record name — only field names and types
 * matter, sorted alphabetically. This means different functions returning
 * the same record shape will produce the same hash.
 */
export const computeSigHash = (
  fields: readonly { name: string; type: string }[],
): string => {
  const canonical = [...fields]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((f) => `${f.name}:${f.type}`)
    .join(",");
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
};

/**
 * Compute sig_hash from a WitFunction's output components.
 *
 * Used during indexing to store the hash alongside each result row.
 * Returns null if the output has no extractable components.
 */
export const computeSigHashFromOutput = (
  output: WitParameter | undefined,
): string | null => {
  if (!output?.components || output.components.length === 0) return null;
  const fields = output.components
    .filter((c): c is WitParameter & { name: string } => c.name != null)
    .map((c) => ({ name: c.name, type: c.type }));
  if (fields.length === 0) return null;
  return computeSigHash(fields);
};

/**
 * Map a single WIT-typed field to its JSONB extraction SQL expression.
 */
export const witTypeToSql = (
  fieldName: string,
  type: string,
): string => {
  const resolved = resolveType(type);
  const sqlName = toSnakeCase(fieldName);

  if (TEXT_TYPES.has(resolved)) {
    return `ok->>'${fieldName}' AS ${sqlName}`;
  }
  if (NUMERIC_TYPES.has(resolved)) {
    return `(ok->>'${fieldName}')::numeric AS ${sqlName}`;
  }
  if (resolved === "bool") {
    return `(ok->>'${fieldName}')::boolean AS ${sqlName}`;
  }
  // decimal, record, variant, list<*>, and anything else → jsonb
  return `ok->'${fieldName}' AS ${sqlName}`;
};

/**
 * Expand a user query by generating a CTE from a record signature.
 *
 * The record signature defines:
 *   - The table name (from the record name)
 *   - The columns (from the record fields, extracted from `ok` JSONB)
 *   - The filter (via sig_hash computed from the fields)
 *
 * @example
 *   expandQuery({
 *     signature: "record transfer { src: string, dst: string, amt: decimal }",
 *     chain: "signet",
 *     query: "SELECT src, dst, amt FROM transfer WHERE src = $1",
 *   })
 */
export const expandQuery = (options: {
  readonly signature: string;
  readonly chain: string;
  readonly contract?: string;
  readonly query: string;
}): string => {
  const { signature, chain, contract, query } = options;
  const { name, fields } = parseSignature(signature);
  const sigHash = computeSigHash(fields);
  const cteName = toSnakeCase(name);

  const fieldExprs = fields.map((f) => witTypeToSql(f.name, f.type));

  const conditions = [
    `chain = '${chain}'`,
    `sig_hash = '${sigHash}'`,
    `ok IS NOT NULL`,
  ];
  if (contract) {
    conditions.push(`contract = '${contract}'`);
  }

  const cte = [
    `${cteName} AS NOT MATERIALIZED (`,
    `  SELECT`,
    `    ${fieldExprs.join(",\n    ")},`,
    `    ${BASE_COLUMNS}`,
    `  FROM results`,
    `  WHERE ${conditions.join(" AND ")}`,
    `)`,
  ].join("\n");

  return `WITH ${cte}\n${query}`;
};
