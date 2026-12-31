import { useEffect, useState } from 'react'
import Sidebar from '../Sidebar'
import Header from './Header'

export default function DashboardLayout({
  activePage,
  setActivePage,
  user,
  onLogout,
  issueCount,
  children,
}) {
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e) => e.key === 'Escape' && setMenuOpen(false)
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [menuOpen])

  function navigate(page) {
    setActivePage(page)
    setMenuOpen(false)
  }

  return (
    <div className={`flex min-h-screen bg-canvas text-ink ${user?.role === 'org_admin' ? 'org-theme' : ''}`}>
      <div className="hidden bg-navy lg:block">
        <Sidebar activePage={activePage} setActivePage={setActivePage} role={user?.role} disabled={user?.disabled_features} />
      </div>

      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <button aria-label="Close menu" className="absolute inset-0 bg-ink/40" onClick={() => setMenuOpen(false)} />
          <div className="absolute inset-y-0 start-0 shadow-xl">
            <Sidebar activePage={activePage} setActivePage={navigate} role={user?.role} disabled={user?.disabled_features} />
          </div>
        </div>
      )}

      <main className="min-w-0 flex-1">
        <Header activePage={activePage} user={user} onLogout={onLogout} onMenu={() => setMenuOpen(true)} onNavigate={setActivePage} issueCount={issueCount} />
        <section className="px-4 py-6 sm:px-6 md:px-8 md:py-10">{children}</section>
      </main>
    </div>
  )
}
