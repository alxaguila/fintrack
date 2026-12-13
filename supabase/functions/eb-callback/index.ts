// ============================================================
// zafyros — Edge Function: eb-callback (Enable Banking)
// ============================================================
// Se llama eb-callback (no bank-callback) porque esa es la Redirect URL ya
// registrada en la app de Enable Banking del prototipo.
// Redirect URL registrada en Enable Banking (?code=…&state=…). Sin JWT: el
// `state` (de un solo uso) identifica al usuario y la URL de vuelta.
// Despliegue: supabase functions deploy eb-callback --no-verify-jwt
// ------------------------------------------------------------
import { adminDb, eb } from '../_shared/enableBanking.ts'

function back(returnUrl: string | null, params: Record<string, string>) {
  if (!returnUrl) {
    return new Response(params.bank_error ?? 'OK', { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
  const u = new URL(returnUrl)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return Response.redirect(u.toString(), 302)
}

Deno.serve(async (req) => {
  const p = new URL(req.url).searchParams
  const code = p.get('code')
  const state = p.get('state')
  if (!state) return back(null, { bank_error: 'missing_state' })

  const sb = adminDb()
  const { data: pending } = await sb.from('bank_pending_auth').select('*').eq('state', state).maybeSingle()
  if (!pending) return back(null, { bank_error: 'unknown_state' })
  await sb.from('bank_pending_auth').delete().eq('state', state)

  if (p.get('error')) return back(pending.return_url, { bank_error: p.get('error') ?? 'bank_error' })
  if (!code) return back(pending.return_url, { bank_error: 'missing_code' })

  try {
    const s = await eb<any>('POST', '/sessions', { code })
    const bankName = s.aspsp?.name ?? pending.bank_name
    const { error: connErr } = await sb.from('bank_connections').upsert({
      session_id: s.session_id,
      user_id: pending.user_id,
      bank_name: bankName,
      country: s.aspsp?.country ?? pending.country,
      valid_until: s.access?.valid_until ?? null,
    })
    if (connErr) throw connErr

    for (const a of s.accounts ?? []) {
      // Reconexión del mismo banco: la cuenta vuelve con otro uid. Heredamos el
      // enlace con la cuenta de zafyros y la última sincronización de la anterior.
      let inherited: { account_id: string | null; last_synced_at: string | null } | null = null
      if (a.identification_hash) {
        const { data: prev } = await sb.from('bank_connection_accounts')
          .select('uid, account_id, last_synced_at')
          .eq('user_id', pending.user_id)
          .eq('identification_hash', a.identification_hash)
          .neq('uid', a.uid)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (prev) {
          inherited = { account_id: prev.account_id, last_synced_at: prev.last_synced_at }
          await sb.from('bank_connection_accounts').update({ active: false, account_id: null })
            .eq('user_id', pending.user_id).eq('identification_hash', a.identification_hash).neq('uid', a.uid)
        }
      }
      const { error: accErr } = await sb.from('bank_connection_accounts').upsert({
        uid: a.uid,
        session_id: s.session_id,
        user_id: pending.user_id,
        iban: a.account_id?.iban ?? null,
        name: a.name ?? a.product ?? null,
        currency: a.currency ?? null,
        identification_hash: a.identification_hash ?? null,
        active: true,
        ...(inherited ?? {}),
      })
      if (accErr) throw accErr
    }
    return back(pending.return_url, { bank_connected: String((s.accounts ?? []).length) })
  } catch (e) {
    console.error(e)
    return back(pending.return_url, { bank_error: 'session_failed' })
  }
})
