import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

export default function CitationList({ citations }) {
  const [expandedKey, setExpandedKey] = useState(null)

  if (!Array.isArray(citations) || citations.length === 0) return null

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-text-faint">Sources:</span>
        {citations.map((cite) => {
          const key = cite.chunkKey ?? cite.sectionRef
          const isOpen = expandedKey === key
          return (
            <button
              key={key}
              type="button"
              onClick={() => setExpandedKey(isOpen ? null : key)}
              aria-expanded={isOpen}
              className="inline-flex items-center gap-1 rounded-full border border-info/30 bg-info/10 px-2.5 py-0.5 text-[11.5px] font-medium text-info transition-colors hover:bg-info/15"
            >
              <span>{cite.sectionRef}</span>
              {isOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
          )
        })}
      </div>

      {expandedKey && (() => {
        const selected = citations.find((c) => (c.chunkKey ?? c.sectionRef) === expandedKey)
        if (!selected) return null
        return (
          <div className="rounded-md border border-border-muted bg-sidebar/70 p-3 text-xs">
            <p className="font-semibold text-navy">
              {selected.law} — {selected.sectionRef}: {selected.title}
            </p>
            <p className="mt-1 max-w-[70ch] leading-relaxed text-text-secondary">{selected.excerpt}</p>
          </div>
        )
      })()}
    </div>
  )
}
