export const parseWit = (wit: string): readonly string[] => {
  // Remove the package/world declarations and imports
  const lines = wit.split("\n");
  const relevant: string[] = [];
  let inWorld = false;
  let buffer = "";

  for (const line of lines) {
    const trimmed = line.trim();

    // Start capturing after "world root {"
    if (trimmed.includes("world root {")) {
      inWorld = true;
      continue;
    }

    // Skip empty lines and imports
    if (
      !inWorld ||
      !trimmed ||
      trimmed.startsWith("import") ||
      trimmed.startsWith("use")
    ) {
      continue;
    }

    // End of world block
    if (trimmed === "}") {
      break;
    }

    // Accumulate lines until we hit a semicolon or closing brace
    buffer += " " + trimmed;

    if (trimmed.endsWith(";") || trimmed.endsWith("}")) {
      // Clean up the accumulated statement
      const statement = buffer
        .trim()
        .replace(/\s+/g, " ") // Normalize whitespace
        .replace(/async\s+/g, "") // Remove async keyword
        .replace(/borrow<([^>]+)>/g, "$1"); // Simplify borrow syntax

      if (statement && statement !== "}") {
        relevant.push(statement);
      }
      buffer = "";
    }
  }

  return relevant;
};
