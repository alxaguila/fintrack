// ============================================================
// zafyros — Edge Function: bank-api (Enable Banking, PSD2 solo lectura)
// ============================================================
//
// Llamada desde la app con el JWT del usuario (Authorization: Bearer …).
//   GET  ?action=banks                          → bancos de España disponibles
//   POST ?action=connect    {bank, return_url}  → URL de autorización del banco
//   POST ?action=fetch      {uid}               → movimientos + saldo de una cuenta enlazada
//   POST ?action=disconnect {session_id}        → revoca el consentimiento
//
// `fetch` NO escribe movimientos: los devuelve normalizados y la app los pasa
// por el mismo pipeline que un extracto (clasificación, dedup, saldos,
// transferencias). Siempre con cabeceras PSU (usuario presente), para no
// gastar el cupo de 4 consultas/día desatendidas. Sin reintentos ante 429.
//
// Secretos: EB_APP_ID, EB_PRIVATE_KEY, APP_ORIGINS (+ los de serie).
// Despliegue: supabase functions deploy bank-api
// ------------------------------------------------------------
import { createClient } from 'npm:@supabase/supabase-js@2'
import { adminDb, corsHeaders, eb, EbError, env, isAllowedReturnUrl, json, psuHeaders, sleep } from '../_shared/enableBanking.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const authHeader = req.headers.get('Authorization') ?? ''
  const userClient = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  })
  const { data: { user } } = await userClient.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)

  const action = new URL(req.url).searchParams.get('action')
  try {
    if (action === 'banks') return json(await banks())
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {}
    if (action === 'connect') return json(await connect(user.id, body))
    if (action === 'fetch') return json(await fetchAccount(user.id, body, psuHeaders(req)))
    if (action === 'disconnect') return json(await disconnect(user.id, body))
    return json({ error: 'unknown_action' }, 400)
  } catch (e) {
    console.error(e)
    if (e instanceof EbError && e.rateLimited) return json({ error: 'rate_limited', detail: e.message }, 429)
    if (e instanceof EbError && e.timedOut) return json({ error: 'bank_timeout', detail: e.message }, 504)
    if (e instanceof EbError) return json({ error: 'bank_error', detail: e.message }, 502)
    return json({ error: String((e as Error).message ?? e) }, 500)
  }
})

async function banks() {
  const r = await eb<{ aspsps: { name: string; country: string; logo?: string; maximum_consent_validity?: number }[] }>(
    'GET', '/aspsps?country=ES&psu_type=personal',
  )
  return r.aspsps.map((a) => ({
    name: a.name,
    logo: a.logo ?? null,
    maxDays: a.maximum_consent_validity ? Math.floor(a.maximum_consent_validity / 86400) : null,
  }))
}

async function connect(userId: string, { bank, return_url }: { bank?: string; return_url?: string }) {
  if (!bank || typeof bank !== 'string' || bank.length > 200) throw new Error('bank inválido')
  if (!return_url || !isAllowedReturnUrl(return_url)) throw new Error('return_url no permitida')
  const state = crypto.randomUUID()
  const validUntil = new Date(Date.now() + 180 * 86400_000).toISOString()
  const r = await eb<{ url: string }>('POST', '/auth', {
    access: { valid_until: validUntil },
    aspsp: { name: bank, country: 'ES' },
    state,
    redirect_url: `${env('SUPABASE_URL')}/functions/v1/eb-callback`,
    psu_type: 'personal',
  })
  const { error } = await adminDb().from('bank_pending_auth').insert({ state, user_id: userId, bank_name: bank, return_url })
  if (error) throw error
  return { url: r.url }
}

function isoDaysAgo(days: number) {
  return new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10)
}

async function fetchAllTransactions(uid: string, dateFrom: string, psu: Record<string, string>) {
  const out: any[] = []
  let continuation: string | undefined
  for (let page = 0; page < 50; page++) {
    if (page > 0) await sleep(400)
    const qs = new URLSearchParams({ date_from: dateFrom })
    if (continuation) qs.set('continuation_key', continuation)
    const r = await eb<{ transactions: any[]; continuation_key?: string }>(
      'GET', `/accounts/${encodeURIComponent(uid)}/transactions?${qs}`, undefined, psu,
    )
    out.push(...(r.transactions ?? []))
    continuation = r.continuation_key ?? undefined
    if (!continuation) break
  }
  return out
}

// Preferencia de tipo de saldo: contable al cierre → disponible → el primero que haya.
const BALANCE_PREF = ['CLBD', 'ITBD', 'XPCD', 'CLAV', 'ITAV', 'OPBD']

// Traza de diagnóstico (versión de pruebas): cada paso de la sincronización
// queda en eb_sync_log para poder ver dónde se queda un banco lento.
async function trace(sb: ReturnType<typeof adminDb>, logId: number | null, step: string, extra?: unknown) {
  if (logId == null) return
  const { data } = await sb.from('eb_sync_log').select('detail').eq('id', logId).maybeSingle()
  const steps = ((data?.detail as any)?.steps ?? []) as unknown[]
  steps.push({ at: new Date().toISOString(), step, ...(extra ? { extra } : {}) })
  await sb.from('eb_sync_log').update({ detail: { ...(data?.detail as any ?? {}), steps } }).eq('id', logId)
}

async function fetchAccount(userId: string, { uid }: { uid?: string }, psu: Record<string, string>) {
  if (!uid) throw new Error('Falta uid')
  const sb = adminDb()
  const { data: log } = await sb.from('eb_sync_log').insert({ detail: { uid, psu_keys: Object.keys(psu), steps: [] } }).select('id').maybeSingle()
  const logId = (log?.id as number | undefined) ?? null
  try {
    const r = await fetchAccountInner(sb, logId, userId, uid, psu)
    await sb.from('eb_sync_log').update({ finished_at: new Date().toISOString(), ok: true }).eq('id', logId ?? -1)
    return r
  } catch (e) {
    await trace(sb, logId, 'error', String((e as Error).message ?? e).slice(0, 1000))
    await sb.from('eb_sync_log').update({ finished_at: new Date().toISOString(), ok: false }).eq('id', logId ?? -1)
    throw e
  }
}

async function fetchAccountInner(sb: ReturnType<typeof adminDb>, logId: number | null, userId: string, uid: string, psu: Record<string, string>) {
  const { data: acc, error } = await sb
    .from('bank_connection_accounts')
    .select('uid, user_id, last_synced_at, active, bank_connections(valid_until)')
    .eq('uid', uid)
    .maybeSingle()
  if (error) throw error
  if (!acc || acc.user_id !== userId) return { error: 'not_found' }

  const validUntil = (acc as any).bank_connections?.valid_until
  if (validUntil && new Date(validUntil) < new Date()) {
    await sb.from('bank_connection_accounts').update({ active: false }).eq('uid', uid)
    throw new Error('consent_expired')
  }

  // Saldo: una llamada por sincronización.
  let balance: { amount: number; date: string | null; type: string | null } | null = null
  await trace(sb, logId, 'balances:start')
  const b = await eb<{ balances: any[] }>('GET', `/accounts/${encodeURIComponent(uid)}/balances`, undefined, psu)
  await trace(sb, logId, 'balances:done', { n: b.balances?.length ?? 0 })
  if (b.balances?.length) {
    const sorted = [...b.balances].sort((x, y) => {
      const ix = BALANCE_PREF.indexOf(x.balance_type); const iy = BALANCE_PREF.indexOf(y.balance_type)
      return (ix === -1 ? 99 : ix) - (iy === -1 ? 99 : iy)
    })
    const best = sorted[0]
    balance = { amount: Number(best.balance_amount?.amount), date: best.reference_date ?? null, type: best.balance_type ?? null }
    await sb.from('bank_connection_accounts')
      .update({ last_balance: balance.amount, last_balance_date: balance.date ?? new Date().toISOString().slice(0, 10) })
      .eq('uid', uid)
  }

  // Ventana: desde la última sincronización (−7 días de solape) o, la primera
  // vez, 1 año (si el banco lo rechaza, 89 días, salvo que sea por cupo).
  let txs: any[]
  let dateFrom: string
  if (acc.last_synced_at) {
    dateFrom = new Date(new Date(acc.last_synced_at).getTime() - 7 * 86400_000).toISOString().slice(0, 10)
    txs = await fetchAllTransactions(uid, dateFrom, psu)
  } else {
    try {
      dateFrom = isoDaysAgo(365)
      txs = await fetchAllTransactions(uid, dateFrom, psu)
    } catch (e) {
      if (e instanceof EbError && e.rateLimited) throw e
      dateFrom = isoDaysAgo(89)
      txs = await fetchAllTransactions(uid, dateFrom, psu)
    }
  }

  await trace(sb, logId, 'transactions:done', { n: txs.length, dateFrom })
  const transactions = txs
    .filter((t) => !t.status || t.status === 'BOOK')
    .map((t) => {
      const amt = Math.abs(Number(t.transaction_amount?.amount ?? 0))
      const amount = t.credit_debit_indicator === 'DBIT' ? -amt : amt
      const concept = (Array.isArray(t.remittance_information) ? t.remittance_information : [])
        .join(' ').replace(/\s+/g, ' ').trim()
      const counterparty = (amount < 0 ? t.creditor?.name : t.debtor?.name) ?? null
      return {
        external_id: t.entry_reference ?? t.transaction_id ?? null,
        date: t.booking_date ?? t.value_date ?? t.transaction_date ?? null,
        amount,
        concept: concept || counterparty || '',
        counterparty,
        currency: t.transaction_amount?.currency ?? null,
      }
    })
    .filter((t) => t.date)

  return { transactions, balance, date_from: dateFrom, received: txs.length }
}

async function disconnect(userId: string, { session_id }: { session_id?: string }) {
  if (!session_id) throw new Error('Falta session_id')
  const sb = adminDb()
  const { data: conn } = await sb.from('bank_connections').select('user_id').eq('session_id', session_id).maybeSingle()
  if (!conn || conn.user_id !== userId) return { error: 'not_found' }
  try {
    await eb('DELETE', `/sessions/${encodeURIComponent(session_id)}`)
  } catch (e) {
    // Si ya estaba revocada/caducada en el banco, seguimos y la borramos aquí igualmente.
    console.warn('DELETE session', e)
  }
  // Borra la conexión y sus cuentas (cascade). Los movimientos ya importados se quedan.
  const { error } = await sb.from('bank_connections').delete().eq('session_id', session_id)
  if (error) throw error
  return { ok: true }
}
