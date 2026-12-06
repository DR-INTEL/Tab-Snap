export type Roi = { x: number; y: number; w: number; h: number }
export type RegionResult = { candidates: { roi: Roi; time: number; support: number; score: number }[]; sampled: number }
export type Enhancement = {
  brightness: number; contrast: number; sharpness: number; threshold: number; cleanup: number; denoise: number
  grayscale: boolean; monochrome: boolean; invert: boolean
}
export type Sheet = {
  id: string; time: number; width: number; height: number; roi: Roi
  url: string; format: 'png' | 'jpg'; source: 'auto' | 'manual'; enhanced: boolean
  recoveredUrl?: string; flags?: ('reset' | 'gap' | 'cursor' | 'motion')[]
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
export type Prepared = { rows: Sheet[]; joins: Join[]; uncertain: number; layoutReview: number }
export type Project = {
  id: string; name: string; width: number; height: number; duration: number; fps: number
  displayAspect: number; rotation: number; fileSize: number; demo: boolean; videoUrl: string
  roi: Roi | null; sheets: Sheet[]; time: number
  thumbnail?: string; originals?: Sheet[]
}
export type Extraction = {
  samplingRate: number; similarity: number; localChange: number; stableDuration: number; minimumInterval: number
  ignoreCursor: boolean; consecutive: boolean; global: boolean; enhance: boolean; quality: 'lossless' | 'jpeg'
  recoverCursor: boolean; cursorSensitivity: number; overlap: number; motionConfidence: number
  direction: Direction; flagReset: boolean; filterTransitions: boolean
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
  enhancements: Record<string, Enhancement>; useRestored: boolean; time: number; view: 'extract' | 'edit' | 'pdf'
}
export type SavedProject = { id: string; name: string; created: string; modified: string }
export type RestoredProject = { project: Project; data: ProjectData; saved: SavedProject }
export type Range = { start: number; end: number }
export type Stats = { time: number; frames: number; extracted: number; duplicates: number }
export type Progress =
  | { type: 'opening'; code: string; percent?: number }
  | ({ type: 'progress'; token: string } & Stats)
  | { type: 'sheet'; token: string; sheet: Sheet }
  | { type: 'revision'; token: string; id: string; recoveredUrl?: string; flags: Sheet['flags'] }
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
  region(payload: { id: string }): Promise<RegionResult>
  duplicate(payload: { id: string; sheet: string }): Promise<Sheet>
  imageCrop(payload: { id: string; sheet: string; roi?: Roi }): Promise<Sheet>
  enhance(payload: { id: string; sheet: string; variant: boolean; options: Enhancement }): Promise<string>
  original(payload: { id: string; sheet: string }): Promise<string>
  job(payload: { token: string; action: 'pause' | 'resume' | 'cancel' }): Promise<void>
  prepare(payload: { id: string; ids: string[]; options: Extraction; overrides: Overrides; useRestored: boolean }): Promise<Prepared>
  exportPdf(payload: { id: string; ids: string[]; options: PdfOptions; titleGraphic?: string; graphics?: PdfGraphics; enhancements?: Record<string, Enhancement>; useRestored: boolean }): Promise<{ name: string; pages: number } | null>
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
