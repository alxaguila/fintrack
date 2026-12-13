import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

import esCommon from './locales/es/common.json'
import esAuth from './locales/es/auth.json'
import esDashboard from './locales/es/dashboard.json'
import esTransactions from './locales/es/transactions.json'
import esImport from './locales/es/import.json'
import esAccounts from './locales/es/accounts.json'
import esHistory from './locales/es/history.json'
import esSettings from './locales/es/settings.json'
import esCategories from './locales/es/categories.json'
import esHome from './locales/es/home.json'
import esAdmin from './locales/es/admin.json'
import esLanding from './locales/es/landing.json'
import esBudgets from './locales/es/budgets.json'
import esLegal from './locales/es/legal.json'
import esCalculators from './locales/es/calculators.json'
import esBlog from './locales/es/blog.json'
import esNotifications from './locales/es/notifications.json'
import esCashflow from './locales/es/cashflow.json'
import esBanking from './locales/es/banking.json'

import enCommon from './locales/en/common.json'
import enAuth from './locales/en/auth.json'
import enDashboard from './locales/en/dashboard.json'
import enTransactions from './locales/en/transactions.json'
import enImport from './locales/en/import.json'
import enAccounts from './locales/en/accounts.json'
import enHistory from './locales/en/history.json'
import enSettings from './locales/en/settings.json'
import enCategories from './locales/en/categories.json'
import enHome from './locales/en/home.json'
import enAdmin from './locales/en/admin.json'
import enLanding from './locales/en/landing.json'
import enBudgets from './locales/en/budgets.json'
import enLegal from './locales/en/legal.json'
import enCalculators from './locales/en/calculators.json'
import enBlog from './locales/en/blog.json'
import enNotifications from './locales/en/notifications.json'
import enCashflow from './locales/en/cashflow.json'
import enBanking from './locales/en/banking.json'

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    fallbackLng: 'es',
    supportedLngs: ['es', 'en'],
    defaultNS: 'common',
    resources: {
      es: {
        common: esCommon,
        auth: esAuth,
        dashboard: esDashboard,
        transactions: esTransactions,
        import: esImport,
        accounts: esAccounts,
        history: esHistory,
        settings: esSettings,
        categories: esCategories,
        home: esHome,
        admin: esAdmin,
        landing: esLanding,
        budgets: esBudgets,
        legal: esLegal,
        calculators: esCalculators,
        blog: esBlog,
        notifications: esNotifications,
        cashflow: esCashflow,
        banking: esBanking,
      },
      en: {
        common: enCommon,
        auth: enAuth,
        dashboard: enDashboard,
        transactions: enTransactions,
        import: enImport,
        accounts: enAccounts,
        history: enHistory,
        settings: enSettings,
        categories: enCategories,
        home: enHome,
        admin: enAdmin,
        landing: enLanding,
        budgets: enBudgets,
        legal: enLegal,
        calculators: enCalculators,
        blog: enBlog,
        notifications: enNotifications,
        cashflow: enCashflow,
        banking: enBanking,
      },
    },
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupLocalStorage: 'fintrack_language',
    },
  })

export default i18n
