import type { CozonacOrder } from '@prisma/client'
import PDFDocument from 'pdfkit'
import type { CozonacItem } from '../utils/cozonacOrders'
import { reportDestination } from '../utils/cozonacOrders'
import type { Overview, ReportGroup } from './cozonacOverview'

const date = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'medium' })
const generated = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'medium', timeStyle: 'short' })
const ink = '#18243b'
const muted = '#43526a'
const left = 36

function documentPdf(title: string, subtitle: string, columns: string[], groups: ReportGroup[], details: string[] = []) {
  const doc = new PDFDocument({ size: 'A4', margin: left, autoFirstPage: false, info: { Title: title } })
  doc.registerFont('Regular', require.resolve('@expo-google-fonts/roboto/400Regular/Roboto_400Regular.ttf'))
  doc.registerFont('Bold', require.resolve('@expo-google-fonts/roboto/700Bold/Roboto_700Bold.ttf'))
  const chunks: Buffer[] = []
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })
  const stamp = generated.format(new Date())
  let y = 0
  let page = 0
  const width = 523
  const column = columns.length === 4 ? 72 : 98
  const nameWidth = width - column * columns.length
  function newPage() {
    doc.addPage()
    doc.font('Bold').fontSize(23).fillColor(ink).text(title, left, 32, { width: width - 58 })
    doc.fontSize(10).fillColor(muted).text('Pag. ' + (++page), left + width - 55, 42, { width: 55, align: 'right' })
    doc.font('Regular').fontSize(11).text(subtitle, left, 69, { width })
    doc.text('Generat la ' + stamp + ' · ora României', left, 86, { width })
    y = 116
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
    const required = fullHeight <= 800 - 116 ? fullHeight : 53 + height(group.rows[0].name)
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
    reportDestination(order) + (order.address ? ' · ' + order.address : ''),
    order.clientName + (order.phone ? ' · ' + order.phone : ''),
    order.staffName && 'Preluată de ' + order.staffName,
    order.advance != null && 'Avans ' + order.advance.toLocaleString('ro-RO') + ' lei',
    order.cakeOrderNumber != null && 'Tort asociat #' + order.cakeOrderNumber,
    order.protocol && 'Protocol',
    order.notes,
  ].filter((line): line is string => !!line)
  return documentPdf('Comandă cozonaci #' + order.number + 'C',
    'Predare · ' + date.format(new Date(order.pickupDay)) + ' · ' + (order.pickupTime || 'Fără oră'),
    ['Bucăți'], [{
      label: 'Cozonaci', totals: [items.reduce((sum, item) => sum + item.quantity, 0)],
      rows: items.map(item => ({ key: item.key, name: item.name, values: [item.quantity] })),
    }], details)
}
