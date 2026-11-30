import { useEffect, useRef } from 'react'

// Scroll-reactive architectural atmosphere scoped inside `<main>` on public pages.
// Uses zero-filter radial gradients (no GPU-heavy CSS blur() layers) and avoids
// continuous scroll-RAF loops on coarse touch devices so iOS & Android scroll at 60fps+.
export default function PublicAmbientCanvas() {
  const barRef = useRef(null)
  const orb1Ref = useRef(null)
  const orb2Ref = useRef(null)
  const orb3Ref = useRef(null)
  const contourRef = useRef(null)
  const gridRef = useRef(null)

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const isTouch = window.matchMedia('(pointer: coarse)').matches
    let rafId = 0

    const update = () => {
      rafId = 0
      const scrollTop = window.scrollY || 0
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
      const p = Math.min(1, Math.max(0, scrollTop / maxScroll))

      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${p.toFixed(4)})`
      }

      // Skip decorative background parallax on mobile/touch or reduced-motion so
      // scrolling stays locked to native compositor speed.
      if (reducedMotion || isTouch) return

      if (orb1Ref.current) {
        orb1Ref.current.style.transform = `translate3d(${(p * 14).toFixed(2)}vw, ${(p * 22).toFixed(2)}vh, 0)`
      }
      if (orb2Ref.current) {
        orb2Ref.current.style.transform = `translate3d(${(p * -16).toFixed(2)}vw, ${(p * -12).toFixed(2)}vh, 0)`
      }
      if (orb3Ref.current) {
        orb3Ref.current.style.transform = `translate3d(${(p * 12).toFixed(2)}vw, ${(p * -16).toFixed(2)}vh, 0)`
      }
      if (contourRef.current) {
        contourRef.current.style.transform = `translate3d(0, ${(p * -14).toFixed(2)}vh, 0)`
      }
      if (gridRef.current) {
        gridRef.current.style.transform = `translate3d(0, ${(p * -36).toFixed(1)}px, 0)`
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
  }, [])

  return (
    <>
      {/* Thin scroll-progress hairline pinned to the top edge of the viewport */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2.5px] bg-transparent"
      >
        <div
          ref={barRef}
          className="h-full w-full origin-left bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-600 opacity-85"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>

      {/* Scroll-reactive backdrop strictly scoped inside the lifting <main> sheet */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
      >
        <div className="sticky top-0 h-[100svh] w-full overflow-hidden">
          {/* Soft coastal teal & emerald light fields via pure radial gradients (zero blur filter cost) */}
          <div
            ref={orb1Ref}
            className="absolute -top-28 -left-28 h-[38rem] w-[38rem] rounded-full opacity-90 dark:opacity-75"
            style={{
              background:
                'radial-gradient(circle, rgba(52, 211, 153, 0.14) 0%, rgba(52, 211, 153, 0.04) 44%, transparent 70%)',
            }}
          />
          <div
            ref={orb2Ref}
            className="absolute top-[18%] -right-32 h-[40rem] w-[40rem] rounded-full opacity-90 dark:opacity-70"
            style={{
              background:
                'radial-gradient(circle, rgba(45, 212, 191, 0.13) 0%, rgba(45, 212, 191, 0.03) 45%, transparent 70%)',
            }}
          />
          <div
            ref={orb3Ref}
            className="absolute -bottom-32 left-[18%] h-[34rem] w-[42rem] rounded-full opacity-85 dark:opacity-75"
            style={{
              background:
                'radial-gradient(circle, rgba(16, 185, 129, 0.10) 0%, rgba(56, 189, 248, 0.04) 45%, transparent 70%)',
            }}
          />

          {/* Topographic coastal contour lines */}
          <svg
            ref={contourRef}
            className="absolute inset-x-0 -top-20 h-[135vh] w-full text-emerald-950/[0.06] dark:text-emerald-300/[0.065]"
            viewBox="0 0 1440 1200"
            fill="none"
            preserveAspectRatio="xMidYMid slice"
          >
            <path
              d="M-80 210 C 260 110, 560 310, 920 220 C 1180 155, 1340 240, 1540 180"
              stroke="currentColor"
              strokeWidth="1.2"
            />
            <path
              d="M-80 265 C 280 165, 580 360, 940 270 C 1200 205, 1360 285, 1540 230"
              stroke="currentColor"
              strokeWidth="1"
            />
            <path
              d="M-80 540 C 240 460, 540 660, 880 560 C 1160 475, 1320 580, 1540 520"
              stroke="currentColor"
              strokeWidth="1.2"
            />
            <path
              d="M-80 600 C 260 520, 560 720, 900 620 C 1180 535, 1340 640, 1540 580"
              stroke="currentColor"
              strokeWidth="0.9"
            />
            <path
              d="M-80 880 C 310 780, 620 980, 980 890 C 1220 830, 1370 910, 1540 860"
              stroke="currentColor"
              strokeWidth="1.1"
            />
            <path
              d="M-80 945 C 330 845, 640 1045, 1000 955 C 1240 895, 1390 975, 1540 925"
              stroke="currentColor"
              strokeWidth="0.9"
            />
          </svg>

          {/* Architectural dot-grid softly masked toward center */}
          <div
            ref={gridRef}
            className="hidden md:block absolute inset-0 opacity-[0.42] dark:opacity-[0.28]"
            style={{
              backgroundImage:
                'radial-gradient(circle, rgba(20, 83, 45, 0.14) 1px, transparent 1px)',
              backgroundSize: '28px 28px',
              maskImage:
                'radial-gradient(ellipse 80% 70% at 50% 45%, #000 25%, transparent 100%)',
              WebkitMaskImage:
                'radial-gradient(ellipse 80% 70% at 50% 45%, #000 25%, transparent 100%)',
            }}
          />
        </div>
      </div>
    </>
  )
}
