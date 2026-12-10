import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import BrandMark from '../brand/BrandMark'
import { SYSTEM_NAME } from '../../config/branding'

const DEFAULT_FOOTER =
  'Published under the Implementing Rules and Regulations of RA No. 12009 (New Government Procurement ' +
  'Act). These pages show approved and published records only. Drafts, internal deliberations, evaluator ' +
  'identities and individual bid scores are not published — blind evaluation depends on the scorer ' +
  'remaining unidentified. Figures are as recorded by the Bids and Awards Committee. For records not ' +
  'shown here, file a request with the BAC Secretariat.'

export default function PublicFooter({ transparencyFooter, lguName, lguAddress, systemName }) {
  const brandTitle = systemName || SYSTEM_NAME
  const municipality = lguName || 'Municipality of Roxas, Oriental Mindoro'
  const currentYear = new Date().getFullYear()
  const contentRef = useRef(null)
  const panelRef = useRef(null)
  const wordmarkRef = useRef(null)
  const [stickyReveal, setStickyReveal] = useState(true)

  // Keep the curtain-reveal footer sticky-pinned at bottom:0 on every device
  // whenever the full glass panel fits inside the viewport. Only falls back to
  // normal document flow on very short/landscape/zoomed screens so the top of
  // the footer is never clipped above y=0.
  useLayoutEffect(() => {
    const checkFit = () => {
      const contentEl = contentRef.current
      if (!contentEl) return
      const contentHeight = Math.ceil(contentEl.getBoundingClientRect().height)
      setStickyReveal(contentHeight <= window.innerHeight)
    }
    checkFit()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(checkFit) : null
    if (observer && contentRef.current) observer.observe(contentRef.current)
    window.addEventListener('resize', checkFit, { passive: true })
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', checkFit)
    }
  }, [])

  // GPU-composited curtain reveal scale & wordmark rise as the lifting main
  // sheet slides away to unveil the full-viewport footer takeover.
  useEffect(() => {
    const panel = panelRef.current
    const wordmark = wordmarkRef.current
    if (!stickyReveal || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (panel) {
        panel.style.transform = ''
        panel.style.opacity = ''
      }
      if (wordmark) {
        wordmark.style.transform = ''
      }
      return
    }
    let rafId = 0
    const update = () => {
      rafId = 0
      const mainEl = document.getElementById('main-content')
      const activePanel = panelRef.current
      if (!mainEl || !activePanel) return
      const rect = mainEl.getBoundingClientRect()
      const vh = Math.max(1, window.innerHeight)
      const reveal = Math.min(1, Math.max(0, (vh - rect.bottom) / (vh * 0.78)))
      const scale = 0.955 + reveal * 0.045
      const opacity = 0.55 + reveal * 0.45
      activePanel.style.transform = `scale(${scale.toFixed(4)})`
      activePanel.style.opacity = opacity.toFixed(3)
      if (wordmarkRef.current) {
        const y = (1 - reveal) * 24
        wordmarkRef.current.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`
      }
    }
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [stickyReveal])

  const footerLinkClass =
    'inline-flex items-center py-[3px] text-[11.5px] leading-[1.25] text-white/78 transition-colors hover:text-white hover:underline underline-offset-4 sm:min-h-8 sm:py-0 sm:text-[13px] sm:leading-normal'

  return (
    <footer
      id="public-footer"
      className={`relative z-10 -mt-6 flex flex-col justify-center overflow-hidden bg-[#061812] pt-6 pb-[env(safe-area-inset-bottom)] text-white md:-mt-8 md:pt-8 md:pb-0 ${
        stickyReveal
          ? 'sticky bottom-0 min-h-[calc(100dvh+1.5rem)] md:min-h-[calc(100dvh+2rem)]'
          : 'min-h-[100dvh]'
      }`}
    >
      {/* Deep Mindoro coastal emerald dusk backdrop */}
      <img
        src="/images/roxas-coast-hero.jpg"
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover object-bottom opacity-34 saturate-[1.15] brightness-[0.55] md:opacity-38 md:blur-[3px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(20,83,45,0.44),rgba(4,16,12,0.92)_72%)]"
      />

      {/* Unified smoked-glass architectural frame across mobile, tablet, and desktop */}
      <div ref={contentRef} className="relative z-10 mx-auto w-full max-w-7xl px-3 py-2 sm:px-8 sm:py-4">
        <div
          ref={panelRef}
          className="overflow-hidden rounded-[22px] border border-white/14 bg-[#071611]/86 shadow-[0_32px_84px_-24px_rgba(0,0,0,0.72)] backdrop-blur-lg sm:rounded-[28px] md:bg-[#071611]/84 md:backdrop-blur-2xl"
        >
          <div className="px-3.5 pt-3 pb-1.5 sm:px-9 sm:pt-6 sm:pb-4">
            {/* Top Band: Headline + Citizen Action Box */}
            <div className="grid gap-2 sm:gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(18rem,22rem)] lg:items-center">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-emerald-200/95 sm:gap-2 sm:px-3 sm:text-[11.5px]">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  Open Municipal Governance
                </span>
                <h2 className="mt-1 text-[1.25rem]! leading-[1.08]! font-semibold tracking-[-0.025em] text-white! sm:mt-2 sm:text-[clamp(1.6rem,3.4vw,2.15rem)]!">
                  Open Records for{' '}
                  <em className="font-serif font-normal italic text-emerald-200">Every Citizen</em>
                </h2>
                <p className="mt-1 max-w-xl text-[11px] leading-[1.35] text-white/75 sm:mt-1.5 sm:text-[13px] sm:leading-relaxed">
                  Published under RA 12009 by the {municipality}. Approved plans, bidding calls,
                  awards, contracts, and disbursements — accessible anytime without an account.
                </p>
              </div>

              <div className="rounded-xl border border-white/12 bg-white/[0.05] px-3 py-2 text-center sm:rounded-2xl sm:px-4 sm:py-3.5">
                <p className="text-[11.5px] font-medium text-white/90 sm:text-[13px]">
                  Need a record or spotted an error?
                </p>
                <Link
                  to="/?view=about#contact"
                  className="mt-1.5 inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-full bg-[#22c55e] px-4 py-1.5 text-[12.5px] font-semibold text-[#042411] transition-colors active:scale-[0.98] hover:bg-[#34d399] focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:outline-none sm:mt-2 sm:min-h-10 sm:px-5 sm:py-2 sm:text-[13.5px]"
                >
                  Contact BAC Secretariat
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
                <Link
                  to="/?view=about#contact"
                  className="mt-1 inline-block text-[11px] font-medium text-white/75 underline decoration-white/35 underline-offset-4 transition-colors hover:text-white sm:mt-1.5 sm:text-[12px]"
                >
                  Report an Issue
                </Link>
              </div>
            </div>

            <div className="my-2 border-t border-white/10 sm:my-4" />

            {/* Middle Band: Identity + 3 Navigation Columns */}
            <div className="grid gap-2 sm:gap-5 md:grid-cols-[minmax(14rem,1.15fr)_minmax(0,2fr)] md:gap-10">
              <div className="min-w-0">
                <div className="flex items-center gap-2 sm:gap-2.5">
                  <BrandMark className="size-6 shrink-0 sm:size-8" alt="" />
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold tracking-[-0.015em] text-white sm:text-[16px]">
                      {brandTitle}
                    </p>
                    <p className="truncate text-[10.5px] text-white/75 sm:hidden">{municipality}</p>
                  </div>
                </div>
                <p className="mt-2 hidden text-[13px] leading-relaxed text-white/80 sm:block">
                  {municipality}
                </p>
                {lguAddress && (
                  <p className="mt-1 hidden text-[12.5px] leading-relaxed text-white/55 sm:block">
                    {lguAddress}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-5">
                <nav aria-label="Portal sections">
                  <p className="text-[9.5px] font-semibold tracking-[0.07em] text-white/50 uppercase sm:text-[11px]">
                    Portal
                  </p>
                  <ul className="mt-0.5 flex flex-col sm:mt-1.5">
                    <li><Link to="/" className={footerLinkClass}>Home</Link></li>
                    <li><Link to="/?view=projects" className={footerLinkClass}>Projects</Link></li>
                    <li><Link to="/?view=announcements" className={footerLinkClass}>Announcements</Link></li>
                    <li><Link to="/?view=officials" className={footerLinkClass}>Officials</Link></li>
                    <li><Link to="/?view=about" className={footerLinkClass}>About</Link></li>
                  </ul>
                </nav>

                <nav aria-label="Procurement law and help">
                  <p className="text-[9.5px] font-semibold tracking-[0.07em] text-white/50 uppercase sm:text-[11px]">
                    Law &amp; Help
                  </p>
                  <ul className="mt-0.5 flex flex-col sm:mt-1.5">
                    <li><Link to="/?view=about" className={footerLinkClass}>RA 12009 Disclosure</Link></li>
                    <li><Link to="/?view=about#bidder" className={footerLinkClass}>Become a Bidder</Link></li>
                    <li><Link to="/?view=about#contact" className={footerLinkClass}>Report an Error</Link></li>
                    <li>
                      <a
                        href="https://www.gppb.gov.ph"
                        target="_blank"
                        rel="noreferrer"
                        className={footerLinkClass}
                      >
                        GPPB Resources
                      </a>
                    </li>
                  </ul>
                </nav>

                <div className="col-span-2 sm:col-span-1">
                  <p className="text-[9.5px] font-semibold tracking-[0.07em] text-white/50 uppercase sm:text-[11px]">
                    Account
                  </p>
                  <ul className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0 sm:mt-1.5 sm:block">
                    <li>
                      <Link to="/login" className={footerLinkClass}>
                        Sign In for Officials &amp; Bidders
                      </Link>
                    </li>
                    <li>
                      <span className="inline-block text-[10.5px] leading-snug text-white/55 sm:py-1.5 sm:text-[12.5px] sm:leading-relaxed">
                        Browsing these records needs no account.
                      </span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            {/* Public Disclosure */}
            <div className="mt-2 border-t border-white/10 pt-2 sm:mt-4 sm:pt-3.5">
              <p className="text-[10px] leading-tight font-medium text-white/65 sm:text-[11.5px] sm:leading-normal">
                © {currentYear} {municipality} · Public Procurement Transparency Portal · RA 12009 Compliance
              </p>
              <p className="mt-0.5 max-w-5xl text-[9.5px] leading-[1.28] text-white/50 sm:mt-1 sm:text-[11.5px] sm:leading-relaxed">
                {transparencyFooter || DEFAULT_FOOTER}
              </p>
            </div>
          </div>

          {/* Monumental Architectural Wordmark */}
          <div
            ref={wordmarkRef}
            aria-hidden="true"
            className="pointer-events-none overflow-hidden px-3 pb-1 text-center will-change-transform select-none sm:px-8 sm:pb-1.5"
          >
            <p className="bg-gradient-to-b from-white/75 via-white/35 to-white/5 bg-clip-text text-[clamp(2rem,10.2vw,5.75rem)] leading-[0.84] font-bold tracking-[-0.045em] text-transparent sm:text-[clamp(2.8rem,9.5vw,5.75rem)] sm:leading-[0.86]">
              {brandTitle}
            </p>
          </div>
        </div>
      </div>
    </footer>
  )
}
