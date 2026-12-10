import { CheckSquare, Square } from 'lucide-react'

const INTERNAL_TOOL_LABELS = {
  get_department_and_division_pools: 'Department & Division Budget Pools lookup',
  get_market_scoping_diagnostics: 'Market Scoping diagnostics check',
  check_app_entry_compliance: 'PPMP / APP compliance check',
  get_pr_bottlenecks_and_splitting: 'Purchase Requisition bottleneck & splitting scan',
  simulate_budget_shift: 'What-If budget shift simulation',
  search_statutory_policy: 'RA 12009 / LGC statutory policy lookup',
}

function sanitizeDisplayText(raw = '') {
  let out = String(raw ?? '')
  for (const [fnName, friendly] of Object.entries(INTERNAL_TOOL_LABELS)) {
    out = out.replaceAll(fnName, friendly)
  }
  return out
}

function renderInline(text, keyPrefix = 'in') {
  const tokens = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g
  let lastIdx = 0
  let match
  let idx = 0

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(text.slice(lastIdx, match.index))
    }
    const raw = match[0]
    if (raw.startsWith('`')) {
      tokens.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="rounded bg-sidebar px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-navy"
        >
          {raw.slice(1, -1)}
        </code>
      )
    } else if (raw.startsWith('**')) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-navy">
          {raw.slice(2, -2)}
        </strong>
      )
    } else if (raw.startsWith('*')) {
      tokens.push(
        <em key={`${keyPrefix}-i-${idx}`} className="italic text-text-secondary">
          {raw.slice(1, -1)}
        </em>
      )
    }
    idx += 1
    lastIdx = re.lastIndex
  }

  if (lastIdx < text.length) {
    tokens.push(text.slice(lastIdx))
  }
  return tokens
}

export default function AiMarkdown({ content, streaming = false }) {
  const clean = sanitizeDisplayText(content)
  if (!clean.trim()) return null

  const lines = clean.split(/\r?\n/)
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    if (/^[-_*]{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-border-muted" />)
      i += 1
      continue
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1].length
      const titleText = headingMatch[2].trim()
      if (level <= 3) {
        blocks.push(
          <h3
            key={`h-${i}`}
            className="mt-3.5 mb-1.5 border-b border-border-muted/60 pb-1 text-[13.5px] font-semibold text-navy first:mt-0"
          >
            {renderInline(titleText, `h-${i}`)}
          </h3>
        )
      } else {
        blocks.push(
          <h4 key={`h-${i}`} className="mt-2.5 mb-1 text-[13px] font-semibold text-navy">
            {renderInline(titleText, `h-${i}`)}
          </h4>
        )
      }
      i += 1
      continue
    }

    // Checklist block (- [ ] or - [x])
    if (/^[-*]\s+\[[ xX]\]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^[-*]\s+\[[ xX]\]\s+/.test(lines[i].trim())) {
        const cur = lines[i].trim()
        const checked = /^[-*]\s+\[[xX]\]/.test(cur)
        const itemText = cur.replace(/^[-*]\s+\[[ xX]\]\s+/, '')
        items.push({ checked, text: itemText, idx: i })
        i += 1
      }
      blocks.push(
        <ul key={`chk-${items[0].idx}`} className="my-2 space-y-1.5 rounded-md border border-border-muted bg-sidebar/40 px-3 py-2.5">
          {items.map((item) => (
            <li key={item.idx} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-navy">
              {item.checked ? (
                <CheckSquare size={14} className="mt-0.5 shrink-0 text-success" />
              ) : (
                <Square size={14} className="mt-0.5 shrink-0 text-accent" />
              )}
              <span>{renderInline(item.text, `chk-${item.idx}`)}</span>
            </li>
          ))}
        </ul>
      )
      continue
    }

    // Unordered list (* or - with optional indentation)
    if (/^(\s*)[*-]\s+/.test(line) && !/^[-_*]{3,}$/.test(trimmed)) {
      const items = []
      while (
        i < lines.length &&
        /^(\s*)[*-]\s+/.test(lines[i]) &&
        !/^[-*]\s+\[[ xX]\]\s+/.test(lines[i].trim())
      ) {
        const indent = lines[i].match(/^(\s*)/)[1].length
        const itemText = lines[i].trim().replace(/^[*-]\s+/, '')
        items.push({ nested: indent >= 2, text: itemText, idx: i })
        i += 1
      }
      blocks.push(
        <ul key={`ul-${items[0].idx}`} className="my-1.5 space-y-1.5 pl-4 text-[13px] leading-relaxed text-text-secondary">
          {items.map((item) => (
            <li
              key={item.idx}
              className={`list-disc ${item.nested ? 'ml-4 text-[12.5px]' : ''}`}
            >
              {renderInline(item.text, `ul-${item.idx}`)}
            </li>
          ))}
        </ul>
      )
      continue
    }

    // Numbered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^\d+\.\s+/, '')
        items.push({ text: itemText, idx: i })
        i += 1
      }
      blocks.push(
        <ol key={`ol-${items[0].idx}`} className="my-1.5 list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-text-secondary">
          {items.map((item) => (
            <li key={item.idx}>{renderInline(item.text, `ol-${item.idx}`)}</li>
          ))}
        </ol>
      )
      continue
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !/^[-_*]{3,}$/.test(lines[i].trim()) &&
      !/^(\s*)[*-]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim())
      i += 1
    }
    const paraText = paraLines.join(' ')
    const isDisclaimer = /^\*?(?:disclaimer|advisory note):/i.test(paraText)
    blocks.push(
      <p
        key={`p-${i}`}
        className={
          isDisclaimer
            ? 'mt-3 rounded border border-border-muted bg-sidebar/50 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-text-faint'
            : 'my-1.5 text-[13px] leading-relaxed text-navy first:mt-0 last:mb-0'
        }
      >
        {renderInline(paraText, `p-${i}`)}
      </p>
    )
  }

  return (
    <div className="space-y-0.5">
      {blocks}
      {streaming && (
        <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent align-middle" />
      )}
    </div>
  )
}
