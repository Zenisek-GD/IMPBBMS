import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Globe, MapPin } from 'lucide-react'
import ThemeToggle from '../components/ui/ThemeToggle'
import { fetchPublicBranding } from '../api/settings'
import BrandMark from '../components/brand/BrandMark'
import { SYSTEM_NAME, SYSTEM_TITLE } from '../config/branding'

// Shared shell for sign-in, password recovery, invitations, and MFA.
export default function AuthLayout({ title, subtitle, children, footer, plain = false }) {
  const [systemName, setSystemName] = useState(SYSTEM_NAME)

  useEffect(() => {
    let cancelled = false
    fetchPublicBranding()
      .then((branding) => {
        if (!cancelled && branding.systemName) setSystemName(branding.systemName)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const identity = (
    <div className="flex min-w-0 items-center gap-3">
      <BrandMark priority className="size-11 border border-black/5 lg:size-12" alt="" />
      <p className="min-w-0 [overflow-wrap:anywhere] text-lg leading-tight font-extrabold tracking-tight lg:text-xl">
        {systemName}
      </p>
    </div>
  )

  return (
    <div className="grid min-h-[100dvh] bg-canvas lg:grid-cols-[minmax(0,42fr)_minmax(0,58fr)]">
      <aside className="relative isolate hidden flex-col overflow-hidden bg-[#092d26] p-8 text-white lg:flex xl:p-12 2xl:p-16">
        <img
          src="/images/roxas-municipal-hall.webp"
          alt=""
          className="absolute inset-0 -z-20 h-full w-full object-cover object-[46%_center]"
        />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-b from-[#06241e]/90 via-[#092f26]/48 via-42% to-[#051c17] to-94%" />
        {identity}

        <div className="mt-auto pt-40 pb-8 xl:pt-48 xl:pb-11">
          <div aria-hidden="true" className="mb-5 h-1 w-10 rounded-full bg-[#8cddc3]" />
          <h2 className="max-w-[13ch] text-[clamp(2.35rem,3.6vw,4.75rem)]! leading-[1.02]! font-bold tracking-[-0.05em] text-white!">
            Municipality of Roxas
          </h2>
          <p className="mt-2 text-lg font-medium text-[#a4e8d3] xl:text-xl">Oriental Mindoro</p>
          <p className="mt-5 max-w-sm text-sm leading-relaxed text-white/85 xl:text-base">
            Budget allocation, procurement, and bidding for municipal offices and accredited suppliers.
          </p>
        </div>

        <p className="flex items-center gap-2.5 border-t border-white/20 pt-5 text-xs font-medium text-white/80">
          <MapPin size={15} aria-hidden="true" />
          Municipal Hall Compound, Poblacion, Roxas
        </p>
      </aside>

      <div className="flex min-w-0 flex-col bg-[radial-gradient(ellipse_at_50%_0%,var(--color-navy-tint),transparent_65%)]">
        <header className="flex min-h-[4.5rem] items-center justify-between gap-4 px-5 text-navy sm:px-8 lg:min-h-20 lg:justify-end lg:px-10">
          <div className="min-w-0 lg:hidden">{identity}</div>
          <ThemeToggle className="shrink-0 border border-border-muted bg-surface" />
        </header>

        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-6 sm:px-7 lg:py-10">
          <div className={plain
            ? 'px-2 sm:px-8'
            : 'rounded-[1.5rem] border border-border-muted bg-surface p-5 shadow-[0_16px_48px_-24px_rgba(14,39,29,0.35)] sm:p-8 dark:shadow-black/40'}>
            <h1 className="text-[clamp(1.8rem,3.6vw,2.4rem)]! leading-tight! font-bold tracking-[-0.045em] text-navy!">
              {title}
            </h1>
            {subtitle && <p className="mt-2 text-sm leading-relaxed text-text-secondary">{subtitle}</p>}

            <div className="mt-6">{children}</div>

            {footer && <div className="mt-5 text-sm">{footer}</div>}
          </div>

          <Link
            to="/?view=projects#records"
            className="mt-3 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-center text-sm font-medium text-text-secondary transition-colors hover:bg-surface hover:text-navy"
          >
            <Globe size={16} aria-hidden="true" className="shrink-0" />
            Browse public records
            <ArrowRight size={14} aria-hidden="true" className="shrink-0" />
          </Link>
        </main>

        {systemName === SYSTEM_NAME && (
          <footer className="mx-auto w-full max-w-lg px-5 pb-5 text-center text-xs leading-relaxed text-text-faint sm:px-7 lg:pb-7">
            {SYSTEM_TITLE}
          </footer>
        )}
      </div>
    </div>
  )
}
