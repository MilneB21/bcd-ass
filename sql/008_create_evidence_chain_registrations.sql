USE bcd_traceability;

-- Member 4: blockchain-verified commitments to evidence already stored in
-- batch_evidence. Keep the original bytes off chain; only successful receipts
-- become confirmed rows here.
CREATE TABLE IF NOT EXISTS batch_evidence_chain_registrations (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    batch_id VARCHAR(78) NOT NULL,
    document_hash BINARY(32) NOT NULL,
    record_kind ENUM('Document', 'QualityCheck') NOT NULL,
    record_id VARCHAR(78) NOT NULL,
    record_type VARCHAR(128) NOT NULL,
    chain_id BIGINT UNSIGNED NOT NULL,
    contract_wallet CHAR(42) NOT NULL,
    registered_by_wallet CHAR(42) NOT NULL,
    tx_hash BINARY(32) NOT NULL,
    block_number BIGINT UNSIGNED NOT NULL,
    log_index INT UNSIGNED NOT NULL,
    UNIQUE KEY uq_evidence_record (chain_id, contract_wallet, record_kind, record_id),
    UNIQUE KEY uq_evidence_tx_log (chain_id, contract_wallet, tx_hash, log_index),
    KEY idx_evidence_batch (batch_id),
    CONSTRAINT fk_registered_evidence
        FOREIGN KEY (batch_id, document_hash) REFERENCES batch_evidence(batch_id, document_hash)
);
