import assert from 'node:assert/strict'
import test from 'node:test'
import PDFDocument from 'pdfkit'
import { drawProductList, productList, threeColumns } from '../src/services/other-products-columns'

test('three columns keep the title, inscription and original product order', () => {
  const list = productList('Pachet\r\n\r\nA\r\nB\r\nC\r\nD\r\n„La mulți ani!”')
  assert.deepEqual(list, { title: 'Pachet', items: ['A', 'B', 'C', 'D'], message: '„La mulți ani!”' })
  assert.deepEqual(threeColumns(list!.items), [['A', 'B'], ['C'], ['D']])
  assert.equal(productList('A\nB\n"Mesaj"'), null)
})

test('PDF pagination keeps the photo margin and handles oversized items without looping', () => {
  const doc = new PDFDocument({ margin: 40, bufferPages: true })
  doc.resume()
  const style = { fontBold: 'Helvetica-Bold', labelColor: '#000000', textColor: '#111111' }
  const bottom = doc.page.height - doc.page.margins.bottom
  doc.y = bottom - 2
  const items = Array.from({ length: 240 }, (_, i) => 'Produs ' + i)
  assert.ok(drawProductList(doc, { title: 'Tort', items, message: '"Final"' }, 320, bottom, style))
  assert.ok(doc.bufferedPageRange().count > 2)
  assert.equal(doc.x, 40)
  assert.equal(drawProductList(doc, { title: '', items: ['x'.repeat(8000)], message: '' }, 320, bottom, style), false)
  doc.end()
})
