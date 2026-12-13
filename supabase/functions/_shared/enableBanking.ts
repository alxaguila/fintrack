// Cliente mínimo de la API de Enable Banking (PSD2 AIS, solo lectura).
// Secretos: EB_APP_ID, EB_PRIVATE_KEY (PKCS#8), y los de serie SUPABASE_URL,
// SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
import { importPKCS8, SignJWT } from 'npm:jose@5'
import { createClient } from 'npm:@supabase/supabase-js@2'

const EB_BASE = 'https://api.enablebanking.com'
const EB_TIMEOUT_MS = 60_000

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export function env(name: string): string {
  const v = Deno.env.get(name)
  if (!v) throw new Error(`Falta el secreto ${name}`)
  return v
}

export function adminDb() {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  })
}

let cachedKey: CryptoKey | null = null
async function privateKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey
  const pem = env('EB_PRIVATE_KEY').replace(/\\n/g, '\n').trim()
  if (!pem.includes('BEGIN PRIVATE KEY')) {
    throw new Error('EB_PRIVATE_KEY debe ser PKCS#8 ("BEGIN PRIVATE KEY").')
  }
  cachedKey = await importPKCS8(pem, 'RS256')
  return cachedKey
}

async function token(): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  return await new SignJWT({})
    .setProtectedHeader({ typ: 'JWT', alg: 'RS256', kid: env('EB_APP_ID') })
    .setIssuer('enablebanking.com')
    .setAudience('api.enablebanking.com')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(await privateKey())
}

export class EbError extends Error {
  constructor(message: string, public status: number, public body: string) { super(message) }
  get rateLimited() { return this.status === 429 || this.body.includes('ASPSP_RATE_LIMIT_EXCEEDED') }
  get timedOut() { return this.body === 'bank_timeout' }
}

export async function eb<T = any>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  // Límite por llamada: algunos bancos tardan mucho o no responden. Mejor un
  // error claro que dejar la sincronización colgada hasta que corte la función.
  let res: Response
  let text: string
  try {
    res = await fetch(EB_BASE + path, {
      method,
      headers: {
        ...(extraHeaders ?? {}),
        Authorization: `Bearer ${await token()}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(EB_TIMEOUT_MS),
    })
    text = await res.text()
  } catch (e) {
    if ((e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError') {
      throw new EbError(`Enable Banking ${method} ${path} → timeout`, 504, 'bank_timeout')
    }
    throw e
  }
  if (!res.ok) throw new EbError(`Enable Banking ${method} ${path} → ${res.status}: ${text}`, res.status, text)
  return text ? JSON.parse(text) : ({} as T)
}

// Cabeceras de "usuario presente" (PSD2): con ellas el banco no cuenta la
// consulta dentro del cupo de accesos desatendidos (4/día por cuenta).
export function psuHeaders(req: Request): Record<string, string> {
  const h: Record<string, string> = {}
  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim()
  if (ip) h['Psu-Ip-Address'] = ip
  const ua = req.headers.get('user-agent')
  if (ua) h['Psu-User-Agent'] = ua
  const lang = req.headers.get('accept-language')
  if (lang) h['Psu-Accept-language'] = lang
  return h
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Orígenes a los que se puede volver tras autorizar en el banco (secreto APP_ORIGINS, separados por comas). */
export function isAllowedReturnUrl(url: string): boolean {
  try {
    const origin = new URL(url).origin
    const allowed = (Deno.env.get('APP_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    return allowed.includes(origin)
  } catch {
    return false
  }
}
