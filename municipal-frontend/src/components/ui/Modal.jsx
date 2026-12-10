// ── Modal — small focused work only (System_Simplification Item 12) ────────────
// Use a modal ONLY for: confirming an action, entering a short reason, adding
// one simple item (a handful of fields), viewing brief information, or editing
// a short status detail.
//
// Do NOT place a long workflow form inside this component: development plans,
// AIP creation and project entry, procurement setup, bid evaluation, contract
// preparation, large document creation, multi-field user management, financial
// forms, and complex approval or review screens belong on a full page built
// with LargeFormPage.jsx instead. A scroll-heavy modal forces users to move up
// and down to understand the form and is unusable at larger text sizes.
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
const dialogStack = []
let initialOverflow = ''

const WIDTHS = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  '2xl': 'max-w-6xl',
}

export default function Modal({ id, title, subtitle, onClose, size = 'md', placement = 'responsive', floatingControls = null, children }) {
  const panelRef = useRef(null)
  const overlayRef = useRef(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  useEffect(() => {
    const overlay = overlayRef.current
    if (!dialogStack.length) initialOverflow = document.body.style.overflow
    dialogStack.push(overlay)
    const onKeyDown = (event) => {
      if (dialogStack.at(-1) !== overlay) return
      if (event.key === 'Escape') onCloseRef.current()
      if (event.key === 'Tab') {
        const controls = [...overlayRef.current?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') ?? []]
          .filter((element) => element.getClientRects().length > 0)
        const first = controls[0]
        const last = controls.at(-1)
        if (!first) { event.preventDefault(); return }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
          event.preventDefault(); last.focus()
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panelRef.current)) {
          event.preventDefault(); first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)

    // Focus moves into the dialog on open, so a keyboard user is not left
    // tabbing through the page behind it.
    const previousFocus = document.activeElement
    panelRef.current?.focus()

    // The page behind a modal must not scroll under it.
    document.body.style.overflow = 'hidden'

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      const index = dialogStack.indexOf(overlay)
      if (index >= 0) dialogStack.splice(index, 1)
      document.body.style.overflow = dialogStack.length ? 'hidden' : initialOverflow
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  return (
    <div
      id={id}
      ref={overlayRef}
      className={`fixed inset-0 z-50 flex justify-center bg-black/50 backdrop-blur-[2px] ${placement === 'centered' ? 'items-center p-3 sm:p-4' : 'items-end p-0 sm:items-center sm:p-4'}`}
      // Clicking the backdrop dismisses; clicking inside the panel must not,
      // which is why the check is against the event target itself.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        // ── The panel must never grow taller than the screen ──────────────────
        // `overflow-hidden` alone (with no height cap) let a long form grow
        // past the viewport and simply clip: the backdrop centres the panel, so
        // the overflow spilled equally off the top and bottom and there was no
        // way to reach it. Any modal taller than the screen was unusable.
        //
        // The cap subtracts the backdrop's own `p-4` (1rem each side). `dvh`
        // rather than `vh` because mobile browser chrome makes `100vh` taller
        // than what is actually visible.
        //
        // Scrolling belongs to the body below, not this element, so the header
        // stays pinned while the form moves under it.
        className={`flex max-h-[calc(100dvh-1rem)] w-full ${WIDTHS[size]} flex-col overflow-hidden border border-border-muted bg-surface shadow-xl focus:outline-none sm:max-h-[calc(100dvh-2rem)] ${placement === 'centered' ? 'rounded-xl' : 'rounded-t-xl sm:rounded-xl'}`}
      >
        {/* `shrink-0` rather than `sticky top-0`: the scroll container is the
            body below, not this panel, so the header is already pinned by the
            flex layout and has nothing to stick to. */}
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border-muted px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <h2 className="break-words text-[15px] font-semibold text-navy">{title}</h2>
            {subtitle && <p className="mt-1 text-[12.5px] leading-relaxed text-text-faint">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text-faint transition-colors hover:bg-navy-tint hover:text-navy sm:h-10 sm:w-10"
          >
            <X size={16} />
          </button>
        </header>
        {/* `min-h-0` is load-bearing: a flex child defaults to
            `min-height: auto`, which refuses to shrink below its content, so
            `overflow-y-auto` would never engage and the clipping would come
            straight back. */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">{children}</div>
      </div>
      {floatingControls}
    </div>
  )
}
