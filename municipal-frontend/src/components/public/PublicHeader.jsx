import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import {
  Menu,
  X,
  ArrowLeft,
  LogIn,
  LayoutDashboard,
  LogOut,
  ChevronDown,
  ChevronRight,
  Home,
  FileText,
  Megaphone,
  Users,
  ShieldCheck,
  CircleHelp,
  Building2,
  Flag,
} from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { landingRouteForRole } from '../../config/roleLanding'
import { SYSTEM_NAME } from '../../config/branding'
import ThemeToggle from '../ui/ThemeToggle'
import BrandMark from '../brand/BrandMark'

const SECTIONS = [
  {
    key: 'home',
    label: 'Home',
    shortLabel: 'Home',
    description: 'Overview & live municipal figures',
    to: '/',
    icon: Home,
  },
  {
    key: 'projects',
    label: 'Projects',
    shortLabel: 'Projects',
    description: 'Published procurement records',
    to: '/?view=projects',
    icon: FileText,
  },
  {
    key: 'announcements',
    label: 'Announcements',
    shortLabel: 'Notices',
    description: 'Open bidding & BAC bulletins',
    to: '/?view=announcements',
    icon: Megaphone,
  },
  {
    key: 'officials',
    label: 'Officials',
    shortLabel: 'Officials',
    description: 'Accountable signatories & BAC',
    to: '/?view=officials',
    icon: Users,
  },
  {
    key: 'about',
    label: 'About',
    shortLabel: 'About',
    description: 'RA 12009 disclosure & contact',
    to: '/?view=about',
    icon: ShieldCheck,
  },
]

const LANDING_DRAWER_SECTIONS = [
  ...SECTIONS,
  {
    key: 'faq',
    label: 'FAQs',
    shortLabel: 'FAQs',
    description: 'Citizen & bidder answers',
    to: '/?view=home#landing-faq',
    icon: CircleHelp,
  },
]

const getInitials = (name) =>
  String(name ?? '')
    .replace(/^(Engr\.|Hon\.|Atty\.|Dr\.)\s+/i, '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'U'

export default function PublicHeader({ lguName, systemName, overHero = true }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const [footerActive, setFooterActive] = useState(false)
  const [dragOffset, setDragOffset] = useState(0)

  const menuRef = useRef(null)
  const buttonRef = useRef(null)
  const mobileMenuBtnRef = useRef(null)
  const closeBtnRef = useRef(null)
  const scrollStateRef = useRef({ scrolled: false, footerActive: false })
  const touchStartRef = useRef(null)

  const onLanding = ['/', '/public/transparency'].includes(location.pathname)
  const onProjectDetail = location.pathname.startsWith('/projects/') || location.pathname.startsWith('/public/projects/')
  const view = searchParams.get('view')
  const activeSection = onLanding ? (view ?? 'home') : onProjectDetail ? 'projects' : null
  const activeDrawerSection = location.hash === '#landing-faq' ? 'faq' : activeSection
  const drawerSections = onLanding ? LANDING_DRAWER_SECTIONS : SECTIONS
  const showBack = !onLanding

  // RAF-throttled scroll tracking — avoids forced synchronous reflow on every
  // scroll event and only triggers React updates when booleans actually flip.
  useEffect(() => {
    let rafId = 0
    const evaluate = () => {
      rafId = 0
      const nextScrolled = window.scrollY > 40
      let nextFooterActive = false
      const mainEl = document.getElementById('main-content')
      if (mainEl && window.scrollY > 80) {
        const rect = mainEl.getBoundingClientRect()
        nextFooterActive = rect.bottom < window.innerHeight * 0.42
      }
      if (scrollStateRef.current.scrolled !== nextScrolled) {
        scrollStateRef.current.scrolled = nextScrolled
        setScrolled(nextScrolled)
      }
      if (scrollStateRef.current.footerActive !== nextFooterActive) {
        scrollStateRef.current.footerActive = nextFooterActive
        setFooterActive(nextFooterActive)
      }
    }
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(evaluate)
    }
    evaluate()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [location.pathname, location.search])

  // Transparent dark-frosted glass both at the top of every page's photographic
  // banner AND when the dark monumental footer takes over the viewport.
  const isGlassOverDark = (overHero && !scrolled) || footerActive

  useEffect(() => {
    if (!open) return
    const isMobile = window.matchMedia('(max-width: 767px)').matches
    const onPointerDown = (event) => {
      if (isMobile) return
      if (menuRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
        setDragOffset(0)
        if (isMobile) mobileMenuBtnRef.current?.focus()
        else buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    if (isMobile) {
      const focusTimer = requestAnimationFrame(() => closeBtnRef.current?.focus())
      return () => {
        cancelAnimationFrame(focusTimer)
        document.removeEventListener('pointerdown', onPointerDown)
        document.removeEventListener('keydown', onKeyDown)
      }
    }
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    const breakpoint = window.matchMedia('(min-width: 768px)')
    const closeOnBreakpointChange = () => {
      setOpen(false)
      setDragOffset(0)
    }
    breakpoint.addEventListener('change', closeOnBreakpointChange)
    return () => breakpoint.removeEventListener('change', closeOnBreakpointChange)
  }, [])

  useEffect(() => {
    if (!open) return
    if (!window.matchMedia('(max-width: 767px)').matches) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [open])

  const closeDrawer = () => {
    setOpen(false)
    setDragOffset(0)
  }

  const handleSignOut = async () => {
    closeDrawer()
    await logout()
    navigate('/', { replace: true })
  }

  const handleBack = () => {
    if (window.history.length > 1) navigate(-1)
    else navigate('/', { replace: true })
  }

  const handleDrawerNavigation = (to) => {
    closeDrawer()
    if (!to?.includes('#')) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    }
  }

  // Native swipe-right-to-close gesture for the mobile sidebar drawer
  const handleTouchStart = (event) => {
    const touch = event.touches?.[0]
    if (!touch) return
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, locked: null }
  }

  const handleTouchMove = (event) => {
    const start = touchStartRef.current
    const touch = event.touches?.[0]
    if (!start || !touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (start.locked === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      start.locked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    }
    if (start.locked === 'x' && dx > 0) {
      setDragOffset(Math.min(dx, 280))
    }
  }

  const handleTouchEnd = () => {
    if (dragOffset > 72) {
      closeDrawer()
    } else {
      setDragOffset(0)
    }
    touchStartRef.current = null
  }

  const shortLocation = lguName
    ? lguName.replace(/^Municipality of\s+/i, '')
    : 'Roxas, Oriental Mindoro'

  const headerPositionClass = overHero ? 'fixed top-0 inset-x-0 z-40' : 'sticky top-0 z-40'
  const footerHideClass = footerActive
    ? '-translate-y-full opacity-0 pointer-events-none'
    : 'translate-y-0 opacity-100'
  const headerSurfaceClass = isGlassOverDark
    ? 'bg-gradient-to-b from-[#061814]/76 via-[#061814]/34 to-transparent'
    : 'border-b border-border-muted/80 bg-surface/92 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.16)] backdrop-blur-lg supports-[backdrop-filter]:bg-surface/84 dark:shadow-[0_8px_28px_-12px_rgba(0,0,0,0.45)]'

  const desktopNavClass = isGlassOverDark
    ? 'hidden items-center gap-0.5 rounded-full border border-white/24 bg-[#08201b]/48 p-1 shadow-[0_10px_30px_rgba(0,0,0,0.22)] backdrop-blur-lg md:flex lg:col-start-2'
    : 'hidden items-center gap-0.5 rounded-full border border-border-muted bg-sidebar/85 p-1 shadow-xs md:flex lg:col-start-2'

  const itemClass =
    'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] text-navy transition-colors hover:bg-sidebar'

  return (
    <>
      <header
        className={`${headerPositionClass} pt-[env(safe-area-inset-top)] transition-[transform,opacity,background-color,border-color] duration-300 ${footerHideClass} ${headerSurfaceClass}`}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-[13px] focus:font-medium focus:text-accent-fg"
        >
          Skip to content
        </a>

        <div className="mx-auto grid min-h-[60px] max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3.5 py-2 sm:min-h-[64px] sm:gap-3 sm:px-5 sm:py-2.5 md:flex md:items-center md:justify-between md:gap-3 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:gap-4 lg:px-8">
          {/* Masthead */}
          <div className="col-start-1 flex min-w-0 items-center gap-2">
            {showBack && (
              <button
                type="button"
                onClick={handleBack}
                aria-label="Go back"
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 focus:ring-2 focus:ring-accent/40 focus:outline-none md:h-9 md:w-9 ${
                  isGlassOverDark
                    ? 'border border-white/25 bg-white/12 text-white backdrop-blur-md hover:bg-white/24'
                    : 'text-navy hover:bg-navy-tint'
                }`}
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <Link
              to="/"
              onClick={() => handleDrawerNavigation('/')}
              className="group flex min-h-11 min-w-0 items-center gap-2.5 active:opacity-85 md:min-h-0"
            >
              <BrandMark priority transparent className="size-8 shrink-0 -translate-y-px sm:size-9" alt="" />
              <div className="min-w-0">
                <p
                  className={`truncate text-[15px] leading-tight font-semibold tracking-[-0.015em] transition-colors sm:text-[15.5px] ${
                    isGlassOverDark ? 'text-white' : 'text-navy'
                  }`}
                >
                  {systemName || SYSTEM_NAME}
                </p>
                <p
                  className={`truncate text-[10.5px] leading-tight font-medium transition-colors sm:text-[11px] ${
                    showBack ? 'md:hidden lg:block' : ''
                  } ${
                    isGlassOverDark ? 'text-white/80' : 'text-text-secondary'
                  }`}
                >
                  {shortLocation}
                </p>
              </div>
            </Link>
          </div>

          {/* Centered Floating Section Pill (Desktop & Tablet) */}
          <nav className={desktopNavClass} aria-label="Portal sections">
            {SECTIONS.map((section) => {
              const active = activeSection === section.key
              return (
                <Link
                  key={section.key}
                  to={section.to}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-full px-2 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors lg:px-4 lg:text-[13px] ${
                    isGlassOverDark
                      ? active
                        ? 'bg-white font-semibold text-[#0d281f] shadow-sm'
                        : 'text-white/90 hover:bg-white/14 hover:text-white'
                      : active
                        ? 'bg-accent text-accent-fg shadow-xs'
                        : 'text-navy hover:bg-navy-tint'
                  }`}
                >
                  {section.label}
                </Link>
              )
            })}
          </nav>

          {/* Right Controls */}
          <div className="col-start-2 flex shrink-0 items-center justify-end gap-1.5 sm:gap-2 lg:col-start-3">
            {user ? (
              <div className="relative hidden md:block">
                <button
                  ref={buttonRef}
                  type="button"
                  onClick={() => setOpen((current) => !current)}
                  aria-haspopup="menu"
                  aria-expanded={open}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors focus:ring-2 focus:ring-accent/40 focus:outline-none ${
                    isGlassOverDark
                      ? 'border border-white/25 bg-[#08201b]/48 text-white backdrop-blur-md hover:bg-[#08201b]/65'
                      : 'border border-border-strong bg-surface text-navy hover:bg-sidebar'
                  }`}
                >
                  <LayoutDashboard size={14} aria-hidden="true" />
                  <span className="max-w-[9rem] truncate">{user.name}</span>
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className={`transition-transform ${open ? 'rotate-180' : ''}`}
                  />
                </button>

                {open && (
                  <div
                    ref={menuRef}
                    role="menu"
                    className="absolute right-0 mt-2 w-60 overflow-hidden rounded-2xl border border-border-muted bg-surface/96 p-1.5 shadow-[0_18px_42px_rgba(15,23,42,0.18)] backdrop-blur-lg dark:shadow-[0_18px_42px_rgba(0,0,0,0.42)]"
                  >
                    <div className="border-b border-border-muted px-3.5 py-2.5">
                      <p className="truncate text-[13px] font-semibold text-navy">{user.name}</p>
                      <p className="truncate text-[11.5px] text-text-secondary">{user.roleName}</p>
                    </div>
                    <Link
                      to={landingRouteForRole(user.role)}
                      role="menuitem"
                      onClick={() => setOpen(false)}
                      className={itemClass}
                    >
                      <LayoutDashboard size={15} /> Go to my dashboard
                    </Link>
                    <button type="button" role="menuitem" onClick={handleSignOut} className={itemClass}>
                      <LogOut size={15} /> Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                to="/login"
                className={`hidden h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium whitespace-nowrap transition-colors focus:ring-2 focus:ring-accent/40 focus:outline-none md:inline-flex lg:px-4 lg:text-[13px] ${
                  isGlassOverDark
                    ? 'border border-white/28 bg-[#08201b]/46 text-white backdrop-blur-md hover:bg-white hover:text-[#0d281f]'
                    : 'border border-border-strong bg-surface text-navy hover:border-accent hover:bg-accent hover:text-accent-fg'
                }`}
              >
                <LogIn size={14} aria-hidden="true" className="shrink-0" />
                Sign in
              </Link>
            )}

            <ThemeToggle
              tone={isGlassOverDark ? 'header' : 'default'}
              className={
                isGlassOverDark
                  ? 'border border-white/25 bg-[#08201b]/46 text-white backdrop-blur-md hover:bg-white/20 hover:text-white'
                  : 'border border-border-muted bg-sidebar/75'
              }
            />

            <button
              ref={mobileMenuBtnRef}
              type="button"
              onClick={() => setOpen((current) => !current)}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={open ? 'Close menu' : 'Open menu'}
              className={`flex h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-95 focus:ring-2 focus:ring-accent/40 focus:outline-none md:hidden ${
                isGlassOverDark
                  ? 'border border-white/25 bg-[#08201b]/48 text-white backdrop-blur-md hover:bg-white/20'
                  : 'border border-border-muted bg-sidebar/80 text-navy hover:bg-navy-tint'
              }`}
            >
              {open ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>

      {/* Modern Mobile Landing Sidebar Drawer — smooth slide-in + swipe-to-dismiss */}
      <div
        className={`fixed inset-0 z-[60] transition-[opacity,visibility] duration-250 md:hidden ${
          open ? 'visible pointer-events-auto opacity-100' : 'invisible pointer-events-none opacity-0'
        }`}
        role="dialog"
        aria-modal={open ? 'true' : undefined}
        aria-hidden={!open}
        aria-label="Site menu"
      >
        {/* Scrim */}
        <button
          type="button"
          tabIndex={open ? 0 : -1}
          aria-label="Close menu"
          onClick={closeDrawer}
          className="absolute inset-0 h-full w-full cursor-default bg-[#04110d]/60 backdrop-blur-[3px]"
        />

        {/* Floating App-Style Sidebar Panel */}
        <aside
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          style={{
            transform: open
              ? `translate3d(${dragOffset}px, 0, 0)`
              : 'translate3d(105%, 0, 0)',
            transition: dragOffset > 0 ? 'none' : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="absolute top-0 right-0 bottom-0 flex h-[100dvh] w-[min(21.5rem,calc(100vw-2.25rem))] flex-col overflow-hidden rounded-l-[28px] border-l border-border-muted/80 bg-surface shadow-[-16px_0_48px_rgba(4,16,12,0.34)] will-change-transform dark:border-white/10 dark:shadow-[-16px_0_52px_rgba(0,0,0,0.62)]"
        >
          {/* Branded Coastal Emerald Top Masthead */}
          <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-[#07231c] via-[#0b2e24] to-[#061812] px-4 pb-4 text-white [padding-top:max(1rem,env(safe-area-inset-top))]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-10 -right-10 h-32 w-32 rounded-full bg-emerald-400/20 blur-2xl"
            />
            <div className="relative z-10 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <BrandMark transparent className="size-8 shrink-0" alt="" />
                <div className="min-w-0">
                  <p className="truncate text-[15.5px] leading-tight font-semibold tracking-[-0.015em] text-white">
                    {systemName || SYSTEM_NAME}
                  </p>
                  <p className="truncate text-[11px] font-medium text-emerald-100/80">
                    {shortLocation}
                  </p>
                </div>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                tabIndex={open ? 0 : -1}
                onClick={closeDrawer}
                aria-label="Close menu"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white transition-transform active:scale-95 hover:bg-white/20 focus:ring-2 focus:ring-emerald-300/60 focus:outline-none"
              >
                <X size={18} />
              </button>
            </div>

            <div className="relative z-10 mt-3 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/25 bg-emerald-400/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-100">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                RA 12009 Public Record
              </span>
              <span className="text-[10.5px] text-white/60">Swipe right to close</span>
            </div>
          </div>

          {/* Scrollable Navigation Body */}
          <div className="flex-1 overflow-y-auto overscroll-contain px-3.5 py-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <p className="px-2 pb-2 text-[10.5px] font-semibold tracking-[0.08em] text-text-faint uppercase">
              Explore Portal
            </p>
            <nav className="flex flex-col gap-1" aria-label="Portal sections">
              {drawerSections.map((section) => {
                const active = activeDrawerSection === section.key
                const Icon = section.icon
                return (
                  <Link
                    key={section.key}
                    to={section.to}
                    tabIndex={open ? 0 : -1}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => handleDrawerNavigation(section.to)}
                    className={`group flex min-h-[54px] items-center gap-3 rounded-2xl border px-3 py-2.5 transition-all active:scale-[0.985] ${
                      active
                        ? 'border-accent/25 bg-accent/10 text-navy shadow-[0_2px_10px_-6px_rgba(21,128,61,0.3)]'
                        : 'border-transparent text-navy hover:bg-sidebar'
                    }`}
                  >
                    <span
                      className={`flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                        active
                          ? 'bg-accent text-accent-fg shadow-xs'
                          : 'bg-sidebar text-text-secondary group-hover:bg-accent/10 group-hover:text-accent'
                      }`}
                    >
                      <Icon size={17} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-[14px] leading-tight ${
                          active ? 'font-semibold text-accent' : 'font-semibold text-navy'
                        }`}
                      >
                        {section.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[11.5px] text-text-secondary">
                        {section.description}
                      </span>
                    </span>
                    <ChevronRight
                      size={15}
                      aria-hidden="true"
                      className={`shrink-0 transition-transform ${
                        active ? 'text-accent' : 'text-text-faint group-hover:translate-x-0.5'
                      }`}
                    />
                  </Link>
                )
              })}
            </nav>

            {/* Quick Citizen Actions */}
            <p className="mt-5 px-2 pb-2 text-[10.5px] font-semibold tracking-[0.08em] text-text-faint uppercase">
              Quick Actions
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Link
                to="/?view=about#bidder"
                tabIndex={open ? 0 : -1}
                onClick={() => handleDrawerNavigation('/?view=about#bidder')}
                className="flex min-h-[68px] flex-col justify-between rounded-2xl border border-border-muted bg-sidebar/70 p-3 text-left transition-all active:scale-[0.98] hover:border-accent/35 hover:bg-sidebar"
              >
                <Building2 size={16} className="text-accent" aria-hidden="true" />
                <span className="mt-2 text-[12px] leading-tight font-semibold text-navy">
                  Bidder guide
                </span>
              </Link>
              <Link
                to="/?view=about#contact"
                tabIndex={open ? 0 : -1}
                onClick={() => handleDrawerNavigation('/?view=about#contact')}
                className="flex min-h-[68px] flex-col justify-between rounded-2xl border border-border-muted bg-sidebar/70 p-3 text-left transition-all active:scale-[0.98] hover:border-accent/35 hover:bg-sidebar"
              >
                <Flag size={16} className="text-accent" aria-hidden="true" />
                <span className="mt-2 text-[12px] leading-tight font-semibold text-navy">
                  Report an issue
                </span>
              </Link>
            </div>

            {/* Inline Theme Preference */}
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-border-muted bg-sidebar/60 px-3.5 py-2.5">
              <div>
                <p className="text-[12.5px] font-semibold text-navy">Appearance</p>
                <p className="text-[11px] text-text-secondary">Switch light or dark theme</p>
              </div>
              <ThemeToggle className="border border-border-muted bg-surface" />
            </div>
          </div>

          {/* Account Footer — safe-area aware */}
          <div className="shrink-0 border-t border-border-muted bg-sidebar/70 px-4 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {user ? (
              <>
                <div className="mb-3 flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/14 text-[12px] font-bold text-accent"
                  >
                    {getInitials(user.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-navy">{user.name}</p>
                    <p className="truncate text-[11.5px] text-text-secondary">{user.roleName}</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  <Link
                    to={landingRouteForRole(user.role)}
                    tabIndex={open ? 0 : -1}
                    onClick={() => handleDrawerNavigation(landingRouteForRole(user.role))}
                    className="flex min-h-11 items-center justify-center gap-2 rounded-full bg-accent px-4 py-2.5 text-[13.5px] font-semibold text-accent-fg shadow-xs transition-transform active:scale-[0.98]"
                  >
                    <LayoutDashboard size={15} /> Go to my dashboard
                  </Link>
                  <button
                    type="button"
                    tabIndex={open ? 0 : -1}
                    onClick={handleSignOut}
                    className="flex min-h-10 w-full items-center justify-center gap-2 rounded-full border border-border-strong bg-surface px-4 py-2 text-[13px] font-medium text-navy transition-colors active:scale-[0.98] hover:bg-sidebar"
                  >
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  tabIndex={open ? 0 : -1}
                  onClick={() => handleDrawerNavigation('/login')}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-full bg-accent px-4 py-2.5 text-[13.5px] font-semibold text-accent-fg shadow-xs transition-transform active:scale-[0.98]"
                >
                  <LogIn size={15} /> Sign in
                </Link>
                <p className="mt-2 text-center text-[11px] leading-relaxed text-text-secondary">
                  For officials &amp; accredited bidders. Public records need no account.
                </p>
              </>
            )}
          </div>
        </aside>
      </div>
    </>
  )
}
