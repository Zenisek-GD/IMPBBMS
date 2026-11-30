import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import ThemeToggle from '../components/ui/ThemeToggle'
import { fetchPublicBranding } from '../api/settings'
import BrandMark from '../components/brand/BrandMark'

// Shared shell for /login, /forgot-password, /activate, and MFA challenge.
// Keeps the interactive form calm and focused while carrying the same Roxas,
// Oriental Mindoro civic visual identity as the public portal.
export default function AuthLayout({ title, subtitle, children, footer }) {
  const [systemName, setSystemName] = useState('ProcureNance')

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

  return (
    <div className="grid min-h-[100svh] min-h-[100dvh] bg-canvas lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
      {/* Left atmospheric Roxas civic panel (desktop) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#082218] p-10 text-white lg:flex xl:p-12">
        <img
          src="/images/roxas-municipal-hall.webp"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-50"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#071f16]/90 via-[#0a2b20]/76 to-[#061812]/94"
        />

        <Link to="/" className="relative z-10 inline-flex w-fit items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-white/95 p-1.5 shadow-sm">
            <BrandMark priority className="size-full" alt="" />
          </span>
          <div>
            <p className="text-[16px] leading-tight font-semibold tracking-[-0.015em] text-white">
              {systemName}
            </p>
            <p className="text-[11px] font-medium text-white/75">
              Municipality of Roxas, Oriental Mindoro
            </p>
          </div>
        </Link>

        <div className="relative z-10 my-auto max-w-md py-8">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11.5px] font-medium text-emerald-200 backdrop-blur-md">
            <ShieldCheck size={13} aria-hidden="true" />
            RA 12009 · Hash-Chained Audit System
          </span>
          <h2 className="mt-4 text-[clamp(1.75rem,2.7vw,2.35rem)]! leading-[1.12]! font-semibold tracking-[-0.025em] text-white!">
            Municipality of Roxas,{' '}
            <em className="font-serif font-normal italic text-emerald-200">Oriental Mindoro</em>
          </h2>
          <p className="mt-3 text-[13.5px] leading-relaxed text-white/80">
            Secure procurement, budget governance, and bidding workspace for municipal officers,
            Bids and Awards Committee members, and accredited suppliers.
          </p>

          <Link
            to="/"
            className="mt-6 flex items-center gap-3.5 rounded-2xl border border-white/18 bg-white/10 p-3.5 backdrop-blur-xl transition-colors hover:bg-white/16"
          >
            <img
              src="/images/roxas-coast-hero.jpg"
              alt=""
              aria-hidden="true"
              className="h-12 w-16 shrink-0 rounded-xl object-cover"
            />
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-white">Public Transparency Portal</p>
              <p className="mt-0.5 text-[11.5px] leading-snug text-white/75">
                Citizens can inspect all published budgets, bids, awards, and payments without an
                account.
              </p>
            </div>
          </Link>
        </div>

        <p className="relative z-10 text-[11px] tracking-[0.06em] text-white/60 uppercase">
          Municipal Hall Compound · Poblacion, Roxas
        </p>
      </aside>

      {/* Right calm focused authentication column */}
      <div className="relative flex flex-col items-center justify-center bg-canvas px-5 py-12 sm:px-8">
        <div className="absolute top-5 right-5">
          <ThemeToggle />
        </div>

        <main className="w-full max-w-[24rem]">
          <Link to="/" className="mb-8 flex min-w-0 items-center justify-center gap-2.5 lg:hidden">
            <BrandMark priority className="size-10" alt="" />
            <span className="min-w-0 break-words text-center text-[16px] font-semibold tracking-[-0.01em] text-navy">
              {systemName}
            </span>
          </Link>

          <div className="text-center lg:text-left">
            <h1 className="text-[26px] font-bold tracking-[-0.025em] text-navy">{title}</h1>
            {subtitle && (
              <p className="ui-body mt-1.5 text-text-secondary">{subtitle}</p>
            )}
          </div>

          <div className="mt-7 text-left">{children}</div>

          {footer && <div className="mt-6 text-center text-[13px] lg:text-left">{footer}</div>}
        </main>

        <p className="mt-10 text-center text-[11px] tracking-[0.05em] text-text-faint uppercase lg:absolute lg:bottom-6">
          Municipal LGU Internal &amp; Bidder System
        </p>
      </div>
    </div>
  )
}
