USE bcd_traceability;

ALTER TABLE batch_drafts
    ADD COLUMN registration_chain_id BIGINT UNSIGNED,
    ADD COLUMN registration_tx_hash BINARY(32),
    ADD COLUMN registration_block_number BIGINT UNSIGNED,
    ADD COLUMN registration_block_hash BINARY(32),
    ADD COLUMN registration_log_index INT UNSIGNED,
    ADD COLUMN supplier_wallet VARCHAR(42);
