import { NavLink } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen, User, LogOut, UserCircle, CircleHelp, X } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { GLOSSARY } from '../../config/glossary'

// Plain-language tooltips: a nav label keeps its short form for space, but
// hovering always reveals the expanded term ("Annual Procurement Plan (APP)
// Approvals"), so staff meet the full name where the work happens.
const expandedLabel = (label) => {
  let result = label
  for (const entry of Object.values(GLOSSARY)) {
    result = result.replace(new RegExp(`\\b${entry.short}\\b`, 'g'), `${entry.full} (${entry.short})`)
  }
  return result
}

// Shared sidebar shell used by every role. Content (title, nav sections) is
// passed in per role from src/config/navigation.js so the chrome stays
// identical everywhere.
//
// Collapsing keeps the icons and drops the labels rather than hiding the rail
// entirely: navigation stays one click away and the muscle memory of item
// position survives. The collapsed state is stored on the account, so it
// follows the user rather than the browser.
//
// ── THE ACCOUNT FOOTER ──────────────────────────────────────────────────────
// Profile and sign-out used to live in a dropdown in the top bar, which made
// them the only two destinations in the application that were not in the rail.
// They are navigation like everything else, so they are here.
//
// It sits at the *bottom of the scroll flow*, not pinned below it: `mt-auto`
// drops it to the foot of the rail when the nav is short, and it scrolls up
// with the rest when the nav is long. It used to be a `shrink-0` block outside
// the scroll container, which held it fixed while only the links above it
// moved — the thing this layout deliberately no longer does.
//
const initialsOf = (name = '') =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')

const itemClass = (collapsed, isActive) =>
  `relative flex items-center gap-3 rounded-md text-[13px] font-medium transition-colors ${
    collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5'
  } ${isActive ? 'bg-navy-tint text-navy' : 'text-text-secondary hover:bg-navy-tint/60 hover:text-navy'}`

export default function Sidebar({ brandTitle, brandSubtitle, sections, collapsed, onToggle, onLogout, onNavigate, onClose, navigationMode = 'desktop' }) {
  const { user } = useAuth()

  return (
    <aside
      // White, now that the page behind the content is faintly tinted — the rail
      // reads as its own panel rather than as a slightly different grey next to
      // another grey.
      className={`flex h-full shrink-0 flex-col border-border-muted bg-surface transition-[width] duration-200 ${
        navigationMode === 'mobile' ? 'w-full' : `border-r ${collapsed ? 'w-15' : 'w-60'}`
      }`}
    >
      <div
        className={`flex items-start gap-2 border-b border-border-muted px-3 py-3 ${
          collapsed ? 'justify-center' : 'justify-between'
        }`}
      >
        {!collapsed && (
          <div className="min-w-0">
            <p className="truncate text-body font-semibold text-navy">{brandTitle}</p>
            <p className="truncate text-[12px] text-text-faint">{brandSubtitle}</p>
          </div>
        )}
        {navigationMode === 'mobile' && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text-faint transition-colors hover:bg-navy-tint hover:text-navy"
          >
            <X size={18} />
          </button>
        )}
        {navigationMode !== 'mobile' && (
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-faint transition-colors hover:bg-navy-tint hover:text-navy"
          >
            {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        )}
      </div>

      <nav className="flex flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto p-2">
        {sections.map((section, index) => (
          <div
            key={section.heading ?? index}
            className={index > 0 ? 'border-t border-border-muted pt-3' : undefined}
          >
            {section.heading && !collapsed && (
              <p className="px-2 pb-1.5 text-[12px] font-medium tracking-[0.04em] text-text-faint uppercase">
                {section.heading}
              </p>
            )}
            <div className="flex flex-col gap-0.5">
              {section.items.map((item) => (
                <NavLink
                  key={`${item.href}:${item.label}`}
                  to={item.href}
                  onClick={onNavigate}
                  aria-label={item.pendingCount ? `${item.label}, ${item.pendingCount} pending items` : item.label}
                  title={`${expandedLabel(item.label)}${item.pendingCount ? ` (${item.pendingCount} pending)` : ''}`}
                  className={({ isActive }) => itemClass(collapsed, isActive)}
                >
                  <item.icon size={15} strokeWidth={2} className="shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                  {item.pendingCount > 0 && <span aria-hidden="true" className={`${collapsed ? 'absolute right-0 top-0 min-w-4 px-1 text-[10px]' : 'ml-auto min-w-5 px-1.5 text-[11px]'} rounded-full bg-danger/10 py-0.5 text-center font-semibold text-danger`}>{item.pendingCount > 99 ? '99+' : item.pendingCount}</span>}
                </NavLink>
              ))}
            </div>
          </div>
        ))}

        {user?.role !== 'vendor' && <div className="border-t border-border-muted pt-3">
          {!collapsed && (
            <p className="px-2 pb-1.5 text-[12px] font-medium tracking-[0.04em] text-text-faint uppercase">
              Support
            </p>
          )}
          <NavLink
            to="/help-guide"
            onClick={onNavigate}
            aria-label="Help and Guide"
            title={collapsed ? 'Help & Guide' : undefined}
            className={({ isActive }) => itemClass(collapsed, isActive)}
          >
            <CircleHelp size={15} strokeWidth={2} className="shrink-0" />
            {!collapsed && <span className="truncate">Help &amp; Guide</span>}
          </NavLink>
        </div>}

        {/* The account block. `mt-auto` sits it at the foot of the rail when the
            nav is short, and lets it scroll up with the links when the nav is
            long — it is part of the scroll flow, not pinned beneath it. The
            negative margins bleed the top border to the rail's edges, since the
            surrounding `<nav>` carries its own padding. */}
        <div className="mt-auto -mx-2 border-t border-border-muted px-2 pt-2">
          {!collapsed && (
            <div className="mb-1.5 flex items-center gap-2.5 px-1.5 py-1.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-accent-fg">
                {initialsOf(user?.name) || <UserCircle size={16} />}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[12px] font-semibold text-navy">{user?.name}</p>
                <p className="truncate text-[12px] text-text-faint">{user?.roleName}</p>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-0.5">
            <NavLink
              to="/profile"
              onClick={onNavigate}
              aria-label="My Profile"
              title={collapsed ? 'My Profile' : undefined}
              className={({ isActive }) => itemClass(collapsed, isActive)}
            >
              <User size={15} strokeWidth={2} className="shrink-0" />
              {!collapsed && <span className="truncate">My Profile</span>}
            </NavLink>

            <button
              type="button"
              onClick={onLogout}
              title={collapsed ? 'Log out' : undefined}
              className={`flex items-center gap-2.5 rounded-md text-[12px] font-medium text-danger transition-colors hover:bg-danger/10 ${
                collapsed ? 'justify-center px-0 py-2' : 'px-2.5 py-2'
              }`}
            >
              <LogOut size={15} strokeWidth={2} className="shrink-0" />
              {!collapsed && <span className="truncate">Log out</span>}
            </button>
          </div>
        </div>
      </nav>
    </aside>
  )
}
