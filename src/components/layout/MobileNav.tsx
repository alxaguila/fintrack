import { useEffect, useState } from 'react'
import { NavLink, useLocation, useSearchParams } from 'react-router-dom'
import { Home, BarChart3, ArrowLeftRight, Wallet, Tags, FileClock, Upload, Shield, X, Calculator, ChevronDown, ChevronsUpDown, Settings, CreditCard, Waypoints, Landmark } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { appPath } from '@/lib/appUrl'
import { APP_VERSION } from '@/lib/version'
import type { Granularity } from '@/lib/periods'
import { getPersistedGranularity, persistGranularity } from '@/lib/granularity'
import { useIsAdmin } from '@/hooks/useIsAdmin'
import { useUnreviewedBankCount } from '@/hooks/useAdminBankEntities'
import { useUserSettings } from '@/hooks/useUserSettings'
import { useBudgetsGate } from '@/hooks/useBudgetsGate'
import { useHasStatements } from '@/hooks/useImportBatches'
import { useProfile } from '@/contexts/ProfileContext'
import { ProfileDialog } from '@/components/layout/ProfileDialog'
import { UpgradeHintDialog } from '@/components/plan/UpgradeHintDialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Logo } from '@/components/Logo'

// Estilo de item del drawer — mismo lenguaje que el sidebar de escritorio
// (activo = navy elevado + texto blanco).
const drawerItemClass = (isActive: boolean) =>
  cn(
    'flex items-center gap-3 rounded-[11px] px-3 py-2 text-sm transition-colors',
    isActive
      ? 'bg-[var(--brand-ink-2)] font-medium text-white'
      : 'text-[var(--side-text-muted)] hover:bg-[var(--side-hover-bg)] hover:text-white',
  )

// "Presupuestos" dentro del drawer: mismo gate que en escritorio/bottom bar.
function DrawerBudgetsItem() {
  const { t } = useTranslation('common')
  const location = useLocation()
  const hasBudget = useBudgetsGate()
  const [hintOpen, setHintOpen] = useState(false)
  const isActive = location.pathname.startsWith(appPath('/budgets'))

  const content = (
    <>
      <Calculator className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
      {t('nav.budgets')}
    </>
  )

  if (hasBudget) {
    return <NavLink to={appPath('/budgets')} className={drawerItemClass(isActive)}>{content}</NavLink>
  }

  return (
    <>
      <button type="button" onClick={() => setHintOpen(true)} className={cn(drawerItemClass(isActive), 'w-full text-left')}>
        {content}
      </button>
      <UpgradeHintDialog
        open={hintOpen}
        onOpenChange={setHintOpen}
        title={t('budgets.hint_title')}
        description={t('budgets.hint_body')}
      />
    </>
  )
}

// Destinos principales: van en la barra inferior con scroll horizontal.
// "Presupuestos" se intercala aparte (BudgetsBottomNavItem) por su gate de plan.
const bottomItems = [
  { to: appPath(),                 icon: Home,           label: 'nav.short.home' },
  { to: appPath('/analysis'),      icon: BarChart3,      label: 'nav.short.analysis' },
  { to: appPath('/transactions'),  icon: ArrowLeftRight, label: 'nav.short.transactions' },
]

const bottomItemClass = (isActive: boolean) =>
  cn(
    'relative flex flex-1 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium transition-colors',
    isActive
      ? 'bg-[var(--brand-ink-2)] text-white'
      : 'text-[var(--side-text-muted)] hover:bg-[var(--side-hover-bg)] hover:text-[#E7F0F5]',
  )

function BottomNavLink({ to, icon: Icon, label }: { to: string; icon: LucideIcon; label: string }) {
  const { t } = useTranslation('common')
  return (
    <NavLink to={to} end={to === appPath()} className={({ isActive }) => bottomItemClass(isActive)}>
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute left-3 right-3 top-0 h-[3px] rounded-b-[3px] bg-[var(--brand-accent)]" />}
          <Icon className="h-5 w-5 shrink-0" strokeWidth={1.7} />
          <span className="max-w-full text-center leading-tight">{t(label)}</span>
        </>
      )}
    </NavLink>
  )
}

// "Presupuestos" en la barra inferior: PRO/PREMIUM navegan a la página "muy
// pronto"; FREE ve el aviso de mejora de plan (mismo gate que en el sidebar).
function BudgetsBottomNavItem() {
  const { t } = useTranslation('common')
  const location = useLocation()
  const hasBudget = useBudgetsGate()
  const [hintOpen, setHintOpen] = useState(false)
  const isActive = location.pathname.startsWith(appPath('/budgets'))

  const content = (
    <>
      {isActive && <span className="absolute left-3 right-3 top-0 h-[3px] rounded-b-[3px] bg-[var(--brand-accent)]" />}
      <Calculator className="h-5 w-5 shrink-0" strokeWidth={1.7} />
      <span className="max-w-full text-center leading-tight">{t('nav.short.budgets')}</span>
    </>
  )

  if (hasBudget) {
    return <NavLink to={appPath('/budgets')} className={bottomItemClass(isActive)}>{content}</NavLink>
  }

  return (
    <>
      <button type="button" onClick={() => setHintOpen(true)} className={bottomItemClass(isActive)}>
        {content}
      </button>
      <UpgradeHintDialog
        open={hintOpen}
        onOpenChange={setHintOpen}
        title={t('budgets.hint_title')}
        description={t('budgets.hint_body')}
      />
    </>
  )
}

/** Barra inferior de navegación (solo móvil): 4 destinos + menú (5º icono, abre
 *  el drawer con las acciones secundarias — antes vivía flotando arriba). Mismo
 *  lenguaje que el sidebar de escritorio: fondo navy, activo elevado con
 *  indicador coral. */
export function MobileBottomNav() {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const { isAdmin } = useIsAdmin()
  const { data: pendingEntities = 0 } = useUnreviewedBankCount(isAdmin)
  const { data: settings } = useUserSettings()
  const userName = settings?.first_name?.trim() || ''
  const userInitial = (userName.charAt(0) || 'U').toUpperCase()
  const planKey = settings?.plan ?? 'free'
  const onTransactions = location.pathname.startsWith(appPath('/transactions'))
  const [profileDialogOpen, setProfileDialogOpen] = useState(false)

  // Cerrar el drawer al navegar.
  useEffect(() => { setOpen(false) }, [location.pathname])

  // Bloquear scroll del body mientras el drawer está abierto.
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open])

  return (
    <>
      <nav className="flex shrink-0 items-stretch gap-1 bg-[var(--brand-ink)] px-2 py-1.5 md:hidden">
        {bottomItems.slice(0, 2).map(({ to, icon, label }) => <BottomNavLink key={to} to={to} icon={icon} label={label} />)}
        <BudgetsBottomNavItem />
        {bottomItems.slice(2).map(({ to, icon, label }) => <BottomNavLink key={to} to={to} icon={icon} label={label} />)}
        <button type="button" onClick={() => setOpen(true)} aria-label={t('nav.menu')} aria-expanded={open} className={bottomItemClass(open)}>
          {open && <span className="absolute left-3 right-3 top-0 h-[3px] rounded-b-[3px] bg-[var(--brand-accent)]" />}
          {/* Isotipo recortado al bounding box real del diamante (viewBox 0 0 100 100
              original deja mucho aire alrededor y se ve pequeño junto a los iconos
              lucide, que sí llenan su caja) — mismo h-5 w-5 que el resto de iconos. */}
          <svg viewBox="17 25 66 58" aria-hidden="true" className="h-5 w-5 shrink-0">
            <path
              d="M34,28 L66,28 L80,44 L50,80 L20,44 Z M20,44 L80,44 M34,44 L50,80 M66,44 L50,80"
              fill="none"
              stroke="currentColor"
              strokeWidth="7"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
          <span className="max-w-full text-center leading-tight">{t('nav.short.menu')}</span>
        </button>
      </nav>

      {/* Drawer */}
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 top-0 flex h-full w-72 max-w-[85vw] flex-col rounded-l-2xl bg-[var(--brand-ink)] text-[var(--side-text)] shadow-xl">
            <div className="flex h-14 items-center justify-between px-4">
              <Logo size={26} version={APP_VERSION} className="text-white" />
              <button
                onClick={() => setOpen(false)}
                aria-label={t('actions.close')}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--side-text-muted)] transition-colors hover:bg-[var(--side-hover-bg)] hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
              <NavLink to={appPath()} end className={({ isActive }) => drawerItemClass(isActive)}>
                <Home className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.home')}
              </NavLink>

              <NavLink to={appPath('/analysis')} className={({ isActive }) => drawerItemClass(isActive)}>
                <BarChart3 className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.analysis')}
              </NavLink>

              <NavLink to={appPath('/cash-flow')} className={({ isActive }) => drawerItemClass(isActive)}>
                <Waypoints className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.cash_flow')}
              </NavLink>

              <DrawerBudgetsItem />

              <NavLink to={appPath('/transactions')} className={({ isActive }) => drawerItemClass(isActive)}>
                <ArrowLeftRight className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.transactions')}
              </NavLink>

              {onTransactions && (
                <NavLink to={appPath('/transactions/rules')} className={({ isActive }) => cn(drawerItemClass(isActive), 'ml-4 border-l border-[var(--brand-ink-2)]')}>
                  <Tags className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                  {t('nav.rules')}
                </NavLink>
              )}

              <NavLink to={appPath('/accounts')} className={({ isActive }) => drawerItemClass(isActive)}>
                <Wallet className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.accounts')}
              </NavLink>

              <NavLink to={appPath('/bank-connections')} className={({ isActive }) => drawerItemClass(isActive)}>
                <Landmark className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.bank_connections')}
              </NavLink>

              <NavLink to={appPath('/history')} className={({ isActive }) => drawerItemClass(isActive)}>
                <FileClock className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.history')}
              </NavLink>
            </div>

            <div className="space-y-1 border-t border-[#16344E] px-3 py-2">
              <NavLink
                to={appPath('/import')}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-[11px] bg-[var(--brand-accent)] px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F55E3E]',
                    isActive && 'ring-2 ring-[#FF9784]',
                  )
                }
                style={{ boxShadow: 'var(--shadow-cta)' }}
              >
                <Upload className="h-5 w-5 shrink-0" strokeWidth={1.8} />
                {t('nav.import')}
              </NavLink>

              <button type="button" onClick={() => { setOpen(false); setProfileDialogOpen(true) }} className={cn(drawerItemClass(false), 'w-full text-left')}>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-primary-3)]/15 text-[13px] font-semibold text-[var(--brand-primary-3)]">
                  {userInitial}
                </span>
                <span className="min-w-0 flex-1 truncate text-[#E7F0F5]">
                  {(userName || t('sidebar.user_fallback')).trim().split(/\s+/)[0]}
                </span>
                <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--side-text-muted)]" strokeWidth={1.7} />
              </button>

              <NavLink
                to={appPath('/settings')}
                className={() =>
                  drawerItemClass(location.pathname.startsWith(appPath('/settings')) && !location.pathname.startsWith(appPath('/settings/plan')))
                }
              >
                <Settings className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('nav.settings')}
              </NavLink>

              <NavLink to={appPath('/settings/plan')} className={({ isActive }) => drawerItemClass(isActive)}>
                <CreditCard className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                {t('sidebar.plan_label', { plan: t(`plan.name.${planKey}`) })}
              </NavLink>

              {isAdmin && (
                <NavLink to={appPath('/admin')} className={({ isActive }) => drawerItemClass(isActive)}>
                  <Shield className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                  {t('nav.admin')}
                  {pendingEntities > 0 && (
                    <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-[var(--brand-accent)]" aria-label={t('nav.admin_pending')} />
                  )}
                </NavLink>
              )}
            </div>
          </div>
        </div>
      )}

      <ProfileDialog open={profileDialogOpen} onOpenChange={setProfileDialogOpen} />
    </>
  )
}

/** Hueco superior derecho (solo móvil): antes tenía el botón hamburguesa (ahora
 *  es el 5º icono de la barra inferior). En Análisis muestra el desplegable de
 *  granularidad (mes/trimestre/año); en el resto de pantallas no renderiza nada.
 *  El valor vive en la URL (`?granularity=`) para que Dashboard.tsx y este
 *  desplegable —dos componentes distintos, sin estado compartido— lean/escriban
 *  la misma fuente de verdad sin necesitar contexto ni prop-drilling. */
export function MobileTopBar() {
  const { t } = useTranslation('dashboard')
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { activeProfile } = useProfile()
  const { data: hasStatements } = useHasStatements(activeProfile?.id)

  if (!location.pathname.startsWith(appPath('/analysis'))) return null
  // Sin extractos, Análisis muestra la pastilla de onboarding en vez del
  // dashboard real: el selector de periodo no pinta nada ahí (OnboardingGate.tsx).
  if (hasStatements === false) return null

  const granularity = (searchParams.get('granularity') as Granularity) || getPersistedGranularity() || 'month'
  function setGranularity(g: string) {
    persistGranularity(g as Granularity)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      next.set('granularity', g)
      return next
    }, { replace: true })
  }

  return (
    <div className="fixed right-16 z-40 md:hidden" style={{ top: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="flex items-center gap-1 rounded-full bg-[var(--brand-ink)] px-3 py-2 text-xs font-semibold text-white shadow-lg">
            {t(`granularity.${granularity}`)}
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={granularity} onValueChange={setGranularity}>
            {(['month', 'quarter', 'year'] as const).map(g => (
              <DropdownMenuRadioItem key={g} value={g}>{t(`granularity.${g}`)}</DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
