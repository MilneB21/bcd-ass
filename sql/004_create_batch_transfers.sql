USE bcd_traceability;

CREATE TABLE IF NOT EXISTS batch_transfers (
    chain_id BIGINT UNSIGNED NOT NULL,
    ledger_wallet VARCHAR(42) NOT NULL,
    transfer_id VARCHAR(78) NOT NULL,
    batch_id VARCHAR(78) NOT NULL,
    sender_wallet VARCHAR(42) NOT NULL,
    receiver_wallet VARCHAR(42) NOT NULL,
    transporter_wallet VARCHAR(42) NOT NULL,
    quantity_sent VARCHAR(78) NOT NULL,
    unit VARCHAR(16) NOT NULL,
    expected_by BIGINT UNSIGNED NOT NULL,
    document_hash BINARY(32) NOT NULL,
    custody_status ENUM('InTransit', 'Received', 'Disputed', 'Resolved') NOT NULL DEFAULT 'InTransit',
    dispatch_tx_hash BINARY(32) NOT NULL,
    dispatch_block_number BIGINT UNSIGNED NOT NULL,
    dispatch_block_hash BINARY(32) NOT NULL,
    dispatch_log_index INT UNSIGNED NOT NULL,
    PRIMARY KEY (chain_id, ledger_wallet, transfer_id),
    UNIQUE KEY dispatch_event (chain_id, dispatch_tx_hash, dispatch_log_index),
    FOREIGN KEY (batch_id) REFERENCES batch_drafts (on_chain_batch_id)
);
