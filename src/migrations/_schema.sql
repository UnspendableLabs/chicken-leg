\restrict EwD6baBSoGDOjcMVdhSEMtLifBEwagsr5tIt3Jk1P944dfPFsVmwLtGqddQvUJG

CREATE TABLE public.blocks (
    chain text NOT NULL,
    height bigint NOT NULL,
    hash text NOT NULL
)
PARTITION BY LIST (chain);

CREATE TABLE public.effect_sql_migrations (
    migration_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    name text NOT NULL
);

CREATE TABLE public.results (
    chain text NOT NULL,
    height bigint NOT NULL,
    tx_index integer NOT NULL,
    txid text NOT NULL,
    op_index integer NOT NULL,
    result_index integer NOT NULL,
    previous_output text NOT NULL,
    input_index integer NOT NULL,
    signer text NOT NULL,
    op_type text NOT NULL,
    gas_limit integer,
    contract text,
    expr text,
    name text,
    bytes bytea,
    func text,
    gas_used integer,
    value text,
    ok jsonb,
    err text,
    sig_hash text
)
PARTITION BY LIST (chain);

CREATE TABLE public.transactions (
    chain text NOT NULL,
    txid text NOT NULL,
    height bigint NOT NULL,
    tx_index integer NOT NULL
)
PARTITION BY LIST (chain);

ALTER TABLE ONLY public.effect_sql_migrations
    ADD CONSTRAINT effect_sql_migrations_pkey PRIMARY KEY (migration_id);

CREATE UNIQUE INDEX blocks_chain_height_idx ON ONLY public.blocks USING btree (chain, height);

CREATE INDEX blocks_hash_idx ON ONLY public.blocks USING btree (chain, hash);

CREATE INDEX results_contract_func_height_idx ON ONLY public.results USING btree (chain, contract, func, height DESC) WHERE ((contract IS NOT NULL) AND (func IS NOT NULL));

CREATE INDEX results_contract_height_idx ON ONLY public.results USING btree (chain, contract, height DESC) WHERE (contract IS NOT NULL);

CREATE INDEX results_func_height_idx ON ONLY public.results USING btree (chain, func, height DESC) WHERE (func IS NOT NULL);

CREATE INDEX results_height_idx ON ONLY public.results USING btree (chain, height DESC);

CREATE INDEX results_ok_gin_idx ON ONLY public.results USING gin (ok) WHERE (ok IS NOT NULL);

CREATE INDEX results_op_type_idx ON ONLY public.results USING btree (chain, op_type, height DESC);

CREATE INDEX results_sig_hash_contract_idx ON ONLY public.results USING btree (chain, sig_hash, contract, height DESC) WHERE ((sig_hash IS NOT NULL) AND (contract IS NOT NULL));

CREATE INDEX results_sig_hash_height_idx ON ONLY public.results USING btree (chain, sig_hash, height DESC) WHERE (sig_hash IS NOT NULL);

CREATE INDEX results_tx_op_idx ON ONLY public.results USING btree (chain, txid, op_index, result_index);

CREATE INDEX results_txid_idx ON ONLY public.results USING btree (chain, txid);

CREATE INDEX txs_height_idx ON ONLY public.transactions USING btree (chain, height DESC);

CREATE INDEX txs_height_tx_index_idx ON ONLY public.transactions USING btree (chain, height, tx_index);

CREATE INDEX txs_txid_idx ON ONLY public.transactions USING btree (chain, txid);

\unrestrict EwD6baBSoGDOjcMVdhSEMtLifBEwagsr5tIt3Jk1P944dfPFsVmwLtGqddQvUJG

\restrict lDt7bDlPIp71wVr3fWdV76gciFbx1EgbrQ4wlNTj1s3H5hX61MFxa6dGeYfvsKc

INSERT INTO public.effect_sql_migrations (migration_id, created_at, name) VALUES (1, '2026-02-11 09:42:01.096234-05', 'initial_schema');
INSERT INTO public.effect_sql_migrations (migration_id, created_at, name) VALUES (2, '2026-02-11 09:42:01.096234-05', 'add_sig_hash');

\unrestrict lDt7bDlPIp71wVr3fWdV76gciFbx1EgbrQ4wlNTj1s3H5hX61MFxa6dGeYfvsKc