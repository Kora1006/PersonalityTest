-- Existing installations: first inspect the production column.
-- SHOW COLUMNS FROM `assessments` LIKE 'dominant_type';
-- Run this migration when the old definition is VARCHAR(1).
-- Preserves existing single-type results while supporting DI, SC, etc.
ALTER TABLE `assessments`
  MODIFY COLUMN `dominant_type` VARCHAR(10) NOT NULL;
