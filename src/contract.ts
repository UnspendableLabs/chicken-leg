export const parseWit = (wit: string) => {
  const lines = wit.split("\n");
  const relevant: string[] = [];
  let inWorld = false;
  let buffer = "";
  let depth = 0;

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.includes("world root {")) {
      inWorld = true;
      depth = 1;
      continue;
    }

    if (
      !inWorld ||
      !trimmed ||
      trimmed.startsWith("import") ||
      trimmed.startsWith("use")
    ) {
      continue;
    }

    // Track brace depth
    for (const ch of trimmed) {
      if (ch === "{") depth++;
      if (ch === "}") depth--;
    }

    // End of world block
    if (depth === 0) break;

    buffer += " " + trimmed;

    if (trimmed.endsWith(";") || trimmed.endsWith("}")) {
      const statement = buffer
        .trim()
        .replace(/\s+/g, " ")
        .replace(/async\s+/g, "")
        .replace(/,\s*}/g, " }"); // clean trailing commas in records
      if (statement && statement !== "}") {
        relevant.push(statement);
      }
      buffer = "";
    }
  }

  return relevant;
};
