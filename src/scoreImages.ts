import type { ImageChoice, ImageSelection, ScoreImageRef, Sheet } from './types'

export const automaticImages: ImageSelection = { preference: 'auto', choices: {} }
export const imageChoices: ImageChoice[] = ['auto', 'original', 'cleaned', 'enhanced']

export function choiceFor(sheet: Sheet, selection: ImageSelection) {
  return selection.choices[sheet.id] ?? selection.preference
}

export function selectScoreImage(sheet: Sheet, selection: ImageSelection): Sheet {
  const choice = choiceFor(sheet, selection)
  const cleaned = sheet.cleanedImage ?? sheet.originalImage
  const selected = choice === 'original' ? sheet.originalImage : choice === 'enhanced' ? sheet.enhancedImage ?? cleaned : cleaned
  return { ...sheet, selectedExportImage: selected }
}

export function imageRefs(sheets: Sheet[]): ScoreImageRef[] {
  return sheets.map((sheet) => ({ sheet: sheet.id, image: sheet.selectedExportImage.id }))
}

export function enhancementBase(sheet: Sheet) {
  if (sheet.selectedExportImage.kind !== 'enhanced') return sheet.selectedExportImage
  return sheet.enhancement?.basis === 'original' ? sheet.originalImage : sheet.cleanedImage ?? sheet.originalImage
}
