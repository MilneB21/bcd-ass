USE bcd_traceability;

CREATE TABLE IF NOT EXISTS batch_evidence (
    batch_id VARCHAR(78) NOT NULL,
    document_hash BINARY(32) NOT NULL,
    document_name VARCHAR(255) NOT NULL,
    document_bytes MEDIUMBLOB NOT NULL,
    PRIMARY KEY (batch_id, document_hash),
    FOREIGN KEY (batch_id) REFERENCES batch_drafts (on_chain_batch_id)
);
