import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppShell } from '@/components/layout/AppShell'
import { Toaster } from '@/components/ui/toaster'
import { GtmLoader } from '@/components/GtmLoader'
import { CookieBanner } from '@/components/CookieBanner'
import Landing from '@/pages/Landing'
import Register from '@/pages/Register'
import ResetPassword from '@/pages/ResetPassword'
import AvisoLegal from '@/pages/AvisoLegal'
import Privacidad from '@/pages/Privacidad'
import Cookies from '@/pages/Cookies'
import Terminos from '@/pages/Terminos'
import CalculatorsIndex from '@/pages/calculators/Index'
import CompoundInterest from '@/pages/calculators/CompoundInterest'
import RetirementSavings from '@/pages/calculators/RetirementSavings'
import Blog from '@/pages/Blog'
import BlogPost from '@/pages/blog/Post'
import Demo from '@/pages/demo/Demo'
import Home from '@/pages/Home'
import Dashboard from '@/pages/Dashboard'
import CashFlow from '@/pages/CashFlow'
import Budgets from '@/pages/Budgets'
import Transactions from '@/pages/Transactions'
import ClassificationRules from '@/pages/ClassificationRules'
import Import from '@/pages/Import'
import Accounts from '@/pages/Accounts'
import BankConnections from '@/pages/BankConnections'
import History from '@/pages/History'
import Settings from '@/pages/Settings'
import SettingsProfile from '@/pages/settings/Profile'
import SettingsSecurity from '@/pages/settings/Security'
import SettingsPlan from '@/pages/settings/Plan'
import SettingsFeedback from '@/pages/settings/Feedback'
import SettingsNotifications from '@/pages/settings/Notifications'
import Admin from '@/pages/Admin'
import AdminBancos from '@/pages/admin/Bancos'
import AdminCategorias from '@/pages/admin/Categorias'
import AdminUsuarios from '@/pages/admin/Usuarios'
import AdminEstadisticas from '@/pages/admin/Estadisticas'
import AdminReglas from '@/pages/admin/Reglas'
import AdminComercios from '@/pages/admin/Comercios'
import AdminCodigos from '@/pages/admin/Codigos'
import AdminFeedback from '@/pages/admin/Feedback'
import { AdminRoute } from '@/components/auth/AdminRoute'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 1000 * 60, retry: 1 },
  },
})

// Rutas hijas de la app autenticada, compartidas entre el árbol de app.zafyros.com
// (montadas en "/") y el árbol de desarrollo/preview (montadas bajo "/app").
function appChildren() {
  return (
    <>
      <Route index element={<Home />} />
      <Route path="analysis" element={<Dashboard />} />
      <Route path="cash-flow" element={<CashFlow />} />
      <Route path="budgets" element={<Budgets />} />
      <Route path="transactions" element={<Transactions />} />
      <Route path="transactions/rules" element={<ClassificationRules />} />
      <Route path="import" element={<Import />} />
      <Route path="accounts" element={<Accounts />} />
      <Route path="bank-connections" element={<BankConnections />} />
      <Route path="history" element={<History />} />
      <Route path="settings" element={<Settings />} />
      <Route path="settings/profile" element={<SettingsProfile />} />
      <Route path="settings/security" element={<SettingsSecurity />} />
      <Route path="settings/plan" element={<SettingsPlan />} />
      <Route path="settings/feedback" element={<SettingsFeedback />} />
      <Route path="settings/notifications" element={<SettingsNotifications />} />
      <Route path="admin" element={<AdminRoute><Admin /></AdminRoute>} />
      <Route path="admin/bancos" element={<AdminRoute><AdminBancos /></AdminRoute>} />
      <Route path="admin/categorias" element={<AdminRoute><AdminCategorias /></AdminRoute>} />
      <Route path="admin/usuarios" element={<AdminRoute><AdminUsuarios /></AdminRoute>} />
      <Route path="admin/estadisticas" element={<AdminRoute><AdminEstadisticas /></AdminRoute>} />
      <Route path="admin/reglas" element={<AdminRoute><AdminReglas /></AdminRoute>} />
      <Route path="admin/comercios" element={<AdminRoute><AdminComercios /></AdminRoute>} />
      <Route path="admin/codigos" element={<AdminRoute><AdminCodigos /></AdminRoute>} />
      <Route path="admin/feedback" element={<AdminRoute><AdminFeedback /></AdminRoute>} />
    </>
  )
}

export default function App() {
  const { t } = useTranslation()
  const isAppHost = window.location.hostname === 'app.zafyros.com'

  // Solo para app.zafyros.com (app autenticada, sin SEO): título de pestaña fijo.
  // En el host público cada página fija su propio título vía useSeoMeta — este
  // efecto vivía aquí antes sin condición y, al montar la app entera de cero
  // (carga directa de URL, que es justo lo que hace Googlebot), se ejecutaba
  // después del efecto de la página hija y le pisaba el título correcto.
  useEffect(() => {
    if (isAppHost) document.title = t('app_title')
  }, [t, isAppHost])

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <GtmLoader />
        <CookieBanner />
        <Routes>
          {isAppHost ? (
            <>
              {/* app.zafyros.com: solo la app autenticada, montada en "/" */}
              <Route path="/" element={<AppShell />}>
                {appChildren()}
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          ) : (
            <>
              {/* Puerta pública */}
              <Route path="/" element={<Landing />} />
              <Route path="/register" element={<Register />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/aviso-legal" element={<AvisoLegal />} />
              <Route path="/privacidad" element={<Privacidad />} />
              <Route path="/cookies" element={<Cookies />} />
              <Route path="/terminos" element={<Terminos />} />
              <Route path="/calculators" element={<CalculatorsIndex />} />
              <Route path="/calculators/compound-interest" element={<CompoundInterest />} />
              <Route path="/calculators/retirement-savings" element={<RetirementSavings />} />
              <Route path="/blog" element={<Blog />} />
              <Route path="/blog/:slug" element={<BlogPost />} />
              <Route path="/demo" element={<Demo />} />
              {/* Compatibilidad con enlaces antiguos a /auth */}
              <Route path="/auth" element={<Navigate to="/" replace />} />

              {/* App autenticada (bajo /app, solo en local/preview sin subdominio) */}
              <Route path="/app" element={<AppShell />}>
                {appChildren()}
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          )}
        </Routes>
      </BrowserRouter>
      <Toaster />
    </QueryClientProvider>
  )
}
