import { describe, expect, it } from 'vitest'
import { buildPrintHtml } from '../src/services/printService'
import { resolvePaper } from '../src/utils/printProfiles'

const custom = { customPaperWidthMm: 100, customPaperHeightMm: 150 }
const portrait = { widthIn: 4, heightIn: 6 }
const landscape = { widthIn: 6, heightIn: 4 }

describe('paper', () => {
  it('turns the paper to match the photo', () => {
    expect(resolvePaper({ paperSize: '5r', ...custom }, portrait)).toEqual({ widthIn: 5, heightIn: 7 })
    expect(resolvePaper({ paperSize: '5r', ...custom }, landscape)).toEqual({ widthIn: 7, heightIn: 5 })
  })
  it('leaves the paper to the print dialog on auto', () => {
    const paper = resolvePaper({ paperSize: 'auto', ...custom }, portrait)
    expect(paper).toBeNull()
    expect(buildPrintHtml('x', { photo: portrait, paper, fit: 'fill', copies: 1 })).toContain('size: portrait;')
  })
  it('prints one sheet per copy', () => {
    const html = buildPrintHtml('x', { photo: portrait, paper: null, fit: 'fill', copies: 3 })
    expect(html.match(/<img/g)).toHaveLength(3)
  })
})

it('keeps a 3 mm border for printers that cannot reach the paper edge', () => {
  const html = buildPrintHtml('x', { photo: portrait, paper: null, fit: 'margin', copies: 1 })
  expect(html).toContain('width: calc(100vw - 6mm); height: calc(100vh - 6mm)')
})
