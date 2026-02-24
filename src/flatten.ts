import type { WitParameter } from "@kontor/kontor-sdk";

/**
 * Extract the ok-branch type from a result type string.
 *
 * @example
 *   extractOkType("result<record, error>") // => "record"
 *   extractOkType("result<option<record>, error>") // => "option<record>"
 *   extractOkType("string") // => null
 */
export const extractOkType = (resultType: string): string | null => {
  const m = resultType.match(/^result<(.+),\s*[^,>]+>$/);
  if (!m) return null;
  return m[1]!.trim();
};

/**
 * Recursively flatten option wrappers in a decoded value.
 *
 * The SDK decodes option values as `["some", v]` / `["none"]` arrays.
 * This function uses the WIT type tree to distinguish options from variants
 * (both share the same `[tag, payload]` shape) and converts:
 *   - `["some", v]` → `v` (recursed)
 *   - `["none"]`    → `null`
 *
 * Other composite types (record, list, variant) are recursed into so that
 * nested options anywhere in the tree get flattened.
 */
export const flattenOptions = (
  value: unknown,
  param: { type: string; components?: readonly WitParameter[] | undefined },
): unknown => {
  if (value == null) return value;

  const type = param.type;

  // option<T>: unwrap the SDK array encoding
  const optionMatch = type.match(/^option<(.+)>$/);
  if (optionMatch) {
    if (!Array.isArray(value)) return value;
    if (value[0] === "none") return null;
    if (value[0] === "some") {
      const innerType = optionMatch[1]!;
      return flattenOptions(value[1], {
        type: innerType,
        components: param.components,
      });
    }
    return value;
  }

  // record: iterate field components, recurse into each field value
  if (type === "record" && param.components && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const comp of param.components) {
      if (!comp.name) continue;
      const fieldValue = obj[comp.name];
      result[comp.name] = flattenOptions(fieldValue, comp);
    }
    // Preserve any fields not in components (shouldn't happen, but safe)
    for (const key of Object.keys(obj)) {
      if (!(key in result)) {
        result[key] = obj[key];
      }
    }
    return result;
  }

  // list<T>: map each element with the inner type
  const listMatch = type.match(/^list<(.+)>$/);
  if (listMatch && Array.isArray(value)) {
    const innerType = listMatch[1]!;
    // For list<T>, components describe the inner type's structure
    return value.map((el) =>
      flattenOptions(el, { type: innerType, components: param.components }),
    );
  }

  // variant: keep [caseName, payload] shape but recurse into payload
  if (type === "variant" && Array.isArray(value) && param.components) {
    const [caseName, payload] = value;
    if (typeof caseName !== "string") return value;
    // Find the matching case component
    const caseComp = param.components.find((c) => c.name === caseName);
    if (caseComp && payload !== undefined) {
      return [caseName, flattenOptions(payload, caseComp)];
    }
    return value;
  }

  // Scalars (string, bool, integers, decimal, contract-address, enum): as-is
  return value;
};
