import type { CozonacOrder } from '@prisma/client'
import PDFDocument from 'pdfkit'
import type { CozonacItem } from '../utils/cozonacOrders'
import type { Overview, ReportGroup } from './cozonacOverview'
import type { DispatchSummary } from './cozonacDispatchSummary'

const date = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'medium' })
const generated = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'medium', timeStyle: 'short' })
const ink = '#18243b'
const muted = '#43526a'
const left = 36

function startPdf(title: string, created = new Date()) {
  const doc = new PDFDocument({ size: 'A4', layout: 'portrait', margin: left, autoFirstPage: false,
    info: { Title: title, CreationDate: created } })
  doc.registerFont('Regular', require.resolve('@expo-google-fonts/roboto/400Regular/Roboto_400Regular.ttf'))
  doc.registerFont('Bold', require.resolve('@expo-google-fonts/roboto/700Bold/Roboto_700Bold.ttf'))
  const chunks: Buffer[] = []
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })
  return { doc, result }
}

function documentPdf(title: string, subtitle: string, columns: string[], groups: ReportGroup[], details: string[] = [], destination?: string) {
  const { doc, result } = startPdf(title)
  const stamp = generated.format(new Date())
  let y = 0
  let page = 0
  const width = 523
  const column = columns.length === 4 ? 72 : 98
  const nameWidth = width - column * columns.length
  let contentTop = 116
  function newPage() {
    doc.addPage()
    doc.font('Bold').fontSize(23).fillColor(ink).text(title, left, 32, { width: width - 58 })
    doc.fontSize(10).fillColor(muted).text('Pag. ' + (++page), left + width - 55, 42, { width: 55, align: 'right' })
    if (destination) {
      doc.font('Bold').fontSize(23)
      const height = doc.heightOfString(subtitle, { width: width - 24 }) + doc.heightOfString(destination, { width: width - 24 }) + 26
      doc.rect(left, 70, width, height).fill('#e1e8f3')
      doc.fillColor(ink).text(subtitle, left + 12, 80, { width: width - 24 })
      doc.text(destination, left + 12, doc.y + 6, { width: width - 24 })
      contentTop = 70 + height + 36
    } else {
      doc.font('Regular').fontSize(11).text(subtitle, left, 69, { width })
    }
    doc.font('Regular').fontSize(11).fillColor(muted).text('Generat la ' + stamp + ' · ora României', left, contentTop - 30, { width })
    y = contentTop
  }
  function cells(values: (string | number)[], top: number, size: number) {
    values.forEach((value, i) => {
      let fontSize = size
      doc.font('Bold').fontSize(fontSize)
      while (doc.widthOfString(String(value)) > column - 10) doc.fontSize(--fontSize)
      doc.text(String(value), left + nameWidth + i * column, top, { width: column - 6, align: 'right' })
    })
  }
  function heading(group: ReportGroup, continued = false) {
    doc.rect(left, y, width, 29).fill('#e5ebf5')
    doc.font('Bold').fontSize(14).fillColor(ink).text(group.label + (continued ? ' (continuare)' : ''), left + 6, y + 6)
    y += 34
    doc.fontSize(11).fillColor(muted).text('Sortiment', left + 6, y)
    cells(columns, y, 11)
    y += 19
  }
  newPage()
  for (const detail of details) {
    doc.font('Regular').fontSize(13).fillColor(ink)
    if (y + doc.heightOfString(detail, { width }) > 800) newPage()
    doc.font('Regular').fontSize(13).fillColor(ink).text(detail, left, y, { width })
    y = doc.y + 6
  }
  for (const group of groups) {
    const height = (name: string) => doc.font('Bold').fontSize(16).heightOfString(name, { width: nameWidth - 12 }) + 13
    const fullHeight = 53 + group.rows.reduce((sum, row) => sum + height(row.name), 0) + 32
    // Keep a day or size on a single page whenever the entire table fits.
    const required = fullHeight <= 800 - contentTop ? fullHeight : 53 + height(group.rows[0].name)
    if (y + required > 800) newPage()
    heading(group)
    for (const [index, row] of group.rows.entries()) {
      const rowHeight = height(row.name)
      if (y + rowHeight + (index === group.rows.length - 1 ? 35 : 0) > 800) {
        newPage()
        heading(group, true)
      }
      doc.font('Bold').fontSize(16).fillColor(ink).text(row.name, left + 6, y + 5, { width: nameWidth - 12 })
      cells(row.values, y + 5, 16)
      y += rowHeight
      doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.5).stroke('#c4cbd7')
    }
    doc.rect(left, y, width, 32).fill('#f0f3f8')
    doc.font('Bold').fontSize(15).fillColor(ink).text('Total', left + 6, y + 6)
    cells(group.totals, y + 6, 16)
    y += 50
  }
  doc.end()
  return result
}

const fullDay = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'long' })

export function dispatchSummaryPdf(report: DispatchSummary) {
  // Use the source revision time so preview and print produce identical bytes.
  const { doc, result } = startPdf(report.subject, report.updatedAt)
  const day = fullDay.format(new Date(report.day))
  const width = 523
  const bottom = 800
  const band = 40
  const nameWidth = width - 124
  let page = 0
  let y = 0
  function newPage() {
    doc.addPage()
    doc.font('Bold').fontSize(11).fillColor(muted)
      .text('CENTRALIZARE MARFĂ  /  COZONACI', left, 32, { width })
      .text('Pag. ' + (++page), left, 32, { width, align: 'right' })
    doc.fillColor(ink).fontSize(28).text(report.location || day, left, 54, { width })
    if (report.location) doc.fontSize(18).text(day, left, doc.y + 3, { width })
    y = doc.y + 16
  }
  function heading(label: string, total: number, continued: boolean) {
    doc.rect(left, y, width, band).fill('#e1e8f3')
    doc.rect(left, y, 4, band).fill(ink)
    doc.font('Bold').fontSize(19).fillColor(ink)
      .text(label, left + 12, y + 8, { width: 250 })
      .text(total + (total === 1 ? ' bucată' : ' bucăți'), left + 250, y + 8, { width: width - 262, align: 'right' })
    if (continued) doc.fontSize(12).fillColor(muted).text('continuare', left + 154, y + 13, { width: 92 })
    y += band
  }
  newPage()
  for (const { label, total, rows } of report.groups) {
    for (const [index, row] of rows.entries()) {
      const height = doc.font('Bold').fontSize(18).heightOfString(row.name, { width: nameWidth }) + 14
      // Keep the interval with its first product and repeat it after a page break.
      const nextPage = y + (index === 0 ? band : 0) + height > bottom
      if (nextPage) newPage()
      if (index === 0 || nextPage) heading(label, total, index > 0)
      doc.font('Bold').fontSize(18).fillColor(ink).text(row.name, left + 12, y + 7, { width: nameWidth })
      doc.text(String(row.quantity), left + width - 100, y + 7, { width: 88, align: 'right' })
      y += height
      doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.6).stroke('#bcc7d6')
    }
    y += 14
  }
  doc.end()
  return result
}

export function overviewPdf(report: Overview) {
  const period = date.format(new Date(report.from)) + (report.from === report.to ? '' : ' - ' + date.format(new Date(report.to)))
  const mode = report.mode === 'ordered' ? 'Total comandat' : 'Necesar rămas'
  return documentPdf(report.kind === 'daily' ? 'Situație pe zile' : 'Necesar de producție',
    (report.kind === 'daily' ? 'Cozonaci' : mode) + ' · ' + period, report.columns, report.groups)
}

export function orderPdf(order: CozonacOrder) {
  const items = order.items as unknown as CozonacItem[]
  const details = [
    order.cancelledAt && 'Anulată · ' + generated.format(order.cancelledAt),
    order.address,
    order.clientName + (order.phone ? ' · ' + order.phone : ''),
    order.staffName && 'Preluată de ' + order.staffName,
    order.advance != null && 'Avans ' + order.advance.toLocaleString('ro-RO') + ' lei',
    order.cakeOrderNumber != null && 'Tort asociat #' + order.cakeOrderNumber,
    order.protocol && 'Protocol',
    order.notes,
  ].filter((line): line is string => !!line)
  return documentPdf('Comandă cozonaci #' + order.number + 'C',
    fullDay.format(new Date(order.pickupDay)) + ' · ' + (order.pickupTime || 'Fără oră'),
    ['Bucăți'], [{
      label: 'Cozonaci', totals: [items.reduce((sum, item) => sum + item.quantity, 0)],
      rows: items.map(item => ({ key: item.key, name: item.name, values: [item.quantity] })),
    }], details, order.method === 'delivery' ? 'Livrare la adresă' : 'Ridicare din ' + order.locationName)
}
