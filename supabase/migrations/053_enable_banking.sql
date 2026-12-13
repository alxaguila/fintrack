-- ============================================================
-- zafyros — Migración 053: conexión bancaria vía Enable Banking (PSD2, solo lectura AIS)
-- Ejecutar en el SQL Editor de Supabase (después de 001–052)
-- ============================================================
--
-- ESTADO: PRUEBA. De momento solo está aplicada en el Supabase de pruebas
-- (eb-prototipo), NO en producción. Las Edge Functions `bank-api` y
-- `bank-callback` escriben con service role; el usuario solo lee lo suyo y
-- enlaza cada cuenta del banco con una cuenta de zafyros.
--
-- Dedup: se guarda `transactions.external_id` (entry_reference / transaction_id
-- del banco) además del `dedup_hash` de siempre. El hash sigue siendo el mismo
-- que en la importación por fichero, así que un movimiento ya importado por
-- CSV/XLSX no se duplica al sincronizar (y viceversa).
-- ------------------------------------------------------------

-- 1) Autorizaciones en curso (state → usuario). Se borran al volver del banco.
CREATE TABLE IF NOT EXISTS bank_pending_auth (
  state       TEXT        PRIMARY KEY,
  user_id     UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bank_name   TEXT        NOT NULL,
  country     TEXT        NOT NULL DEFAULT 'ES',
  return_url  TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2) Sesiones (consentimientos) autorizadas por banco.
CREATE TABLE IF NOT EXISTS bank_connections (
  session_id   TEXT        PRIMARY KEY,
  user_id      UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bank_name    TEXT        NOT NULL,
  country      TEXT        NOT NULL DEFAULT 'ES',
  valid_until  TIMESTAMPTZ,
  status       TEXT        NOT NULL DEFAULT 'AUTHORIZED',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bank_connections_user_idx ON bank_connections(user_id);

-- 3) Cuentas del banco dentro de cada sesión, enlazables a una cuenta de zafyros.
CREATE TABLE IF NOT EXISTS bank_connection_accounts (
  uid                  TEXT        PRIMARY KEY,
  session_id           TEXT        NOT NULL REFERENCES bank_connections(session_id) ON DELETE CASCADE,
  user_id              UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id           UUID        REFERENCES accounts(id) ON DELETE SET NULL,
  iban                 TEXT,
  name                 TEXT,
  currency             TEXT,
  identification_hash  TEXT,
  active               BOOLEAN     NOT NULL DEFAULT TRUE,
  last_synced_at       TIMESTAMPTZ,
  last_balance         NUMERIC(14,2),
  last_balance_date    DATE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bank_connection_accounts_user_idx ON bank_connection_accounts(user_id);
CREATE INDEX IF NOT EXISTS bank_connection_accounts_account_idx ON bank_connection_accounts(account_id);

-- 4) Id del movimiento en el banco (no único a nivel BD: el upsert del import
--    resuelve conflictos por dedup_hash; la app descarta antes los external_id
--    ya vistos en la cuenta).
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS external_id TEXT
  CHECK (external_id IS NULL OR char_length(external_id) <= 200);
CREATE INDEX IF NOT EXISTS transactions_account_external_idx
  ON transactions(account_id, external_id) WHERE external_id IS NOT NULL;

-- 5) RLS
ALTER TABLE bank_pending_auth        ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_connections         ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_connection_accounts ENABLE ROW LEVEL SECURITY;
-- bank_pending_auth: sin políticas → solo service role.

DROP POLICY IF EXISTS "own_bank_connections_select" ON bank_connections;
CREATE POLICY "own_bank_connections_select" ON bank_connections
  FOR SELECT USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "own_bank_connection_accounts_select" ON bank_connection_accounts;
CREATE POLICY "own_bank_connection_accounts_select" ON bank_connection_accounts
  FOR SELECT USING (user_id = (SELECT auth.uid()));

-- El usuario solo puede enlazar/desenlazar (account_id) y marcar la última
-- sincronización; la cuenta enlazada tiene que ser suya.
DROP POLICY IF EXISTS "own_bank_connection_accounts_update" ON bank_connection_accounts;
CREATE POLICY "own_bank_connection_accounts_update" ON bank_connection_accounts
  FOR UPDATE USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (
      account_id IS NULL
      OR account_id IN (
        SELECT a.id FROM accounts a
        JOIN financial_profiles fp ON fp.id = a.profile_id
        WHERE fp.user_id = (SELECT auth.uid())
      )
    )
  );

REVOKE UPDATE ON bank_connection_accounts FROM authenticated, anon;
GRANT UPDATE (account_id, last_synced_at) ON bank_connection_accounts TO authenticated;
REVOKE ALL ON bank_pending_auth FROM authenticated, anon;
REVOKE INSERT, DELETE ON bank_connections, bank_connection_accounts FROM authenticated, anon;
