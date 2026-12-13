-- Rollback de 053_enable_banking.sql
DROP TABLE IF EXISTS bank_connection_accounts;
DROP TABLE IF EXISTS bank_connections;
DROP TABLE IF EXISTS bank_pending_auth;
DROP INDEX IF EXISTS transactions_account_external_idx;
ALTER TABLE transactions DROP COLUMN IF EXISTS external_id;
