import { Effect } from "effect";
import { SqlClient } from "@effect/sql";

export default Effect.flatMap(
  SqlClient.SqlClient,
  (sql) =>
    sql`
    -- Add sig_hash column for signature-based query expansion
    ALTER TABLE results ADD COLUMN IF NOT EXISTS sig_hash TEXT;

    -- Index for querying by signature hash (primary read-path pattern)
    CREATE INDEX IF NOT EXISTS results_sig_hash_height_idx
      ON results(chain, sig_hash, height DESC)
      WHERE sig_hash IS NOT NULL;

    -- Composite index for sig_hash + contract filtering
    CREATE INDEX IF NOT EXISTS results_sig_hash_contract_idx
      ON results(chain, sig_hash, contract, height DESC)
      WHERE sig_hash IS NOT NULL AND contract IS NOT NULL;
  `,
);
