USE bcd_traceability;

ALTER TABLE batch_transfers
    ADD COLUMN correction_tx_hash BINARY(32),
    ADD COLUMN correction_block_number BIGINT UNSIGNED,
    ADD COLUMN correction_block_hash BINARY(32),
    ADD COLUMN correction_log_index INT UNSIGNED,
    ADD COLUMN correction_wallet VARCHAR(42),
    ADD COLUMN correction_reason TEXT,
    ADD COLUMN quantity_written_off VARCHAR(78),
    ADD UNIQUE KEY transfer_correction_event (chain_id, correction_tx_hash, correction_log_index);
