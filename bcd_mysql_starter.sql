CREATE DATABASE IF NOT EXISTS bcd_traceability CHARACTER SET utf8mb4;
USE bcd_traceability;

CREATE TABLE IF NOT EXISTS organisations (
    organisation_id VARCHAR(32) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    organisation_type ENUM('SUPPLIER', 'DISTRIBUTION_CENTRE', 'RESTAURANT') NOT NULL
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS batches (
    batch_id VARCHAR(32) PRIMARY KEY,
    supplier_id VARCHAR(32) NOT NULL,
    product_name VARCHAR(120) NOT NULL,
    quantity_g INT UNSIGNED NOT NULL CHECK (quantity_g > 0),
    FOREIGN KEY (supplier_id) REFERENCES organisations (organisation_id)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS shipments (
    shipment_id VARCHAR(32) PRIMARY KEY,
    batch_id VARCHAR(32) NOT NULL,
    sender_id VARCHAR(32) NOT NULL,
    recipient_id VARCHAR(32) NOT NULL,
    planned_quantity_g INT UNSIGNED NOT NULL CHECK (planned_quantity_g > 0),
    dispatched_quantity_g INT UNSIGNED,
    received_quantity_g INT UNSIGNED,
    expected_arrival_at DATETIME COMMENT 'UTC',
    status ENUM('PLANNED', 'DISPATCHED', 'RECEIVED', 'DISPUTED') NOT NULL DEFAULT 'PLANNED',
    UNIQUE KEY shipment_batch (shipment_id, batch_id),
    FOREIGN KEY (batch_id) REFERENCES batches (batch_id),
    FOREIGN KEY (sender_id) REFERENCES organisations (organisation_id),
    FOREIGN KEY (recipient_id) REFERENCES organisations (organisation_id),
    CHECK (sender_id <> recipient_id)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS blockchain_events (
    chain_id BIGINT UNSIGNED NOT NULL,
    tx_hash BINARY(32) NOT NULL,
    log_index INT UNSIGNED NOT NULL,
    event_type ENUM('BatchRegistered', 'ShipmentDispatched', 'ShipmentReceiptRecorded') NOT NULL,
    batch_id VARCHAR(32) NOT NULL,
    shipment_id VARCHAR(32),
    quantity_g INT UNSIGNED,
    PRIMARY KEY (chain_id, tx_hash, log_index),
    FOREIGN KEY (batch_id) REFERENCES batches (batch_id),
    FOREIGN KEY (shipment_id, batch_id) REFERENCES shipments (shipment_id, batch_id),
    CHECK (
        (event_type = 'BatchRegistered' AND shipment_id IS NULL)
        OR (event_type <> 'BatchRegistered' AND shipment_id IS NOT NULL AND quantity_g IS NOT NULL)
    )
) ENGINE = InnoDB;

CREATE OR REPLACE SQL SECURITY INVOKER VIEW shipment_reconciliation AS
SELECT shipment_id,
       batch_id,
       sender_id,
       recipient_id,
       planned_quantity_g,
       dispatched_quantity_g,
       received_quantity_g,
       CAST(received_quantity_g AS SIGNED) - CAST(dispatched_quantity_g AS SIGNED) AS variance_g,
       CASE
           WHEN status = 'RECEIVED' AND received_quantity_g = dispatched_quantity_g
           THEN received_quantity_g
       END AS accepted_quantity_g,
       expected_arrival_at,
       status,
       CASE WHEN status = 'DISPATCHED' AND expected_arrival_at < UTC_TIMESTAMP()
            THEN 1 ELSE 0 END AS is_overdue
FROM shipments;

CREATE OR REPLACE SQL SECURITY INVOKER VIEW restaurant_batch_receipts AS
SELECT s.batch_id,
       b.product_name,
       b.supplier_id,
       supplier.name AS supplier_name,
       s.shipment_id,
       s.recipient_id AS restaurant_id,
       restaurant.name AS restaurant_name,
       s.status,
       s.received_quantity_g,
       s.accepted_quantity_g,
       e.chain_id,
       CONCAT('0x', LOWER(HEX(e.tx_hash))) AS tx_hash,
       e.log_index
FROM shipment_reconciliation AS s
JOIN batches AS b ON b.batch_id = s.batch_id
JOIN organisations AS supplier ON supplier.organisation_id = b.supplier_id
JOIN organisations AS restaurant ON restaurant.organisation_id = s.recipient_id
    AND restaurant.organisation_type = 'RESTAURANT'
JOIN blockchain_events AS e ON e.shipment_id = s.shipment_id
    AND e.batch_id = s.batch_id
    AND e.event_type = 'ShipmentReceiptRecorded'
    AND e.quantity_g = s.received_quantity_g
WHERE s.status IN ('RECEIVED', 'DISPUTED');

START TRANSACTION;

INSERT INTO organisations (organisation_id, name, organisation_type) VALUES
    ('SUP-001', 'Demo Poultry Supplier', 'SUPPLIER'),
    ('DC-001', 'Demo Distribution Centre', 'DISTRIBUTION_CENTRE'),
    ('RES-001', 'Demo Restaurant', 'RESTAURANT')
ON DUPLICATE KEY UPDATE organisation_id = organisations.organisation_id;

INSERT INTO batches (batch_id, supplier_id, product_name, quantity_g) VALUES
    ('CH-001', 'SUP-001', 'Frozen chicken', 100000)
ON DUPLICATE KEY UPDATE batch_id = batches.batch_id;

INSERT INTO shipments (shipment_id, batch_id, sender_id, recipient_id, planned_quantity_g) VALUES
    ('SHP-001', 'CH-001', 'SUP-001', 'DC-001', 100000),
    ('SHP-002', 'CH-001', 'DC-001', 'RES-001', 40000)
ON DUPLICATE KEY UPDATE shipment_id = shipments.shipment_id;

COMMIT;

SELECT s.shipment_id, s.batch_id, s.sender_id, s.recipient_id, s.planned_quantity_g, s.status,
       EXISTS (
           SELECT 1 FROM blockchain_events AS e
           WHERE e.batch_id = s.batch_id AND e.event_type = 'BatchRegistered'
       ) AS batch_registered
FROM shipments AS s
WHERE s.batch_id = 'CH-001'
ORDER BY s.shipment_id;
