import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { Landmark, RefreshCw, Plus, Unplug, Search, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { toast } from '@/hooks/useToast'
import { formatCurrency } from '@/lib/utils'
import { getAppUrl } from '@/lib/appUrl'
import { useProfiles } from '@/hooks/useProfiles'
import { useProfile } from '@/contexts/ProfileContext'
import { useCreateAccount } from '@/hooks/useAccounts'
import { useQueryClient } from '@tanstack/react-query'
import { useKeywordRules } from '@/hooks/useKeywordRules'
import { useCommunityRuleMap } from '@/hooks/useCommunityRules'
import { useDictionaryRules } from '@/hooks/useDictionaryRules'
import { useMerchants } from '@/hooks/useMerchants'
import { useCategories, useCategoryGroups } from '@/hooks/useCategories'
import {
  useBankConnections, useAllUserAccounts, useEbBanks, useConnectBank, useLinkBankAccount,
  useDisconnectBank, useSyncBankAccount, BankApiError,
  type BankConnectionWithAccounts,
} from '@/hooks/useBankConnections'
import { PlanLimitError } from '@/lib/plan'
import type { Account, BankConnectionAccount } from '@/lib/database.types'

const UNLINKED = '__none__'
const CREATE_NEW = '__create__'
// Color por defecto de una cuenta creada desde aquí (teal de la paleta de cuentas).
const NEW_ACCOUNT_COLOR = '#5eead4'

export default function BankConnections() {
  const { t, i18n } = useTranslation('banking')
  const [params, setParams] = useSearchParams()
  const { data: connections = [], isLoading } = useBankConnections()
  const { data: accounts = [] } = useAllUserAccounts()
  const { data: profiles = [] } = useProfiles()
  const { data: rules = [] } = useKeywordRules()
  const { data: communityMap = new Map<string, string>() } = useCommunityRuleMap()
  const { data: dictionaryRules = [] } = useDictionaryRules()
  const { data: merchants = [] } = useMerchants()
  const { data: categories = [] } = useCategories()
  const { data: groups = [] } = useCategoryGroups()
  const link = useLinkBankAccount()
  const disconnect = useDisconnectBank()
  const sync = useSyncBankAccount()
  const createAccount = useCreateAccount()
  const qc = useQueryClient()
  const { activeProfile } = useProfile()

  const [pickerOpen, setPickerOpen] = useState(false)
  const [syncingUid, setSyncingUid] = useState<string | null>(null)
  const [confirmDisconnect, setConfirmDisconnect] = useState<BankConnectionWithAccounts | null>(null)

  // Vuelta desde el banco: ?bank_connected=N o ?bank_error=código
  useEffect(() => {
    const connected = params.get('bank_connected')
    const error = params.get('bank_error')
    if (connected == null && error == null) return
    if (connected != null) toast({ title: t('toast.connected', { count: Number(connected) || 0 }) })
    if (error != null) toast({ title: t('toast.connect_failed'), description: error, variant: 'destructive' })
    const next = new URLSearchParams(params)
    next.delete('bank_connected'); next.delete('bank_error')
    setParams(next, { replace: true })
  }, [params, setParams, t])

  const profileName = useMemo(() => new Map(profiles.map(p => [p.id, p.name])), [profiles])
  const accountById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'medium' }),
    [i18n.language],
  )
  const dateTimeFmt = useMemo(
    () => new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  )

  /** Crea una cuenta corriente de zafyros con los datos del banco y la enlaza. */
  async function createAndLink(conn: BankConnectionWithAccounts, ba: BankConnectionAccount) {
    if (!activeProfile) return
    const iban = ba.iban?.replace(/\s+/g, '') ?? null
    try {
      const created = await createAccount.mutateAsync({
        profile_id: activeProfile.id,
        entity: conn.bank_name.slice(0, 30),
        type: 'cuenta_corriente',
        name: (ba.name?.trim() || conn.bank_name).slice(0, 30),
        color: NEW_ACCOUNT_COLOR,
        logo_url: null,
        currency: ba.currency ?? 'EUR',
        is_active: true,
        sort_order: accounts.filter(a => a.profile_id === activeProfile.id).length,
        iban,
        last_four: iban ? iban.slice(-4) : null,
        opening_balance: null,
      })
      await link.mutateAsync({ uid: ba.uid, accountId: (created as Account).id })
      qc.invalidateQueries({ queryKey: ['accounts'] })
      toast({ title: t('toast.account_created', { name: (created as Account).name }), variant: 'success' })
    } catch (e) {
      const description = e instanceof PlanLimitError ? t('errors.plan_limit_accounts') : undefined
      toast({ title: t('toast.account_create_failed'), description, variant: 'destructive' })
    }
  }

  async function runSync(conn: BankConnectionWithAccounts, ba: BankConnectionAccount) {
    const account = ba.account_id ? accountById.get(ba.account_id) : undefined
    if (!account) return
    setSyncingUid(ba.uid)
    try {
      const r = await sync.mutateAsync({
        bankAccount: ba, account, bankName: conn.bank_name,
        ctx: { rules, categories, groups, communityMap, dictionaryRules, merchants },
      })
      toast({
        title: t('toast.synced', { name: account.name }),
        description: t('toast.synced_detail', { imported: r.imported, skipped: r.skipped, received: r.received })
          + (r.trimmedByPlan > 0 ? ` ${t('toast.trimmed', { count: r.trimmedByPlan })}` : ''),
      })
    } catch (e) {
      let description = e instanceof Error ? e.message : String(e)
      if (e instanceof BankApiError) {
        description = t(`errors.${e.code}`, { defaultValue: t('errors.unknown', { code: e.code }) })
        if (e.code === 'bank_error' && e.detail) description += ` ${e.detail.slice(0, 300)}`
      } else if (e instanceof PlanLimitError) {
        description = t('errors.plan_limit')
      }
      toast({ title: t('toast.sync_failed', { name: account.name }), description, variant: 'destructive' })
    } finally {
      setSyncingUid(null)
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-3xl font-extrabold tracking-tight">{t('title')}</h1>
          <p className="mt-1 break-words text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Button onClick={() => setPickerOpen(true)} className="w-full sm:w-auto">
          <Plus className="mr-2 h-4 w-4" />{t('connect')}
        </Button>
      </div>

      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 break-words">
        {t('test_notice')}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : connections.length === 0 ? (
        <div className="rounded-2xl border border-dashed p-8 text-center">
          <Landmark className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-[15px] font-bold">{t('empty.title')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('empty.body')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {connections.map(conn => {
            const expired = conn.valid_until ? new Date(conn.valid_until) < new Date() : false
            return (
              <section key={conn.session_id} className="rounded-2xl border bg-card p-4 sm:p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-bold break-words">{conn.bank_name}</h2>
                    <p className="text-xs text-muted-foreground">
                      {conn.valid_until
                        ? (expired ? t('consent_expired') : t('consent_until', { date: dateFmt.format(new Date(conn.valid_until)) }))
                        : t('consent_unknown')}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" className="self-start text-muted-foreground"
                    onClick={() => setConfirmDisconnect(conn)}>
                    <Unplug className="mr-1.5 h-4 w-4" />{t('disconnect')}
                  </Button>
                </div>

                <div className="mt-3 divide-y">
                  {conn.accounts.filter(a => a.active).map(ba => (
                    <BankAccountRow
                      key={ba.uid}
                      ba={ba}
                      accounts={accounts}
                      profileName={profileName}
                      linked={ba.account_id ? accountById.get(ba.account_id) : undefined}
                      lastSync={ba.last_synced_at ? dateTimeFmt.format(new Date(ba.last_synced_at)) : null}
                      syncing={syncingUid === ba.uid}
                      syncDisabled={expired || syncingUid != null}
                      creating={createAccount.isPending}
                      onLink={(accountId) => link.mutate({ uid: ba.uid, accountId }, {
                        onError: () => toast({ title: t('toast.link_failed'), variant: 'destructive' }),
                      })}
                      onCreate={() => createAndLink(conn, ba)}
                      onSync={() => runSync(conn, ba)}
                    />
                  ))}
                  {conn.accounts.filter(a => a.active).length === 0 && (
                    <p className="py-3 text-sm text-muted-foreground">{t('no_accounts')}</p>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <BankPicker open={pickerOpen} onOpenChange={setPickerOpen} />

      <Dialog open={!!confirmDisconnect} onOpenChange={(o) => { if (!o) setConfirmDisconnect(null) }}>
        <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>{t('disconnect_dialog.title', { bank: confirmDisconnect?.bank_name ?? '' })}</DialogTitle>
            <DialogDescription>{t('disconnect_dialog.body')}</DialogDescription>
          </DialogHeader>
          <Separator className="-mx-6 w-auto bg-slate-300" />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setConfirmDisconnect(null)}>{t('cancel')}</Button>
            <Button variant="destructive" disabled={disconnect.isPending} onClick={() => {
              if (!confirmDisconnect) return
              disconnect.mutate(confirmDisconnect.session_id, {
                onSuccess: () => { setConfirmDisconnect(null); toast({ title: t('toast.disconnected') }) },
                onError: () => toast({ title: t('toast.disconnect_failed'), variant: 'destructive' }),
              })
            }}>{t('disconnect')}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function BankAccountRow({ ba, accounts, profileName, linked, lastSync, syncing, syncDisabled, creating, onLink, onCreate, onSync }: {
  ba: BankConnectionAccount
  accounts: Account[]
  profileName: Map<string, string>
  linked: Account | undefined
  lastSync: string | null
  syncing: boolean
  syncDisabled: boolean
  creating: boolean
  onLink: (accountId: string | null) => void
  onCreate: () => void
  onSync: () => void
}) {
  const { t } = useTranslation('banking')
  const multiProfile = profileName.size > 1
  return (
    <div className="flex flex-col gap-3 py-3 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium break-words">{ba.name || t('unnamed_account')}</p>
        {ba.iban && <p className="font-mono text-xs uppercase text-muted-foreground break-all">{ba.iban}</p>}
        <p className="text-xs text-muted-foreground">
          {ba.last_balance != null && <>{t('bank_balance', { amount: formatCurrency(Number(ba.last_balance), ba.currency ?? 'EUR') })} · </>}
          {lastSync ? t('last_sync', { date: lastSync }) : t('never_synced')}
        </p>
        {!linked && <p className="mt-1 text-xs font-medium text-[#CB6391]">{t('link_hint')}</p>}
      </div>
      <div className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto">
        <Select
          value={ba.account_id ?? UNLINKED}
          disabled={creating}
          onValueChange={(v) => v === CREATE_NEW ? onCreate() : onLink(v === UNLINKED ? null : v)}
        >
          <SelectTrigger className="w-full sm:w-64">
            <SelectValue placeholder={t('link_placeholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CREATE_NEW} className="font-semibold text-teal-700">{t('create_account')}</SelectItem>
            <SelectItem value={UNLINKED}>{t('not_linked')}</SelectItem>
            {accounts.map(a => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}{multiProfile ? ` · ${profileName.get(a.profile_id) ?? ''}` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button onClick={onSync} disabled={!linked || syncDisabled} className="w-full sm:w-auto">
          {syncing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          {t('sync')}
        </Button>
      </div>
    </div>
  )
}

function BankPicker({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation('banking')
  const { data: banks = [], isLoading, error } = useEbBanks(open)
  const connect = useConnectBank()
  const [q, setQ] = useState('')
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? banks.filter(b => b.name.toLowerCase().includes(s)) : banks
  }, [banks, q])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>{t('picker.title')}</DialogTitle>
          <DialogDescription>{t('picker.body')}</DialogDescription>
        </DialogHeader>
        <Separator className="-mx-6 w-auto bg-slate-300" />
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('picker.search')} className="pl-9" maxLength={60} />
        </div>
        {isLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <p className="text-sm text-destructive">{t('picker.load_failed')}</p>
        ) : (
          <ul className="max-h-[50dvh] space-y-1 overflow-y-auto">
            {filtered.map(b => (
              <li key={b.name}>
                <button
                  type="button"
                  disabled={connect.isPending}
                  onClick={() => connect.mutate(
                    { bank: b.name, returnUrl: getAppUrl('/bank-connections') },
                    { onError: () => toast({ title: t('toast.connect_failed'), variant: 'destructive' }) },
                  )}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                >
                  {b.logo
                    ? <img src={b.logo} alt="" className="h-6 w-6 shrink-0 rounded object-contain" loading="lazy" />
                    : <Landmark className="h-5 w-5 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1 break-words">{b.name}</span>
                </button>
              </li>
            ))}
            {filtered.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{t('picker.no_results')}</li>}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{t('picker.restricted_hint')}</p>
      </DialogContent>
    </Dialog>
  )
}
