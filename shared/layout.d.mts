import type { PdfOptions, Sheet } from '../src/types'
export type Placement = { id: string; x: number; y: number; width: number; height: number }
export type PdfLayout = {
  width: number; height: number; margin: number; contentWidth: number; pages: Placement[][]
  labels: Partial<Record<'title' | 'header' | 'footer', { y: number; height: number }>> & { numberY: number }
}
export function layoutSheets(sheets: Pick<Sheet, 'id' | 'width' | 'height'>[], settings: PdfOptions): PdfLayout
export function normalizePdfOptions(settings: PdfOptions): PdfOptions
