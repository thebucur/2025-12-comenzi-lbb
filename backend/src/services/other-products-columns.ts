import type PDFDocument from 'pdfkit'

// Keep a description separated by a blank line and a final quoted inscription
// outside the list. Neither is another item to be printed in a column.
export function productList(value: string) {
  const lines = value.trim().split(/\r\n?|\n/).map(line => line.trim())
  const title = lines[1] === '' ? lines.shift()! : ''
  const items = lines.filter(Boolean)
  const message = /^["„“«].*["“”»]$/.test(items[items.length - 1] ?? '') ? items.pop()! : ''
  return items.length >= 3 ? { title, items, message } : null
}

export function threeColumns<T>(items: T[]) {
  const cut = (index: number) => Math.ceil(items.length * index / 3)
  return [0, 1, 2].map(index => items.slice(cut(index), cut(index + 1)))
}

// The three columns share the existing highlighted field, leaving the photo area free.
export function drawProductList(
  doc: InstanceType<typeof PDFDocument>,
  list: NonNullable<ReturnType<typeof productList>>,
  width: number,
  bottom: number,
  style: { fontBold: string; labelColor: string; textColor: string },
): boolean {
  const x = doc.page.margins.left
  const padding = 4
  const gap = 10
  const columnWidth = (width - 2 * gap) / 3
  const label = 'Alte produse:'
  doc.font(style.fontBold).fontSize(12)
  const height = (text: string, w = width): number => doc.heightOfString(text, { width: w })
  const row = height('M')
  const heading = height(list.title ? label + ' ' + list.title : label) + row * 0.5
  const footer = list.message ? height(list.message) + row * 0.5 : 0
  const entries = list.items.map(text => ({ text, height: height(text, columnWidth) }))
  const pageBottom = doc.page.height - doc.page.margins.bottom
  const available = pageBottom - doc.page.margins.top - heading - footer - 2 * padding
  if (available < row || entries.some(item => item.height > available)) return false

  const tallest = (cols: typeof entries[]) =>
    Math.max(...cols.map(col => col.reduce((sum, item) => sum + item.height, 0)))
  let start = 0
  while (start < entries.length) {
    const room = bottom - doc.y - heading - footer - 2 * padding
    // Measure wrapped lines in the same font and width used to print them.
    // Never split an entry between columns, or discard a page of names.
    let count = Math.min(entries.length - start, 3 * Math.max(0, Math.floor(room / row)))
    let columns = threeColumns(entries.slice(start, start + count))
    while (count > 0 && tallest(columns) > room) {
      count--
      columns = threeColumns(entries.slice(start, start + count))
    }
    if (count > 0) {
      const last = start + count === entries.length
      const y = doc.y
      const end = y + heading + tallest(columns) + (last ? footer : 0)
      doc.save().rect(x - padding, y - padding, width + 2 * padding, end - y + 2 * padding)
        .fillAndStroke('#FFFF00', '#FFFF00').restore()
      doc.fillColor(style.labelColor).text(label, x, y, { width, continued: !!list.title })
      if (list.title) doc.fillColor(style.textColor).text(' ' + list.title, { width })
      doc.fillColor(style.textColor)
      columns.forEach((column, index) => {
        if (!column.length) return
        const text = column.map(item => item.text).join('\n')
        doc.text(text, x + index * (columnWidth + gap), y + heading, { width: columnWidth })
      })
      if (last && list.message) doc.text(list.message, x, end - footer + row * 0.5, { width })
      doc.x = x
      doc.y = end
      doc.moveDown(0.3)
      start += count
    }
    if (start < entries.length) {
      doc.addPage()
      bottom = pageBottom
    }
  }
  return true
}
