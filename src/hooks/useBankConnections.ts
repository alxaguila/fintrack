import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { useProcessRows, useConfirmImport, EXTERNAL_ID_COLUMN } from '@/hooks/useImport'
import type {
  Account, BankConnection, BankConnectionAccount, BankFormat, Category, CategoryGroup,
  DictionaryRule, KeywordRule, Merchant,
} from '@/lib/database.types'

// ── Conexión bancaria vía Enable Banking (PSD2, solo lectura) ────────────────
// Las Edge Functions `bank-api` y `eb-callback` hablan con Enable Banking; la
// app trae los movimientos y los pasa por el MISMO pipeline que un extracto
// (useProcessRows + useConfirmImport): clasificación, dedup, saldo calculado,
// transferencias entre cuentas y gates de plan.

export type BankConnectionWithAccounts = BankConnection & { accounts: BankConnectionAccount[] }

export interface EbBank { name: string; logo: string | null; maxDays: number | null }

/** Error de la función con el código que devuelve (`rate_limited`, `consent_expired`…). */
export class BankApiError extends Error {
  constructor(public code: string, public detail?: string) { super(code) }
}

async function callBankApi<T>(action: string, body?: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(`bank-api?action=${action}`, {
    method: body === undefined ? 'GET' : 'POST',
    body: body as Record<string, unknown> | undefined,
  })
  if (error) {
    let code = 'unknown'
    let detail: string | undefined
    if (error instanceof FunctionsHttpError) {
      try {
        const payload = await error.context.json()
        code = payload?.error ?? code
        detail = payload?.detail
      } catch { /* respuesta sin JSON */ }
    }
    throw new BankApiError(code, detail)
  }
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: string }).error) {
    throw new BankApiError((data as { error: string }).error)
  }
  return data as T
}

export function useBankConnections() {
  return useQuery({
    queryKey: ['bank_connections'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bank_connections')
        .select('*, accounts:bank_connection_accounts(*)')
        .order('created_at', { ascending: true })
        .returns<BankConnectionWithAccounts[]>()
      if (error) throw error
      return (data ?? []).map(c => ({
        ...c,
        accounts: [...(c.accounts ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)),
      }))
    },
  })
}

/** Todas las cuentas de zafyros del usuario (de todos sus perfiles), para enlazarlas. */
export function useAllUserAccounts() {
  return useQuery({
    queryKey: ['accounts', 'all_profiles'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('accounts')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
      if (error) throw error
      return data as Account[]
    },
  })
}

export function useEbBanks(enabled: boolean) {
  return useQuery({
    queryKey: ['eb_banks'],
    enabled,
    staleTime: 1000 * 60 * 60,
    queryFn: () => callBankApi<EbBank[]>('banks'),
  })
}

export function useConnectBank() {
  return useMutation({
    mutationFn: async ({ bank, returnUrl }: { bank: string; returnUrl: string }) => {
      const { url } = await callBankApi<{ url: string }>('connect', { bank, return_url: returnUrl })
      window.location.href = url
    },
  })
}

export function useLinkBankAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ uid, accountId }: { uid: string; accountId: string | null }) => {
      const { error } = await supabase
        .from('bank_connection_accounts')
        .update({ account_id: accountId })
        .eq('uid', uid)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bank_connections'] }),
  })
}

export function useDisconnectBank() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (sessionId: string) => {
      await callBankApi('disconnect', { session_id: sessionId })
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bank_connections'] }),
  })
}

interface FetchedTx {
  external_id: string | null
  date: string
  amount: number
  concept: string
  counterparty: string | null
}

interface FetchResult {
  transactions: FetchedTx[]
  balance: { amount: number; date: string | null } | null
  received: number
}

// Formato sintético: las filas del banco llegan ya normalizadas (fecha ISO,
// importe con signo y punto decimal), así que el parser no tiene que adivinar.
const BANK_FORMAT: BankFormat = {
  id: 'enable-banking',
  user_id: '',
  name: 'Enable Banking',
  entity: '',
  file_format: 'csv',
  delimiter: ',',
  encoding: 'utf-8',
  skip_rows: 0,
  date_column: 'date',
  date_format: 'yyyy-MM-dd',
  time_column: null,
  concept_column: 'concept',
  amount_column: 'amount',
  balance_column: null,
  sign_convention: 'signed',
  type_column: null,
  debit_marker: null,
  debit_column: null,
  credit_column: null,
  state_column: null,
  tax_column: null,
  fee_column: null,
  created_at: '',
  updated_at: '',
}

export interface ClassificationContext {
  rules: KeywordRule[]
  categories: Category[]
  groups: CategoryGroup[]
  communityMap: Map<string, string>
  dictionaryRules: DictionaryRule[]
  merchants: Merchant[]
}

export interface SyncResult {
  received: number
  imported: number
  skipped: number
  trimmedByPlan: number
}

/**
 * Sincroniza una cuenta del banco ya enlazada con una cuenta de zafyros:
 * trae movimientos (con cabeceras de usuario presente) y los importa como si
 * fuesen un extracto.
 */
export function useSyncBankAccount() {
  const qc = useQueryClient()
  const processRows = useProcessRows()
  const confirmImport = useConfirmImport()

  return useMutation({
    mutationFn: async ({ bankAccount, account, bankName, ctx }: {
      bankAccount: BankConnectionAccount
      account: Account
      bankName: string
      ctx: ClassificationContext
    }): Promise<SyncResult> => {
      const res = await callBankApi<FetchResult>('fetch', { uid: bankAccount.uid })

      const rows: Record<string, string>[] = res.transactions.map(t => ({
        date: t.date,
        concept: t.concept,
        amount: t.amount.toFixed(2),
        [EXTERNAL_ID_COLUMN]: t.external_id ?? '',
      }))

      const processed = await processRows(rows, {
        accountId: account.id,
        profileId: account.profile_id,
        bankFormat: BANK_FORMAT,
        accountType: account.type,
        ...ctx,
      })

      // Primer volcado en una cuenta vacía: el saldo del banco ancla el saldo
      // calculado (igual que el saldo que se pide en el 1er import sin columna).
      const { count } = await supabase
        .from('transactions')
        .select('*', { count: 'exact', head: true })
        .eq('account_id', account.id)
      const manualBalance = (count ?? 0) === 0 && res.balance && Number.isFinite(res.balance.amount)
        ? { balance: res.balance.amount, date: res.balance.date ?? new Date().toISOString().slice(0, 10) }
        : null

      let imported = 0, skipped = processed.length, trimmedByPlan = 0
      if (processed.length > 0) {
        const r = await confirmImport.mutateAsync({
          rows: processed,
          accountId: account.id,
          accountType: account.type,
          profileId: account.profile_id,
          bankFormatId: null,
          filename: `Enable Banking · ${bankName}`,
          hasBalanceColumn: false,
          manualBalance,
        })
        imported = r.imported
        skipped = r.skipped
        trimmedByPlan = r.trimmedByPlan ?? 0
      }

      // Marca la sincronización solo cuando la importación ha ido bien: la
      // siguiente pedirá desde aquí (con 7 días de solape).
      await supabase
        .from('bank_connection_accounts')
        .update({ last_synced_at: new Date().toISOString() })
        .eq('uid', bankAccount.uid)

      return { received: res.received, imported, skipped, trimmedByPlan }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['bank_connections'] }),
  })
}
