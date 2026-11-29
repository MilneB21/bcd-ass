USE bcd_traceability;

CREATE TABLE IF NOT EXISTS batch_drafts (
    lot_code VARCHAR(64) PRIMARY KEY,
    on_chain_batch_id VARCHAR(78) UNIQUE,
    product_id BIGINT UNSIGNED NOT NULL,
    quantity BIGINT UNSIGNED NOT NULL CHECK (quantity > 0),
    unit VARCHAR(16) NOT NULL,
    submission_status ENUM('pending', 'confirmed', 'failed')
        NOT NULL DEFAULT 'pending'
);
