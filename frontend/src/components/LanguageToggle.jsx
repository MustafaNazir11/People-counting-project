import { useState } from 'react'
import { Languages } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../pages/Reports'

// EN / AR switch that asks before changing. dark: styling for the navy sidebar.
export default function LanguageToggle({ dark = false, className = '' }) {
  const { t, i18n } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const isArabic = i18n.language === 'ar'

  function switchLanguage() {
    const newLang = isArabic ? 'en' : 'ar'
    i18n.changeLanguage(newLang)
    localStorage.setItem('language', newLang)
    document.documentElement.dir = newLang === 'ar' ? 'rtl' : 'ltr'
    document.documentElement.lang = newLang
    setConfirming(false)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={`flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition active:scale-95 ${
          dark ? 'border-white/15 bg-white/5 text-white hover:bg-white/10' : 'border-line bg-white text-body hover:bg-sand'
        } ${className}`}
        aria-label={t('common.switchLanguage')}
      >
        <Languages size={16} className={dark ? 'text-white/55' : 'text-muted'} aria-hidden="true" />
        <span className={isArabic ? (dark ? 'text-white/40' : 'text-faint') : ''}>EN</span>
        <span className={dark ? 'text-white/25' : 'text-line-strong'}>/</span>
        <span className={!isArabic ? (dark ? 'text-white/40' : 'text-faint') : ''}>AR</span>
      </button>
      <ConfirmDialog
        open={confirming}
        danger={false}
        title={t('common.confirmLanguageTitle')}
        message={t('common.confirmLanguageMessage')}
        confirmLabel={t('common.confirmLanguageAction')}
        onConfirm={switchLanguage}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}
