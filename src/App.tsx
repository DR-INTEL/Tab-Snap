import { client, desktop } from './client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowDownToLine, Camera, Check, CheckCircle2, Crop, FileText, FolderOpen, Images, Languages, Merge, Minus, Redo2, ScanLine, ShieldCheck, Square, Undo2, X } from 'lucide-react'
import defaults from '../shared/defaults.json'
import { layoutSheets, normalizePdfOptions } from '../shared/layout.mjs'
import { clock, errorKey, useI18n, type Locale } from './i18n'
import { orderedSheets, PdfPreview, pdfGraphics } from './PdfPreview'
import { ProjectPanel } from './ProjectPanel'
import { SheetsPanel } from './SheetsPanel'
import { VideoPanel, type Player } from './VideoPanel'
import { IconButton, Modal, Numeric } from './ui'
import { SheetReview, StitchReview } from './ReviewDialogs'
import { ScoreInspector } from './ScoreInspector'
import { ExportImagesPanel } from './ExportImages'
import { automaticImages, choiceFor, enhancementBase, imageRefs, selectScoreImage } from './scoreImages'
import { canRememberVideo, chooseVideoReference, existingVideoReference, forgetVideo, rememberVideo } from './videoReference'
import type { DesktopInfo, Detection, Enhancement, Extraction, ImageChoice, ImageSelection, Mode, Overrides, PdfOptions, Prepared, Project, ProjectData, Range, RegionResult, Roi, SavedProject, ScoreCandidate, ScoreImageRef, ScorePreview, Sheet, Stats } from './types'

type Job = { token?: string; range: Range; replaced: string[]; received: boolean; project: string; autoPrepare: boolean }
type Status = 'idle' | 'starting' | 'running' | 'paused' | 'stopping' | 'done' | 'cancelled' | 'error'
const initialExtraction = defaults.extraction as Extraction
const initialPdf = defaults.pdf as PdfOptions
type Edits = { sheets: Sheet[]; prepared: Prepared | null; overrides: Overrides; pdf: PdfOptions; imageSelection: ImageSelection }
const recentKey = 'tabsnap-active-project'

function sameImages(a: ScoreImageRef[] | undefined, b: ScoreImageRef[]) {
  return a?.length === b.length && b.every(({ sheet, image }, index) => a[index].sheet === sheet && a[index].image === image)
}

export default function App() {
  const { t, count, locale, setLocale, bytes } = useI18n()
  const [project, setProject] = useState<Project | null>(null)
  const [sheets, setSheets] = useState<Sheet[]>([])
  const [roi, setRoi] = useState<Roi | null>(null)
  const [draw, setDraw] = useState(false)
  const [time, setTime] = useState(0)
  const [seekTarget, setSeekTarget] = useState<{ time: number } | null>(null)
  const [opening, setOpening] = useState('')
  const [upload, setUpload] = useState<number>()
  const [notice, setNotice] = useState<{ error?: boolean; key: string; values?: Record<string, number | string> } | null>(null)
  const [view, setView] = useState<ProjectData['view']>('extract')
  const [mode, setMode] = useState<Mode>('pages')
  const [settings, setSettings] = useState<Extraction>(initialExtraction)
  const [pdf, setPdf] = useState<PdfOptions>(initialPdf)
  const [current, setCurrent] = useState<string | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [inspect, setInspect] = useState<Sheet | null>(null)
  const [recrop, setRecrop] = useState<{ sheet: Sheet; before: Roi | null } | null>(null)
  const [working, setWorking] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [state, setState] = useState<Status>('idle')
  const [stats, setStats] = useState<Stats | null>(null)
  const [range, setRange] = useState<Range | null>(null)
  const [test, setTest] = useState<Range | null>(null)
  const [pixelRegion, setPixelRegion] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [autoPrepare, setAutoPrepare] = useState(false)
  const [preferences, setPreferences] = useState(false)
  const [detection, setDetection] = useState<Detection | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [imageSelection, setImageSelection] = useState<ImageSelection>(automaticImages)
  const [boundary, setBoundary] = useState<number | null>(null)
  const [revision, setRevision] = useState(0)
  const [overrides, setOverrides] = useState<Overrides>({})
  const [alignIssue, setAlignIssue] = useState('')
  const [isTest, setIsTest] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState<(() => void) | null>(null)
  const [region, setRegion] = useState<RegionResult | null>(null)
  const [candidate, setCandidate] = useState(0)
  const [recommending, setRecommending] = useState(false)
  const [scoreCandidates, setScoreCandidates] = useState<ScoreCandidate[]>([])
  const [scorePreview, setScorePreview] = useState<ScorePreview | null>(null)
  const [previewingScore, setPreviewingScore] = useState(false)
  const [past, setPast] = useState<Edits[]>([])
  const [future, setFuture] = useState<Edits[]>([])
  const [projects, setProjects] = useState<SavedProject[] | null>(null)
  const [saved, setSaved] = useState<SavedProject | null>(null)
  const [projectName, setProjectName] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [deleteProject, setDeleteProject] = useState<SavedProject | null>(null)
  const [editMerged, setEditMerged] = useState(false)
  const [system, setSystem] = useState<DesktopInfo>()
  const [about, setAbout] = useState(false)
  const [licenses, setLicenses] = useState<string>()
  const [cache, setCache] = useState<number>()
  const [cacheBusy, setCacheBusy] = useState(false)
  const [exit, setExit] = useState(false)
  const originals = useRef(new Map<string, Sheet>())
  const sourceReference = useRef<FileSystemFileHandle | null>(null)
  const referenceKey = useRef<string | null>(null)
  const savedSnapshot = useRef<ProjectData | undefined>(undefined)
  const savePromise = useRef<Promise<boolean> | null>(null)
  const restoreTime = useRef(0)
  const player = useRef<Player>(null)
  const job = useRef<Job | null>(null)
  const initialized = useRef(false)
  const active = ['starting', 'running', 'paused', 'stopping'].includes(state)
  const canCapture = Boolean(project?.videoUrl && roi && !opening && !working && !exporting)
  const effectiveMode = mode === 'auto' ? detection?.mode : mode
  const canAnalyze = canCapture && !active && !recrop && effectiveMode !== undefined && !['manual', 'unknown'].includes(effectiveMode)
  const locked = active || working || exporting || Boolean(opening)
  const sources = useMemo(() => sheets.map((sheet) => selectScoreImage(sheet, imageSelection)), [sheets, imageSelection])
  const sourceImages = useMemo(() => imageRefs(sources), [sources])
  const arranged = prepared && sameImages(prepared.inputs, sourceImages) ? prepared : null
  const rows = useMemo(() => arranged ? arranged.rows.map((sheet) => selectScoreImage(sheet, imageSelection)) : sources,
    [arranged, sources, imageSelection])
  const pdfSheets = useMemo(() => orderedSheets(rows, pdf.order), [rows, pdf.order])
  const pdfImages = useMemo(() => imageRefs(pdfSheets), [pdfSheets])
  const pdfOptions = useMemo(() => normalizePdfOptions(pdf), [pdf])
  const layout = useMemo(() => layoutSheets(pdfSheets.map(({ id, selectedExportImage: { width, height } }) => ({ id, width, height })), pdfOptions),
    [pdfSheets, pdfOptions])
  const graphics = useMemo(() => pdfGraphics(pdfOptions, layout), [pdfOptions, layout])
  const editSheets = arranged && !editMerged ? sources : pdfSheets
  const suggested = region?.candidates[candidate]
  const extractionRoi = recrop ? recrop.before : roi
  const snapshot = useMemo<ProjectData | undefined>(() => project ? ({
    name: projectName, roi: extractionRoi, mode, settings, detection, pdf, sheetIds: sheets.map(({ id }) => id),
    prepared: arranged ?? undefined, overrides, imageSelection, time: restoreTime.current, view,
  }) : undefined, [project, projectName, extractionRoi, mode, settings, detection, pdf, sheets, arranged, overrides, imageSelection, view])
  const dirty = snapshot !== savedSnapshot.current && Boolean(snapshot && (saved || roi || sheets.length))
  const hasSample = desktop ? system?.sample === true : true

  function error(cause: unknown) { setNotice({ error: true, key: errorKey(cause) }) }
  function seek(at: number) { restoreTime.current = at; setTime(at); setSeekTarget({ time: at }) }
  function selectView(next: ProjectData['view']) {
    if (next !== 'extract') player.current?.pause()
    setChosen(new Set())
    setView(next)
  }

  function resetHistory() { setPast([]); setFuture([]); originals.current = new Map() }
  function editState(): Edits { return { sheets, prepared, overrides, pdf, imageSelection } }
  function checkpoint() {
    setPast((entries) => [...entries.slice(-23), editState()])
    setFuture([])
  }
  function history(direction: 'undo' | 'redo') {
    const stack = direction === 'undo' ? past : future
    const item = stack.at(-1)
    if (!item || locked || recrop) return
    if (direction === 'undo') { setPast(past.slice(0, -1)); setFuture([...future, editState()]) }
    else { setFuture(future.slice(0, -1)); setPast([...past, editState()]) }
    setSheets(item.sheets); setPrepared(item.prepared); setOverrides(item.overrides)
    setPdf(item.pdf); setImageSelection(item.imageSelection); setEditMerged(Boolean(item.prepared))
    setChosen(new Set()); setCurrent(null); setBoundary(null)
  }

  function changeRoi(next: Roi | null) {
    setRoi(next)
    if (!recrop) { setRegion(null); setDetection(null); setScoreCandidates([]) }
  }

  async function getRegion(id: string, navigate: boolean) {
    setRecommending(true)
    setRegion(null)
    setCandidate(0)
    try {
      const result = await client.region({ id })
      setRegion(result)
      if (navigate && result.candidates[0]) seek(result.candidates[0].time)
    } catch (cause) { error(cause) }
    finally { setRecommending(false) }
  }

  async function load(action: () => Promise<Project | null>, remembered = false) {
    if (active || working || opening || exporting) return
    player.current?.pause()
    setNotice(null)
    setOpening('opening')
    try {
      const result = await action()
      if (!result) return
      if (!remembered) sourceReference.current = null
      referenceKey.current = null
      savedSnapshot.current = undefined
      setSaved(null)
      setSaveError(false)
      localStorage.removeItem(recentKey)
      setProjectName(result.name.replace(/\.[^.]+$/, ''))
      resetHistory()
      setPrepared(null)
      setImageSelection(automaticImages)
      setAutoPrepare(false)
      setProject(result)
      setSheets(result.sheets)
      setRoi(result.roi)
      setDraw(false)
      setChosen(new Set())
      setCurrent(result.sheets.at(1)?.id ?? null)
      setRecrop(null)
      setState('idle')
      setStats(null)
      setScoreCandidates([])
      setRange(null)
      setMode('pages')
      setDetection(null)
      setOverrides({})
      setView('extract')
      setPdf(initialPdf)
      setEditMerged(false)
      setRegion(null)
      seek(result.time)
      if (!result.roi) await getRegion(result.id, true)
    } catch (reason) { if (!(reason instanceof DOMException && reason.name === 'AbortError')) error(reason) }
    finally { setOpening(''); setUpload(undefined) }
  }

  function transition(action: () => void) {
    if (locked) return
    const next = () => { if (savePromise.current) void savePromise.current.then(action); else action() }
    if (project && dirty && (!project.demo || sheets.some((sheet) => sheet.source === 'manual'))) setConfirmOpen(() => next)
    else next()
  }
  function requestLoad(action: () => Promise<Project | null>) { transition(() => void load(action)) }

  function openRemembered() {
    transition(() => void load(async () => {
      const handle = await chooseVideoReference(t('video'))
      if (!handle) return null
      const file = await handle.getFile()
      const result = await client.drop(file)
      sourceReference.current = handle
      return result
    }, true))
  }

  async function openSaved(key: string) {
    setOpening('opening')
    setNotice(null)
    try {
      const result = await client.openProject({ key })
      const { project: opened, data } = result
      sourceReference.current = null
      referenceKey.current = null
      try {
        const handle = !desktop ? await existingVideoReference(key) : undefined
        if (handle) {
          const linked = await client.relink(await handle.getFile())
          if (linked) {
            Object.assign(opened, { videoUrl: linked.videoUrl, thumbnail: linked.thumbnail })
            sourceReference.current = handle
            referenceKey.current = key
          }
        }
      } catch (cause) { error(cause) }
      resetHistory()
      for (const sheet of opened.originals ?? []) originals.current.set(sheet.id, sheet)
      setProject(opened); setProjectName(data.name); setRoi(data.roi); setMode(data.mode); setSettings({ ...initialExtraction, ...data.settings })
      setScoreCandidates([])
      setSheets(opened.sheets); setDetection(data.detection); setPdf(data.pdf); setImageSelection(data.imageSelection ?? automaticImages)
      setAutoPrepare(false); setOverrides(data.overrides); setSaved(result.saved); setView(data.view)
      setPrepared(data.prepared ?? null); setEditMerged(Boolean(data.prepared))
      seek(data.time)
      setProjects(null); setRegion(null); setRecrop(null); setChosen(new Set()); setCurrent(null); setDraw(false)
      setState('idle'); setStats(null); setRange(null); setSaveError(false)
      savedSnapshot.current = data
      localStorage.setItem(recentKey, key)
    } catch (cause) { error(cause); localStorage.removeItem(recentKey) }
    finally { setOpening(''); setUpload(undefined) }
  }

  async function saveProject(name = projectName, quiet = false) {
    if (!project || !snapshot || active || opening || !name.trim()) return false
    if (savePromise.current) return savePromise.current
    const data = { ...snapshot, name: name.trim(), time: restoreTime.current }
    setSaveError(false)
    setSaving(true)
    const task = client.saveProject({ id: project.id, key: saved?.id, data }).then((result) => {
      savedSnapshot.current = data.name === snapshot.name ? snapshot : undefined
      setSaved(result)
      setProjectName(result.name)
      localStorage.setItem(recentKey, result.id)
      if (sourceReference.current && referenceKey.current !== result.id) {
        const handle = sourceReference.current
        void rememberVideo(result.id, handle).then(() => {
          if (sourceReference.current === handle) referenceKey.current = result.id
        }).catch(error)
      }
      if (!quiet) setNotice({ key: 'projectSaved' })
      return true
    }).catch((cause) => { setSaveError(true); error(cause); return false }).finally(() => {
      savePromise.current = null
      setSaving(false)
    })
    savePromise.current = task
    return task
  }

  async function showProjects() {
    try { setProjects(await client.projects()); setNewProjectName(projectName) }
    catch (cause) { error(cause) }
  }

  async function newProject() {
    try {
      await client.reset()
      sourceReference.current = null
      localStorage.removeItem(recentKey)
      savedSnapshot.current = undefined
      setProject(null); setProjects(null); setSaved(null); setProjectName(''); setSheets([]); setRoi(null)
      setScoreCandidates([])
      setPrepared(null); setAutoPrepare(false); setImageSelection(automaticImages); setOverrides({}); resetHistory(); setDetection(null); setRegion(null)
      setMode('pages'); setSettings(initialExtraction); setPdf(initialPdf); setView('extract')
      setStats(null); setRange(null); setState('idle'); setChosen(new Set()); setRecrop(null); setCurrent(null); setSaveError(false)
      seek(0)
    } catch (cause) { error(cause) }
  }

  async function relink(file?: File) {
    if (!project || locked) return
    setOpening('opening')
    try {
      const linked = await client.relink(file)
      if (!linked) return
      setProject({ ...project, videoUrl: linked.videoUrl, thumbnail: linked.thumbnail, time })
      seek(time)
      setNotice({ key: 'videoLinked' })
      if (!roi) await getRegion(linked.id, true)
    } catch (cause) { error(cause) }
    finally { setOpening(''); setUpload(undefined) }
  }

  useEffect(() => {
    if (!saved || !dirty || locked || saving || saveError) return
    const timer = window.setTimeout(() => void saveProject(projectName, true), 400)
    return () => window.clearTimeout(timer)
  }, [saved, snapshot, locked, saving, saveError, dirty])

  useEffect(() => {
    if (!project || locked || saving || recommending) return
    const timer = window.setTimeout(() => {
      const ids = new Set([...sheets, ...(prepared?.rows ?? [])].map(({ id }) => id))
      for (const state of [...past, ...future]) {
        for (const sheet of [...state.sheets, ...(state.prepared?.rows ?? [])]) ids.add(sheet.id)
      }
      void client.retain({ id: project.id, ids: [...ids] }).catch(() => {})
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [project, locked, saving, recommending, sheets, prepared, past, future])

  useEffect(() => {
    if (desktop || !saved || !dirty) return
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [saved, dirty])

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    async function initialize() {
      let sample = true
      if (desktop) {
        const info = await desktop.system()
        setSystem(info)
        sample = info.sample
      }
      const last = localStorage.getItem(recentKey)
      if (last) await openSaved(last)
      else if (sample && !localStorage.getItem('tabsnap-sample-opened')) {
        localStorage.setItem('tabsnap-sample-opened', 'true')
        await load(() => client.demo())
      }
    }
    void initialize().catch(error)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => client.onProgress((event) => {
    if (event.type === 'opening') { setOpening(event.code); setUpload(event.percent); return }
    const running = job.current
    if (!running || (running.token && running.token !== event.token)) return
    if (event.type === 'progress') {
      setStats({ time: event.time, frames: event.frames, extracted: event.extracted, duplicates: event.duplicates,
        noScore: event.noScore, uncertain: event.uncertain })
    } else if (event.type === 'candidate') {
      setScoreCandidates((items) => [...items, event.candidate])
    } else if (event.type === 'sheet') {
      const replace = !running.received
      running.received = true
      setSheets((items) => {
        const next = replace ? items.filter((item) => !running.replaced.includes(item.id)) : [...items]
        const at = next.findIndex((item) => item.time > event.sheet.time)
        next.splice(at < 0 ? next.length : at, 0, event.sheet)
        return next
      })
      if (replace) {
        setChosen((ids) => new Set([...ids].filter((id) => !running.replaced.includes(id))))
        setCurrent(null)
      }
    } else {
      job.current = null
      setState(event.type)
      if (event.type === 'done' && running.autoPrepare) setAutoPrepare(true)
      if (event.type === 'error') error(event.code || 'ANALYSIS_FAILED')
    }
  }), [])

  function clearPrepared() {
    setPrepared(null); setBoundary(null); setAlignIssue(''); setEditMerged(false)
  }

  useEffect(() => {
    if (prepared && !arranged && !preparing) clearPrepared()
  }, [prepared, arranged, preparing])

  async function detectStyle(selected = roi) {
    if (locked || !project?.videoUrl || !selected) return
    setDetecting(true)
    setWorking(true)
    setNotice(null)
    try { setDetection(await client.detect({ id: project.id, roi: selected, options: settings })) }
    catch (cause) { error(cause) }
    finally { setDetecting(false); setWorking(false) }
  }

  async function openScorePreview(at?: number) {
    if (locked || recommending || !project?.videoUrl || !roi || recrop) return
    player.current?.pause()
    const position = at ?? player.current?.time() ?? time
    if (at !== undefined) seek(at)
    setWorking(true)
    setPreviewingScore(true)
    setNotice(null)
    try {
      const result = await client.scorePreview({ id: project.id, roi, options: settings, time: position })
      setScorePreview(result)
    } catch (cause) { error(cause) }
    finally { setWorking(false); setPreviewingScore(false) }
  }

  function changeMode(next: Mode) {
    setMode(next)
    if (next === 'cursor') setSettings((before) => ({ ...before, recoverCursor: true, ignoreCursor: true }))
  }

  async function preparePdf(nextOverrides = overrides, selection = imageSelection, saveCheckpoint = true) {
    if (!project || sheets.length < 2 || locked) return
    setPreparing(true)
    setWorking(true)
    setNotice(null)
    setAlignIssue('')
    try {
      const images = imageRefs(sheets.map((sheet) => selectScoreImage(sheet, selection)))
      const result = await client.prepare({ id: project.id, images, options: settings, overrides: nextOverrides })
      if (saveCheckpoint) checkpoint()
      setOverrides(nextOverrides)
      setPrepared(result)
      setEditMerged(true)
      setRevision((value) => value + 1)
      if (result.uncertain) {
        setNotice({ key: 'reviewCount', values: { count: result.uncertain } })
      }
    } catch (reason) {
      if (boundary !== null) setAlignIssue(errorKey(reason))
      else error(reason)
    }
    finally { setPreparing(false); setWorking(false) }
  }

  useEffect(() => {
    if (!autoPrepare || locked) return
    setAutoPrepare(false)
    void preparePdf(overrides, imageSelection, false)
  }, [autoPrepare, locked])

  function chooseImage(choice: ImageChoice, id?: string) {
    if (locked) return
    const next = id ? { ...imageSelection, choices: { ...imageSelection.choices, [id]: choice } } : { preference: choice, choices: {} }
    if (JSON.stringify(next) === JSON.stringify(imageSelection)) return
    checkpoint()
    setImageSelection(next)
    if (arranged && !sameImages(arranged.inputs, imageRefs(sheets.map((sheet) => selectScoreImage(sheet, next))))) {
      void preparePdf(overrides, next, false)
    }
  }

  async function startAnalysis(testRange?: Range) {
    if (!canAnalyze || !project || !roi || !effectiveMode || effectiveMode === 'unknown' || job.current) return
    const bounds = testRange ?? { start: 0, end: project.duration }
    if (bounds.end - bounds.start < 0.14) return error('RANGE_SHORT')
    const run = { range: bounds, received: false, replaced: sheets.filter((item) =>
      item.source === 'auto' && item.time >= bounds.start && item.time < bounds.end).map((item) => item.id),
      project: project.id, autoPrepare: !testRange && effectiveMode === 'viewport' } as Job
    checkpoint()
    job.current = run
    player.current?.pause()
    setTest(null)
    setIsTest(Boolean(testRange))
    setNotice(null)
    setRange(bounds)
    setScoreCandidates([])
    setAutoPrepare(false)
    setStats({ time: bounds.start, frames: 0, extracted: 0, duplicates: 0 })
    setState('starting')
    try {
      run.token = await client.analyze({ id: project.id, roi, options: { ...settings, mode: effectiveMode }, range: bounds })
      if (job.current === run) setState('running')
    } catch (reason) {
      job.current = null
      setState('error')
      error(reason)
    }
  }

  function control(action: 'pause' | 'resume' | 'cancel') {
    const token = job.current?.token
    if (!token) return
    setState(action === 'pause' ? 'paused' : action === 'resume' ? 'running' : 'stopping')
    void client.job({ token, action }).catch(error)
  }

  function jump(sheet: Sheet) {
    player.current?.pause()
    setView('extract')
    setCurrent(sheet.id)
    seek(sheet.time)
  }

  async function captureSheet() {
    if (!canCapture || !project || !roi || (active && recrop)) return
    const at = player.current?.time() ?? time
    player.current?.pause()
    setWorking(true)
    try {
      const sheet = recrop
        ? await client.recrop({ id: project.id, sheet: recrop.sheet.id, roi })
        : await client.capture({ id: project.id, time: at, roi, options: settings })
      checkpoint()
      if (recrop) replaceSheets([[recrop.sheet, sheet]])
      else setSheets((items) => [...items, sheet])
      setCurrent(sheet.id)
      if (recrop) {
        setChosen(new Set())
        setRoi(recrop.before)
        setDraw(false)
        setRecrop(null)
      }
    } catch (reason) { error(reason) }
    finally { setWorking(false) }
  }

  function beginRecrop(sheet: Sheet) {
    if (locked || !project?.videoUrl) return
    setInspect(null)
    setRecrop({ sheet, before: recrop?.before ?? roi })
    setRoi(sheet.roi)
    setDraw(false)
    jump(sheet)
  }

  function changeEditSheets(update: (items: Sheet[]) => Sheet[], merged = view === 'edit' && editMerged) {
    if (merged && arranged) setPrepared({ ...arranged, rows: update(arranged.rows) })
    else setSheets(update)
  }

  function replaceSheets(replacements: [Sheet, Sheet][], merged = view === 'edit' && editMerged, choose?: ImageChoice) {
    for (const [before] of replacements) originals.current.set(before.id, before)
    const ids = new Map(replacements.map(([before, after]) => [before.id, after]))
    changeEditSheets((items) => items.map((item) => ids.get(item.id) ?? item), merged)
    setImageSelection((previous) => {
      const choices = { ...previous.choices }
      for (const [before, after] of replacements) {
        if (choose || choices[before.id]) choices[after.id] = choose === 'enhanced' && !after.enhancedImage ? 'auto' : choose ?? choices[before.id]
        if (after.id !== before.id) delete choices[before.id]
      }
      return { ...previous, choices }
    })
    setPdf((options) => ({
      ...options, order: options.order?.map((id) => ids.get(id)?.id ?? id),
      rows: options.rows && Object.fromEntries(Object.entries(options.rows).map(([id, row]) => [ids.get(id)?.id ?? id, row])),
    }))
  }

  function remove(ids: string[]) {
    if (!project || locked || !ids.length) return
    const deleted = new Set(ids)
    checkpoint()
    changeEditSheets((items) => items.filter((item) => !deleted.has(item.id)))
    setChosen((before) => new Set([...before].filter((id) => !deleted.has(id))))
    if (current && deleted.has(current)) setCurrent(null)
    if (recrop && deleted.has(recrop.sheet.id)) { setRoi(recrop.before); setRecrop(null) }
  }

  function reorder(id: string, target: string) {
    if (locked || id === target) return
    checkpoint()
    const move = <T extends { id: string }>(items: T[]) => {
      const from = items.findIndex((item) => item.id === id)
      const to = items.findIndex((item) => item.id === target)
      if (from < 0 || to < 0) return items
      const sorted = [...items]
      const [moved] = sorted.splice(from, 1)
      sorted.splice(to, 0, moved)
      return sorted
    }
    changeEditSheets(move)
    if (view === 'edit' && (!arranged || editMerged) && pdf.order) {
      setPdf({ ...pdf, order: move(editSheets).map(({ id }) => id) })
    }
  }

  async function duplicate(sheet: Sheet) {
    if (!project || locked) return
    setWorking(true)
    try {
      const copy = await client.duplicate({ id: project.id, sheet: sheet.id })
      checkpoint()
      changeEditSheets((items) => {
        const next = [...items]
        next.splice(next.findIndex((item) => item.id === sheet.id) + 1, 0, copy)
        return next
      })
      if (imageSelection.choices[sheet.id]) setImageSelection((previous) => ({
        ...previous, choices: { ...previous.choices, [copy.id]: previous.choices[sheet.id] },
      }))
      if (view === 'edit' && (!arranged || editMerged) && pdf.order) {
        const order = editSheets.map(({ id }) => id)
        order.splice(order.indexOf(sheet.id) + 1, 0, copy.id)
        setPdf({ ...pdf, order })
      }
      setCurrent(copy.id)
    } catch (cause) { error(cause) }
    finally { setWorking(false) }
  }

  async function cropImage(sheet: Sheet, rect?: Roi) {
    if (!project || locked) return
    setWorking(true)
    try {
      const result = await client.imageCrop({ id: project.id, sheet: sheet.id, roi: rect })
      if (result.id === sheet.id) { setNotice({ key: 'noImageCrop' }); return }
      checkpoint()
      replaceSheets([[sheet, result]])
      setInspect(result)
    } catch (cause) { error(cause) }
    finally { setWorking(false) }
  }

  async function restoreSheet(sheet: Sheet) {
    const original = originals.current.get(sheet.rootId ?? '')
    if (!project || locked) return
    if (!original) { chooseImage('original', sheet.id); return }
    try {
      let restored = original
      if (original && (view === 'edit' ? editSheets : sheets).some((item) => item.id === original.id)) {
        setWorking(true)
        restored = await client.duplicate({ id: project.id, sheet: original.id })
      }
      checkpoint()
      if (restored) {
        replaceSheets([[sheet, restored]], undefined, 'original')
        if (inspect) setInspect(restored)
      }
    } catch (cause) { error(cause) }
    finally { setWorking(false) }
  }

  async function applyEnhancement(sheet: Sheet, options: Enhancement, all: boolean) {
    if (!project || locked) return
    const targets = all ? (view === 'edit' ? editSheets : sources) : [sheet]
    setWorking(true)
    try {
      const results = await client.applyEnhancement({ id: project.id, options,
        images: targets.map((item) => ({ sheet: item.id, image: enhancementBase(item).id })) })
      checkpoint()
      replaceSheets(targets.map((item, index) => [item, results[index]]), undefined, 'enhanced')
      setInspect(null)
    } catch (cause) { error(cause) }
    finally { setWorking(false) }
  }

  async function exportFile() {
    if (!project || !pdfSheets.length || locked) return
    if (view !== 'pdf') { selectView('pdf'); return }
    setExporting(true)
    try {
      const result = await client.exportPdf({
        id: project.id, images: pdfImages, options: pdfOptions, graphics, layout,
      })
      if (result) setNotice({ key: 'exported', values: { name: result.name, pages: result.pages } })
    } catch (reason) { error(reason) }
    finally { setExporting(false) }
  }

  async function cacheStatus(action: 'status' | 'clear') {
    if (!desktop) return
    setCacheBusy(true)
    try { setCache((await desktop.cache(action)).bytes) }
    catch (cause) { error(cause) }
    finally { setCacheBusy(false) }
  }

  function openPreferences() {
    setPreferences(true)
    if (desktop) void cacheStatus('status')
  }

  function requestExit() {
    if (!desktop) return
    if (locked || saving || (dirty && (!project?.demo || sheets.some((sheet) => sheet.source === 'manual')))) setExit(true)
    else void desktop.window('quit').catch(error)
  }

  useEffect(() => desktop?.onAction((action) => {
    if (action === 'close') { requestExit(); return }
    if (exit || inspect || test || confirmOpen || pixelRegion || projects || boundary !== null || preferences || about) return
    if (action === 'open') requestLoad(() => client.pick())
    if (action === 'projects' && !locked) void showProjects()
    if (action === 'save' && !locked) void saveProject()
    if (action === 'pdf') void exportFile()
    if (action === 'preferences') openPreferences()
    if (action === 'about') setAbout(true)
  }))

  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (event.repeat || inspect || test || confirmOpen || pixelRegion || preferences || projects || boundary !== null ||
          (event.target as HTMLElement | null)?.closest('input, select, textarea, dialog')) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
        event.preventDefault()
        requestLoad(() => client.pick())
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveProject()
      } else if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
        event.preventDefault()
        history(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo')
      } else if (view === 'edit' && event.key === 'Delete' && chosen.size) {
        event.preventDefault()
        remove([...chosen])
      } else if (view === 'extract' && !event.altKey && !event.ctrlKey && !event.metaKey &&
        !(event.target as HTMLElement | null)?.closest('button')) {
        if (event.code === 'Space') { event.preventDefault(); player.current?.playPause() }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); player.current?.step(event.key === 'ArrowLeft' ? -1 : 1) }
        if (event.key.toLowerCase() === 'c') void captureSheet()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  const status = recommending ? t('findingRegion') : opening ? t(opening) : detecting ? t('detecting') : (state === 'idle' ? (project ? t('ready') : t('waiting')) : {
    starting: t('starting'), running: isTest ? t('testing') : t('analyzing'), paused: t('paused'),
    stopping: t('cancelling'), done: t('done'), cancelled: t('cancelled'), error: t('failed'),
  }[state])
  const percent = stats && range ? Math.min(100, Math.max(0, Math.round((stats.time - range.start) * 100 / (range.end - range.start)))) : 0
  const reviewSheet = inspect && ([...editSheets, ...sources].find(({ id }) => id === inspect.id) ?? inspect)
  const editControls = <SheetsPanel sheets={view === 'edit' ? editSheets : sources} current={current} chosen={chosen} setChosen={setChosen}
    jump={jump} inspect={setInspect} recrop={beginRecrop} remove={remove} reorder={reorder} duplicate={(item) => void duplicate(item)}
    restore={(item) => void restoreSheet(item)}
    linked={Boolean(project?.videoUrl && (view !== 'edit' || !editMerged))}
    capture={() => { if (view === 'edit') selectView('extract'); else void captureSheet() }}
    canCapture={canCapture && !recrop} locked={locked || recommending} />
  const exportImages = <ExportImagesPanel rows={pdfSheets} sources={sources} selection={imageSelection}
    chooseAll={(choice) => chooseImage(choice)} locked={locked} />
  const alignment = <div className="alignment-controls phase4-alignment">
    <button type="button" className="button secondary" disabled={sheets.length < 2 || locked} onClick={() => void preparePdf()}>
      <Merge size={15} />{preparing ? t('aligning') : t('align')}</button>
    {arranged && <>
      <p className="panel-note">{t('rowCount', { count: arranged.rows.length })}{arranged.uncertain ? ' · ' + t('uncertainCount', { count: arranged.uncertain }) : ''}</p>
      {arranged.layoutReview > 0 && <p className="panel-note">{t('layoutReview')}</p>}
      <button type="button" className="button secondary" disabled={locked || !arranged.joins.length} onClick={() => {
        const position = arranged.joins.findIndex((item) => item.type === 'break' || item.type === 'same')
        setBoundary(Math.max(0, position))
      }}><Merge size={15} />{t('alignmentReview')}</button>
      <button type="button" className="button secondary" disabled={locked} onClick={() => { checkpoint(); clearPrepared() }}>{t('useCaptured')}</button>
    </>}
  </div>

  return <div className={desktop ? "app-shell" : "app-shell browser-shell"}
    onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
    onDrop={(event) => {
      const file = event.dataTransfer.files[0]
      if (file) { event.preventDefault(); requestLoad(() => client.drop(file)) }
    }}>
    <header className="app-header">
      <div className="brand"><span className="brand-icon"><ScanLine size={22} strokeWidth={2.05} /></span><strong>TabSnap</strong></div>
      <nav className="work-tabs" aria-label={t('workspaces')}>
        <button type="button" className={view === 'extract' ? 'active' : ''} aria-current={view === 'extract' ? 'page' : undefined}
          onClick={() => selectView('extract')}><ScanLine size={16} />{t('extraction')}</button>
        <button type="button" className={view === 'edit' ? 'active' : ''} aria-current={view === 'edit' ? 'page' : undefined}
          onClick={() => selectView('edit')}><Images size={16} />{t('editWorkspace')}</button>
        <button type="button" className={view === 'pdf' ? 'active' : ''} aria-current={view === 'pdf' ? 'page' : undefined}
          onClick={() => selectView('pdf')}><FileText size={16} />{t('pdfLayout')}</button>
      </nav>
      <div className="header-end">
        <>
          <IconButton label={t('projects')} onClick={() => void showProjects()} disabled={locked}><FolderOpen size={17} /></IconButton>
          {project && <button type="button" className="text-button save-project" disabled={locked || saving} onClick={() => void saveProject()}>
            {t(saving ? 'savingProject' : saved && !dirty ? 'savedProject' : 'saveProject')}</button>}
        </>
        <IconButton label={t('preferences')} onClick={openPreferences}><Languages size={17} /></IconButton>
        <button className="button export-button" type="button" onClick={() => void exportFile()} disabled={locked || !pdfSheets.length}>
          <ArrowDownToLine size={16} />{exporting ? t('exporting') : t('export')}
        </button>
        {desktop && <div className="window-controls">
          <IconButton label={t('minimize')} onClick={() => void desktop?.window('minimize')}><Minus size={16} /></IconButton>
          <IconButton label={t('maximize')} onClick={() => void desktop?.window('maximize')}><Square size={12} /></IconButton>
          <IconButton className="window-close" label={t('closeWindow')} onClick={() => void desktop?.window('close')}><X size={16} /></IconButton>
        </div>}
      </div>
    </header>
    <main className="app-main">
      <div className="workspace-heading">
        <div><h1>{t(view === 'extract' ? 'workspace' : view === 'edit' ? 'editHeading' : 'pdfHeading')}</h1>
          <p>{t(view === 'extract' ? 'workspaceHint' : view === 'edit' ? 'editHint' : 'pdfHint')}</p></div>
        <span className="local-label"><ShieldCheck size={15} />{t('local')}</span>
      </div>
      {recrop && view === 'extract' && <div className="recrop-bar">
        <span><Crop size={15} />{t('recropping', { time: clock(recrop.sheet.time, true) })}</span>
        <button type="button" className="text-button" onClick={() => { setRoi(recrop.before); setRecrop(null); setDraw(false) }}>{t('cancel')}</button>
        <button type="button" className="button small primary" disabled={!canCapture} onClick={() => void captureSheet()}><Check size={14} />{t('applyCrop')}</button>
      </div>}
      {view === 'extract' ? <div className="workspace extraction-workspace">
        <ProjectPanel project={project} settings={settings} setSettings={setSettings} restore={() => setSettings(initialExtraction)}
          mode={mode} setMode={changeMode} opening={Boolean(opening) || working || exporting}
          detection={detection} detecting={detecting} detect={() => void detectStyle()} canDetect={Boolean(project && roi && !locked && !recrop)}
          preview={(at) => void openScorePreview(at)} previewing={previewingScore} scoreCandidates={scoreCandidates}
          canPreview={Boolean(project?.videoUrl && roi && !locked && !recommending && !recrop)}
          linked={Boolean(project?.videoUrl)} relink={(file) => void relink(file)} recommending={recommending} native={Boolean(desktop)}
          recommend={() => { if (project?.videoUrl && !locked && !recommending) void getRegion(project.id, false) }}
          recommendation={region ? { total: region.candidates.length, current: candidate, support: suggested?.support ?? 0, sampled: region.sampled } : null}
          useCandidate={() => {
            if (!suggested) return
            changeRoi(suggested.roi); setDraw(false)
            if (mode === 'auto') void detectStyle(suggested.roi)
          }}
          nextCandidate={() => {
            const next = (candidate + 1) % (region?.candidates.length ?? 1)
            setCandidate(next)
            if (region?.candidates[next]) seek(region.candidates[next].time)
          }} clearCandidate={() => setRegion(null)}
          open={() => requestLoad(() => client.pick())} openDemo={hasSample ? () => requestLoad(() => client.demo()) : undefined}
          openRemembered={!desktop && canRememberVideo ? openRemembered : undefined}
          active={active} paused={state === 'paused'} stopping={state === 'starting' || state === 'stopping'} canAnalyze={canAnalyze}
          start={() => void startAnalysis()} test={() => {
            if (project) {
              const start = Math.min(time, Math.max(0, project.duration - 0.5))
              setTest({ start, end: Math.min(project.duration, start + 10) })
            }
          }} togglePause={() => control(state === 'paused' ? 'resume' : 'pause')} cancel={() => control('cancel')} />
        <VideoPanel playerRef={player} project={project?.videoUrl ? project : null} roi={roi} setRoi={changeRoi} time={time} setTime={(at) => { setTime(at); restoreTime.current = at }} seek={seek} seekTarget={seekTarget}
          recommendation={!recrop ? suggested?.roi : undefined}
          sheets={sheets} recropping={Boolean(recrop)} capture={() => void captureSheet()} draw={draw} setDraw={setDraw}
          open={() => requestLoad(() => client.pick())} sample={hasSample ? () => requestLoad(() => client.demo()) : undefined}
          onError={error} opening={Boolean(opening)} disabled={locked} editRoi={() => {
            if (!project || !roi) return
            const x = Math.round(roi.x * project.width)
            const y = Math.round(roi.y * project.height)
            setPixelRegion({ x, y, w: Math.round((roi.x + roi.w) * project.width) - x, h: Math.round((roi.y + roi.h) * project.height) - y })
          }} />
        {editControls}
      </div> : view === 'edit' ? <div className="workspace edit-workspace">
        <aside className="panel edit-tools">
          <div className="panel-head"><h2><Images size={17} />{t('editTools')}</h2></div>
          <div className="edit-tool-content">
            <div className="edit-history">
              <IconButton label={t('undo')} disabled={!past.length || locked} onClick={() => history('undo')}><Undo2 size={18} /></IconButton>
              <IconButton label={t('redo')} disabled={!future.length || locked} onClick={() => history('redo')}><Redo2 size={18} /></IconButton>
            </div>
            {arranged && <label className="field"><span>{t('editSource')}</span><select value={editMerged ? 'merged' : 'captured'} onChange={(event) => {
              setEditMerged(event.target.value === 'merged'); setChosen(new Set())
            }}><option value="captured">{t('capturedScores')}</option><option value="merged">{t('exportRows')}</option></select></label>}
            {exportImages}
            {alignment}
            <p className="panel-note">{t('editInstructions')}</p>
            <button className="button secondary" type="button" onClick={() => selectView('extract')}>{t('goVideo')}</button>
          </div>
        </aside>
        {editControls}
      </div> : <PdfPreview sheets={pdfSheets} settings={pdf} layout={layout} graphics={graphics} setSettings={setPdf} checkpoint={checkpoint}
        selection={imageSelection} chooseImage={(id, choice) => chooseImage(choice, id)} locked={locked}
        sourceControls={exportImages} alignment={alignment} />}
    </main>
    <footer className="app-footer" aria-label={t('analysisStatus')}>
      <span className={'app-status ' + (state === 'error' ? 'error' : '')}><i className={active || opening || recommending ? 'busy' : ''} />{status}</span>
      {opening && upload !== undefined && <span className="status-progress"><progress max={100} value={upload} aria-label={t('importProgress')} />{upload}%</span>}
      {stats && <>
        <span className="status-progress"><progress value={percent} max={100} aria-label={t('analysisProgress')} />{percent}%</span>
        <span>{t('timeAnalyzed', { time: clock(stats.time) })}</span><span>{t('framesAnalyzed', { count: stats.frames })}</span>
        <span>{t('extractedCount', { count: stats.extracted })}</span><span>{t('duplicateCount', { count: stats.duplicates })}</span>
        {Boolean(stats.noScore) && <span>{t('noScoreCount', { count: stats.noScore! })}</span>}
      </>}
      <span className="footer-right">{count('sheetCount', view === 'pdf' ? pdfSheets.length : view === 'edit' ? editSheets.length : sheets.length)}
        <span className="footer-divider" />{project ? t('localProject') : 'TabSnap'}</span>
    </footer>
    {notice && <div role={notice.error ? 'alert' : 'status'} className={'toast ' + (notice.error ? 'error' : '')}>
      {notice.error ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
      <span>{notice.key === 'exported' ? t('exported', { name: notice.values!.name, pages: count('pageCount', Number(notice.values!.pages)) }) : t(notice.key, notice.values)}</span>
      <IconButton label={t('dismissMessage')} onClick={() => setNotice(null)}><X size={15} /></IconButton>
    </div>}
    {reviewSheet && project && <SheetReview key={reviewSheet.id} sheet={reviewSheet} project={project.id}
      locked={locked} video={Boolean(project.videoUrl && reviewSheet.originalImage.kind !== 'stitched')} canRecrop={view !== 'edit' || !editMerged}
      choice={choiceFor(reviewSheet, imageSelection)} choose={(choice) => chooseImage(choice, reviewSheet.id)} chooseAll={(choice) => chooseImage(choice)}
      duplicate={() => { void duplicate(reviewSheet); setInspect(null) }} restore={() => void restoreSheet(reviewSheet)}
      crop={(rect) => void cropImage(reviewSheet, rect)} enhance={(options, all) => void applyEnhancement(reviewSheet, options, all)}
      close={() => setInspect(null)} jump={() => { jump(reviewSheet); setInspect(null) }} recrop={() => beginRecrop(reviewSheet)} />}
    {scorePreview && <ScoreInspector preview={scorePreview} close={() => setScorePreview(null)} />}
    {boundary !== null && arranged?.joins[boundary] && <StitchReview key={revision + ':' + boundary}
      joins={arranged.joins} index={boundary} setIndex={(next) => { setAlignIssue(''); setBoundary(next) }} sheets={sources}
      busy={preparing} issue={alignIssue} close={() => setBoundary(null)} apply={(id, override) => {
        const next = { ...overrides }
        if (override) next[id] = override
        else delete next[id]
        void preparePdf(next)
      }} />}
    {preferences && <Modal title={t('preferences')} onClose={() => setPreferences(false)}>
      <label className="field"><span>{t('language')}</span><select value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
        <option value="en-US">English</option><option value="zh-CN">简体中文</option>
      </select></label>
      {desktop && <div className="help-block">
        <h3>{t('cacheHeading')}</h3>
        <p>{cache === undefined ? t(cacheBusy ? 'checkingCache' : 'cacheUnknown') : t('cacheSize', { size: bytes(cache) })}</p>
        <p>{t('cacheHelp')}</p>
        <div className="desktop-settings-actions">
          <button type="button" className="button secondary" disabled={cacheBusy || locked} onClick={() => void cacheStatus('clear')}>{t('clearCache')}</button>
          <button type="button" className="button secondary" onClick={() => { setPreferences(false); setAbout(true) }}>{t('aboutApp')}</button>
        </div>
      </div>}
      <div className="help-block"><h3>{t('shortcuts')}</h3><p>{t('shortcutText')}</p><p>{t('helpFlow')}</p></div>
    </Modal>}
    {about && !licenses && <Modal title={t('aboutApp')} onClose={() => setAbout(false)}>
      <div className="about-brand"><img src="./tabsnap.png" alt="" /><div><h3>TabSnap</h3><p>{t('appVersion', { version: system?.version ?? '' })}</p></div></div>
      <p>{t('aboutDescription')}</p>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={() =>
        void desktop?.licenses().then(setLicenses).catch(error)}>{t('thirdPartyLicenses')}</button></div>
    </Modal>}
    {licenses && <Modal title={t('thirdPartyLicenses')} wide onClose={() => setLicenses(undefined)}>
      <pre className="license-notices">{licenses}</pre>
    </Modal>}
    {exit && <Modal title={t('exitApp')} onClose={() => setExit(false)}>
      <p>{t(locked ? 'exitBusyHint' : 'exitUnsavedHint')}</p>
      <div className="modal-actions">
        <button className="button secondary" onClick={() => setExit(false)}>{t('keepWorking')}</button>
        {!locked && project && <button className="button secondary" disabled={saving} onClick={() => {
          void saveProject().then((ok) => { if (ok) return desktop?.window('quit') }).catch(error)
        }}>{t('saveAndExit')}</button>}
        <button className="button danger" onClick={() => void desktop?.window('quit').catch(error)}>{t('exitWithoutSaving')}</button>
      </div>
    </Modal>}
    {test && project && <Modal title={t('test')} onClose={() => setTest(null)}>
      <p>{t('testHint')}</p>
      <div className="test-fields">
        <Numeric label={t('startTime')} value={test.start} min={0} max={project.duration} step={0.1} suffix={t('unit.seconds')} onChange={(v) => setTest({ ...test, start: v })} />
        <Numeric label={t('endTime')} value={test.end} min={0} max={project.duration} step={0.1} suffix={t('unit.seconds')} onChange={(v) => setTest({ ...test, end: v })} />
      </div>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setTest(null)}>{t('cancel')}</button>
        <button type="button" className="button primary" onClick={() => void startAnalysis(test)}><Camera size={15} />{t('runTest')}</button></div>
    </Modal>}
    {pixelRegion && project && <Modal title={t('coordinates')} onClose={() => setPixelRegion(null)}>
      <p>{t('coordinatesHint')}</p>
      <div className="test-fields">
        <Numeric label={t('left')} value={pixelRegion.x} min={0} max={project.width - 4} suffix={t('unit.pixels')}
          onChange={(x) => setPixelRegion({ ...pixelRegion, x, w: Math.min(pixelRegion.w, project.width - x) })} />
        <Numeric label={t('top')} value={pixelRegion.y} min={0} max={project.height - 4} suffix={t('unit.pixels')}
          onChange={(y) => setPixelRegion({ ...pixelRegion, y, h: Math.min(pixelRegion.h, project.height - y) })} />
        <Numeric label={t('width')} value={pixelRegion.w} min={4} max={project.width - pixelRegion.x} suffix={t('unit.pixels')} onChange={(w) => setPixelRegion({ ...pixelRegion, w })} />
        <Numeric label={t('height')} value={pixelRegion.h} min={4} max={project.height - pixelRegion.y} suffix={t('unit.pixels')} onChange={(h) => setPixelRegion({ ...pixelRegion, h })} />
      </div>
      <div className="modal-actions">
        <button type="button" className="button secondary" onClick={() => setPixelRegion(null)}>{t('cancel')}</button>
        <button type="button" className="button primary" onClick={() => {
          changeRoi({ x: pixelRegion.x / project.width, y: pixelRegion.y / project.height, w: pixelRegion.w / project.width, h: pixelRegion.h / project.height })
          setPixelRegion(null)
          setDraw(false)
        }}>{t('setRegion')}</button>
      </div>
    </Modal>}
    {confirmOpen && <Modal title={t('openAnother')} onClose={() => setConfirmOpen(null)}>
      <p>{t('openAnotherHint')}</p>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setConfirmOpen(null)}>{t('keepWorking')}</button>
        <button type="button" className="button secondary" onClick={() => { setConfirmOpen(null); void saveProject() }}>{t('saveProject')}</button>
        <button type="button" className="button primary" onClick={() => {
          setConfirmOpen(null)
          if (savePromise.current) void savePromise.current.then(confirmOpen)
          else confirmOpen()
        }}><FolderOpen size={15} />{t('continueWithoutSaving')}</button></div>
    </Modal>}
    {projects && !confirmOpen && !deleteProject && <Modal title={t('projects')} onClose={() => setProjects(null)}>
      {project && <form className="save-project-form" onSubmit={(event) => {
        event.preventDefault()
        void saveProject(newProjectName).then(async () => setProjects(await client.projects())).catch(error)
      }}>
        <label className="field"><span>{t('projectName')}</span><input value={newProjectName} required maxLength={150}
          onChange={(event) => setNewProjectName(event.target.value)} /></label>
        <button className="button primary" disabled={locked || saving} type="submit">{t('saveProject')}</button>
      </form>}
      <h3>{t('recentProjects')}</h3>
      <div className="recent-projects">{projects.length ? projects.map((item) => <div key={item.id}>
        <button type="button" className="button secondary" disabled={locked} onClick={() => transition(() => void openSaved(item.id))}>
          <strong>{item.name}</strong><small>{new Date(item.modified).toLocaleString(locale)}</small></button>
        <IconButton label={t('deleteNamedProject', { name: item.name })} disabled={locked || saving} onClick={() => setDeleteProject(item)}><X size={16} /></IconButton>
      </div>) : <p className="panel-note">{t('noProjects')}</p>}</div>
      <div className="modal-actions"><button className="button secondary" disabled={locked || saving} onClick={() => transition(() => void newProject())}>{t('newProject')}</button></div>
    </Modal>}
    {deleteProject && <Modal title={t('deleteNamedProject', { name: deleteProject.name })} onClose={() => setDeleteProject(null)}>
      <p>{t('deleteProjectHint')}</p>
      <div className="modal-actions">
        <button type="button" className="button secondary" onClick={() => setDeleteProject(null)}>{t('cancel')}</button>
        <button type="button" className="button danger" onClick={() => {
          const id = deleteProject.id
          setDeleteProject(null)
          void client.deleteProject({ key: id }).then(() => {
            if (canRememberVideo) void forgetVideo(id).catch(() => {})
            if (saved?.id === id) { setSaved(null); savedSnapshot.current = undefined; localStorage.removeItem(recentKey) }
            return showProjects()
          }).catch(error)
        }}>{t('deleteProject')}</button>
      </div>
    </Modal>}
  </div>
}
