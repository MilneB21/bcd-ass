USE bcd_traceability;

ALTER TABLE batch_transfers
    ADD COLUMN quantity_reported VARCHAR(78),
    ADD COLUMN quantity_accepted VARCHAR(78),
    ADD COLUMN receipt_tx_hash BINARY(32),
    ADD COLUMN receipt_block_number BIGINT UNSIGNED,
    ADD COLUMN receipt_block_hash BINARY(32),
    ADD COLUMN receipt_log_index INT UNSIGNED,
    ADD UNIQUE KEY transfer_receipt_event (chain_id, receipt_tx_hash, receipt_log_index);
