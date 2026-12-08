import type { PdfLayout } from '../shared/layout.mjs'

export type Roi = { x: number; y: number; w: number; h: number }
export type RegionResult = { candidates: { roi: Roi; time: number; support: number; score: number }[]; sampled: number }
export type Enhancement = {
  brightness: number; contrast: number; sharpness: number; threshold: number; cleanup: number; denoise: number
  grayscale: boolean; monochrome: boolean; invert: boolean
}
export type ImageKind = 'original' | 'analysis' | 'cleaned' | 'enhanced' | 'stitched'
export type ScoreAsset = {
  id: string; kind: ImageKind; url: string; width: number; height: number; format: 'png' | 'jpg'
}
export type ImageChoice = 'auto' | 'original' | 'cleaned' | 'enhanced'
export type ImageSelection = { preference: ImageChoice; choices: Record<string, ImageChoice> }
export type ScoreImageRef = { sheet: string; image: string }
export type Sheet = {
  id: string; time: number; width: number; height: number; roi: Roi
  format: 'png' | 'jpg'; source: 'auto' | 'manual'; enhanced: boolean
  originalImage: ScoreAsset; analysisImage?: ScoreAsset; cleanedImage?: ScoreAsset; enhancedImage?: ScoreAsset
  selectedExportImage: ScoreAsset; enhancement?: { options: Enhancement; basis: ImageKind }
  flags?: ('reset' | 'gap' | 'cursor' | 'motion' | 'clean')[]
  rootId?: string; imageCrop?: Roi
}
export type Mode = 'pages' | 'cursor' | 'viewport' | 'scroll' | 'auto' | 'manual'
export type Direction = 'auto' | 'left' | 'right' | 'up' | 'down' | 'x' | 'y'
export type Detection = {
  mode: Exclude<Mode, 'auto' | 'manual'> | 'unknown'; confidence: number
  flags: string[]; axis: 'x' | 'y' | 'unknown'
}
export type Join = {
  a: string; b: string; from: number; to: number; type: 'join' | 'same' | 'break' | 'split'
  dx?: number; dy: number; scale: number; score?: number; cost?: number; manual?: boolean
}
export type Overrides = Record<string, { split: true } | { dx: number; dy: number; scale: number }>
export type Prepared = { rows: Sheet[]; joins: Join[]; uncertain: number; layoutReview: number; inputs?: ScoreImageRef[] }
export type Project = {
  id: string; name: string; width: number; height: number; duration: number; fps: number
  displayAspect: number; rotation: number; fileSize: number; demo: boolean; videoUrl: string
  roi: Roi | null; sheets: Sheet[]; time: number
  thumbnail?: string; originals?: Sheet[]
}
export type Extraction = {
  samplingRate: number; similarity: number; localChange: number; stableDuration: number; minimumInterval: number
  ignoreCursor: boolean; consecutive: boolean; global: boolean; enhance: boolean; quality: 'lossless' | 'jpeg'
  recoverCursor: boolean | 'auto'; cursorSensitivity: number; overlap: number; motionConfidence: number
  direction: Direction; flagReset: boolean; filterTransitions: boolean
  surface: 'auto' | 'ordinary' | 'transparent'
  presence: boolean; presenceThreshold: number; normalizeHighlight: boolean
  backgroundSuppression: number; localContrast: number; keepCandidates: boolean; cleanOutput: boolean
}
export type PdfOptions = {
  paper: 'a4' | 'letter' | 'custom'; orientation: 'portrait' | 'landscape'
  margin: number; spacing: number; scale: number; title: string; numbered: boolean
  author?: string; header?: string; footer?: string
  paperWidth?: number; paperHeight?: number
  margins?: Partial<Record<'top' | 'right' | 'bottom' | 'left', number>>
  rows?: Record<string, { breakBefore?: boolean; scale?: number; spacing?: number }>
  order?: string[]
}
export type PdfGraphics = Partial<Record<'title' | 'header' | 'footer', string>>
export type ProjectData = {
  name: string; roi: Roi | null; mode: Mode; settings: Extraction; detection: Detection | null
  pdf: PdfOptions; sheetIds: string[]; prepared?: Prepared; overrides: Overrides
  imageSelection: ImageSelection; time: number; view: 'extract' | 'edit' | 'pdf'
}
export type SavedProject = { id: string; name: string; created: string; modified: string }
export type RestoredProject = { project: Project; data: ProjectData; saved: SavedProject }
export type Range = { start: number; end: number }
export type Stats = { time: number; frames: number; extracted: number; duplicates: number; noScore?: number; uncertain?: number }
export type ScoreCandidate = { time: number; confidence: number; reason: 'short' | 'uncertain' }
export type ScorePreview = {
  time: number; confidence: number; status: 'valid' | 'uncertain' | 'absent'; transparent: boolean
  state: 'noScore' | 'stable' | 'change' | 'confirmed' | 'transition'
  reason: 'masked' | 'fade' | 'duplicate' | 'waiting' | 'confirmed' | 'uncertain' | 'absent'
  similarity?: number; coverage?: number
  cursor: [number, number][]; highlights: [number, number][]; bounds: [number, number]
  original: string; normalized: string; features: string
}
export type Progress =
  | { type: 'opening'; code: string; percent?: number }
  | ({ type: 'progress'; token: string } & Stats)
  | { type: 'sheet'; token: string; sheet: Sheet }
  | { type: 'candidate'; token: string; candidate: ScoreCandidate }
  | { type: 'done' | 'cancelled' | 'error'; token: string; code?: string }

export interface TabSnapClient {
  pick(): Promise<Project | null>
  drop(file: File): Promise<Project>
  demo(): Promise<Project>
  proxy(payload: { id: string }): Promise<string>
  capture(payload: { id: string; time: number; roi: Roi; options: Extraction }): Promise<Sheet>
  step(payload: { id: string; time: number; direction: -1 | 1 }): Promise<number>
  recrop(payload: { id: string; sheet: string; roi: Roi }): Promise<Sheet>
  discard(payload: { id: string; ids: string[] }): Promise<void>
  retain(payload: { id: string; ids: string[] }): Promise<void>
  analyze(payload: { id: string; roi: Roi; options: Extraction & { mode: Mode }; range?: Range }): Promise<string>
  detect(payload: { id: string; roi: Roi; options: Extraction; range?: Range }): Promise<Detection>
  scorePreview(payload: { id: string; roi: Roi; options: Extraction; time: number }): Promise<ScorePreview>
  region(payload: { id: string }): Promise<RegionResult>
  duplicate(payload: { id: string; sheet: string }): Promise<Sheet>
  imageCrop(payload: { id: string; sheet: string; roi?: Roi }): Promise<Sheet>
  enhance(payload: { id: string; sheet: string; image: string; options: Enhancement }): Promise<string>
  applyEnhancement(payload: { id: string; images: ScoreImageRef[]; options: Enhancement }): Promise<Sheet[]>
  original(payload: { id: string; sheet: string }): Promise<string>
  job(payload: { token: string; action: 'pause' | 'resume' | 'cancel' }): Promise<void>
  prepare(payload: { id: string; images: ScoreImageRef[]; options: Extraction; overrides: Overrides }): Promise<Prepared>
  exportPdf(payload: { id: string; images: ScoreImageRef[]; layout: PdfLayout; options: PdfOptions; graphics: PdfGraphics }): Promise<{ name: string; pages: number } | null>
  saveProject(payload: { id: string; key?: string; data: ProjectData }): Promise<SavedProject>
  projects(): Promise<SavedProject[]>
  openProject(payload: { key: string }): Promise<RestoredProject>
  deleteProject(payload: { key: string }): Promise<void>
  reset(): Promise<void>
  relink(file?: File): Promise<Project | null>
  onProgress(callback: (event: Progress) => void): () => void
  language(locale: 'en-US' | 'zh-CN'): Promise<void>
}

type DesktopAction = 'open' | 'projects' | 'save' | 'pdf' | 'preferences' | 'about' | 'close'
export type DesktopInfo = { version: string; sample: boolean; language: 'en-US' | 'zh-CN'; bootMilliseconds?: number }

declare global {
  interface Window {
    tabSnap?: TabSnapClient & {
      window(action: 'minimize' | 'maximize' | 'close' | 'quit'): Promise<void>
      system(): Promise<DesktopInfo>
      cache(action: 'status' | 'clear'): Promise<{ bytes: number }>
      licenses(): Promise<string>
      onAction(callback: (action: DesktopAction) => void): () => void
    }
  }
}
