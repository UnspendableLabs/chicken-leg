import { Effect } from "effect";
import { SqlClient } from "@effect/sql";

export default Effect.flatMap(
  SqlClient.SqlClient,
  (sql) =>
    sql`
    -- ========================================================================
    -- BLOCKS TABLE (Partitioned by chain)
    -- ========================================================================
    CREATE TABLE IF NOT EXISTS blocks (
      chain TEXT NOT NULL,
      height BIGINT NOT NULL,
      hash TEXT NOT NULL,
      prev_hash TEXT NOT NULL
    ) PARTITION BY LIST(chain);

    -- ========================================================================
    -- TRANSACTIONS TABLE (Partitioned by chain)
    -- Similar to golden-axe txs table with "calls" jsonb
    -- ========================================================================
    CREATE TABLE IF NOT EXISTS transactions (
      chain TEXT NOT NULL,
      txid TEXT NOT NULL,
      height BIGINT NOT NULL,
      tx_index INTEGER NOT NULL,
      ops JSONB NOT NULL,           -- Array of Op objects
      op_return_data JSONB           -- Record<number, OpReturnData>
    ) PARTITION BY LIST(chain);

    -- ========================================================================
    -- RESULTS TABLE (Partitioned by chain)
    -- Similar to golden-axe logs table
    -- One row per operation execution result
    -- ========================================================================
    CREATE TABLE IF NOT EXISTS results (
      chain TEXT NOT NULL,
      height BIGINT NOT NULL,
      tx_index INTEGER NOT NULL,
      txid TEXT NOT NULL,
      op_index INTEGER NOT NULL,          -- Which op in the transaction
      result_index INTEGER NOT NULL,      -- Result index within the op
      
      -- From Op.metadata
      previous_output TEXT NOT NULL,      -- OpMetadata.previous_output
      input_index INTEGER NOT NULL,       -- OpMetadata.input_index
      signer JSONB NOT NULL,              -- OpMetadata.signer (Core|XOnlyPubKey|ContractId|Nobody)
      
      -- Op type and data
      op_type TEXT NOT NULL,              -- "Publish" | "Call" | "Issuance"
      gas_limit INTEGER,                  -- For Publish and Call
      
      -- Call-specific
      contract TEXT,                      -- Contract address for Call ops
      expr TEXT,                          -- Expression for Call ops
      
      -- Publish-specific  
      name TEXT,                          -- Contract name for Publish ops
      bytes BYTEA,                        -- Contract bytes for Publish ops
      
      -- Result data (from ResultRow if present)
      func TEXT,                          -- Function name
      gas_used INTEGER,                   -- Gas consumed
      value TEXT,                         -- Return value
      
      -- Full objects as JSONB for flexibility
      op JSONB NOT NULL,                  -- Full Op object
      result JSONB                        -- Full ResultRow object (null if op failed/no result)
    ) PARTITION BY LIST(chain);

    -- ========================================================================
    -- INDEXES FOR BLOCKS
    -- ========================================================================
    
    CREATE UNIQUE INDEX IF NOT EXISTS blocks_chain_height_idx 
      ON blocks(chain, height);
    
    CREATE INDEX IF NOT EXISTS blocks_hash_idx 
      ON blocks(chain, hash);

    -- ========================================================================
    -- INDEXES FOR TRANSACTIONS
    -- ========================================================================
    
    CREATE INDEX IF NOT EXISTS txs_txid_idx 
      ON transactions(chain, txid);
    
    CREATE INDEX IF NOT EXISTS txs_height_idx 
      ON transactions(chain, height DESC);
    
    CREATE INDEX IF NOT EXISTS txs_height_tx_index_idx 
      ON transactions(chain, height, tx_index);
    
    -- GIN index on ops JSONB (similar to golden-axe txs_calls)
    CREATE INDEX IF NOT EXISTS txs_ops_gin_idx 
      ON transactions USING GIN(ops);
    
    -- GIN index on op_return_data if present
    CREATE INDEX IF NOT EXISTS txs_op_return_data_gin_idx 
      ON transactions USING GIN(op_return_data)
      WHERE op_return_data IS NOT NULL;

    -- ========================================================================
    -- INDEXES FOR RESULTS
    -- Similar to golden-axe logs indexes
    -- ========================================================================
    
    -- Primary pattern: Query by contract and function (like logs by address + topic)
    CREATE INDEX IF NOT EXISTS results_contract_func_height_idx 
      ON results(chain, contract, func, height DESC)
      WHERE contract IS NOT NULL AND func IS NOT NULL;
    
    -- Query by contract only
    CREATE INDEX IF NOT EXISTS results_contract_height_idx 
      ON results(chain, contract, height DESC)
      WHERE contract IS NOT NULL;
    
    -- Query by function across all contracts
    CREATE INDEX IF NOT EXISTS results_func_height_idx 
      ON results(chain, func, height DESC)
      WHERE func IS NOT NULL;
    
    -- Query by txid (get all results for a transaction)
    CREATE INDEX IF NOT EXISTS results_txid_idx 
      ON results(chain, txid);
    
    -- Query by height range
    CREATE INDEX IF NOT EXISTS results_height_idx 
      ON results(chain, height DESC);
    
    -- Query by signer (who executed the op)
    CREATE INDEX IF NOT EXISTS results_signer_gin_idx 
      ON results USING GIN(signer);
    
    -- Query by op_type
    CREATE INDEX IF NOT EXISTS results_op_type_idx 
      ON results(chain, op_type, height DESC);
    
    -- Composite for transaction ops lookup (similar to logs by tx_hash)
    CREATE INDEX IF NOT EXISTS results_tx_op_idx 
      ON results(chain, txid, op_index, result_index);
    
    -- GIN on full op JSONB
    CREATE INDEX IF NOT EXISTS results_op_gin_idx 
      ON results USING GIN(op);
    
    -- GIN on result JSONB (where present)
    CREATE INDEX IF NOT EXISTS results_result_gin_idx 
      ON results USING GIN(result)
      WHERE result IS NOT NULL;
  `,
);
