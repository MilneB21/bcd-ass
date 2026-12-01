USE bcd_traceability;

ALTER TABLE batch_drafts
    ADD COLUMN record_bytes BLOB,
    ADD COLUMN data_hash BINARY(32),
    ADD CONSTRAINT batch_draft_record_and_hash_together
        CHECK ((record_bytes IS NULL) = (data_hash IS NULL));
