export function printProcurementWorksheet(title, detailRows, columns, rows, signatories) {
  const preview = window.open('', '_blank', 'popup')
  if (!preview) return false
  preview.opener = null
  const { document: doc } = preview
  doc.title = title
  const add = (parent, tag, text) => {
    const node = doc.createElement(tag)
    if (text != null) node.textContent = String(text)
    parent.append(node)
    return node
  }
  add(doc.head, 'style', '@page{size:A4 landscape;margin:16mm}body{font:11pt Arial,sans-serif;color:#172b4d}dt,th{font-weight:bold}dd{margin:0 0 7px;white-space:pre-wrap}table{width:100%;border-collapse:collapse;margin:16px 0 22px}th,td{border:1px solid #777;padding:8px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere}thead{display:table-header-group}tr{break-inside:avoid}footer{display:flex;gap:28px;flex-wrap:wrap}@media print{button{display:none}}')
  add(doc.body, 'h1', title)
  add(doc.body, 'p', 'BUDGETPRO working copy for review and signature')
  const print = add(doc.body, 'button', 'Print / Save as PDF')
  print.onclick = () => preview.print()
  const details = add(doc.body, 'dl')
  for (const [label, value] of detailRows) {
    add(details, 'dt', label)
    add(details, 'dd', value ?? '—')
  }
  if (columns.length) {
    const table = add(doc.body, 'table')
    const header = add(add(table, 'thead'), 'tr')
    for (const column of columns) add(header, 'th', column)
    const body = add(table, 'tbody')
    for (const values of rows) {
      const row = add(body, 'tr')
      for (const value of values) add(row, 'td', value ?? '—')
    }
  }
  const footer = add(doc.body, 'footer')
  for (const label of signatories) add(footer, 'p', `${label} ____________________`)
  return true
}
