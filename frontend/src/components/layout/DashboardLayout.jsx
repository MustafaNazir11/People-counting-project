import Sidebar from '../Sidebar'
import Header from './Header'

export default function DashboardLayout({
  activePage,
  setActivePage,
  user,
  onLogout,
  children,
}) {
  return (
    <div className="flex min-h-screen bg-[#fafafa]">
      <div className="hidden md:block">
        <Sidebar activePage={activePage} setActivePage={setActivePage} />
      </div>

      <main className="min-w-0 flex-1">
        <Header activePage={activePage} user={user} onLogout={onLogout} />
        <section className="px-4 py-6 sm:px-6 md:px-8 md:py-10">{children}</section>
      </main>
    </div>
  )
}
