import { NavLink, Outlet } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Button } from './ui'

const links = [
  { to: '/', label: 'Dashboard', icon: '⌂' },
  { to: '/events', label: 'Events', icon: '★' },
  { to: '/templates', label: 'Designs', icon: '▦' },
  { to: '/booth', label: 'Booth', icon: '◉' },
  { to: '/history', label: 'History', icon: '☰' },
  { to: '/settings', label: 'Settings', icon: '⚙' },
]

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

export function AppShell() {
  const online = useOnline()
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  return (
    <div className="flex min-h-dvh flex-col bg-slate-100 md:flex-row">
      <nav className="sticky bottom-0 z-20 order-last md:top-0 md:bottom-auto flex shrink-0 border-t border-slate-200 bg-white md:order-first md:h-dvh md:w-28 md:flex-col md:border-t-0 md:border-r">
        <div className="hidden px-2 py-4 text-center text-sm font-bold tracking-wide text-rose-600 md:block">
          PHOTO
          <br />
          BOOTH
        </div>
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.to === '/'}
            className={({ isActive }) =>
              `flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium md:flex-none md:py-3 ${
                isActive ? 'text-rose-600 md:bg-rose-50' : 'text-slate-600'
              }`
            }
          >
            <span className="text-xl leading-none" aria-hidden>
              {l.icon}
            </span>
            {l.label}
          </NavLink>
        ))}
        <div className="mt-auto hidden px-2 pb-4 text-center text-xs md:block">
          <span className={online ? 'text-emerald-600' : 'text-amber-600'}>● {online ? 'Online' : 'Offline'}</span>
        </div>
      </nav>
      <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-6">
        {(needRefresh || offlineReady) && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
            <span>{needRefresh ? 'A new version of the app is available.' : 'The app is ready to work offline.'}</span>
            {needRefresh ? (
              <Button size="sm" variant="primary" onClick={() => updateServiceWorker(true)}>
                Update now
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setOfflineReady(false)}>
                OK
              </Button>
            )}
          </div>
        )}
        <Outlet />
      </main>
    </div>
  )
}
