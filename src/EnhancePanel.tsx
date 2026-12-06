import { useEffect, useRef, useState } from 'react'
import { client } from './client'
import { useI18n } from './i18n'
import type { Enhancement, Sheet } from './types'
import { Numeric, Switch } from './ui'

export const originalEnhancement: Enhancement = {
  brightness: 0, contrast: 100, sharpness: 0, threshold: 155, cleanup: 0, denoise: 0,
  grayscale: false, monochrome: false, invert: false,
}

const presets: Record<string, Partial<Enhancement>> = {
  original: {}, clear: { contrast: 106, sharpness: 18 }, print: { grayscale: true, cleanup: 45 },
  high: { contrast: 120, cleanup: 30 }, grayscale: { grayscale: true },
}

const filterFields = [
  ['brightness', -35, 35], ['contrast', 70, 160], ['sharpness', 0, 100],
  ['cleanup', 0, 100], ['denoise', 0, 100], ['threshold', 30, 230],
] as const

const inflight = new Map<string, { result: Promise<string>; viewers: Set<AbortSignal> }>()
let queue = Promise.resolve()

function renderImage(project: string, sheet: string, variant: boolean, options: Enhancement, signal: AbortSignal) {
  const key = JSON.stringify([project, sheet, variant, options])
  const previous = inflight.get(key)
  if (previous) {
    previous.viewers.add(signal)
    return previous.result
  }
  const viewers = new Set([signal])
  const result = queue.then(() => {
    if ([...viewers].every((viewer) => viewer.aborted)) throw new DOMException('Preview closed', 'AbortError')
    return client.enhance({ id: project, sheet, variant, options })
  })
  queue = result.then(() => {}, () => {})
  inflight.set(key, { result, viewers })
  void result.finally(() => inflight.delete(key)).catch(() => {})
  return result
}

export function ScoreImage({ sheet, project, variant, options, alt, style, immediate = false }: {
  sheet: Sheet; project?: string; variant?: boolean; options?: Enhancement; alt: string; style?: React.CSSProperties; immediate?: boolean
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLImageElement>(null)
  const [visible, setVisible] = useState(immediate)
  const original = (variant && sheet.recoveredUrl) || sheet.url
  const signature = options && JSON.stringify(options) !== JSON.stringify(originalEnhancement) ? JSON.stringify(options) : ''
  const specification = original + signature
  const [rendered, setRendered] = useState({ specification: '', url: '', failed: false })
  useEffect(() => {
    if (immediate || !ref.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [immediate])
  useEffect(() => {
    if (!visible || !signature || !project) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void renderImage(project, sheet.id, Boolean(variant), JSON.parse(signature) as Enhancement, controller.signal)
        .then((url) => { if (!controller.signal.aborted) setRendered({ specification, url, failed: false }) })
        .catch(() => { if (!controller.signal.aborted) setRendered({ specification, url: original, failed: true }) })
    }, immediate ? 130 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [project, sheet.id, variant, signature, specification, original, immediate, visible])
  const current = rendered.specification === specification ? rendered : null
  return <img ref={ref} src={current?.url || original} alt={alt} style={style} loading={immediate ? 'eager' : 'lazy'}
    className={current?.failed ? 'image-render-error' : undefined} data-enhancement={signature ? (current?.failed ? 'error' : current ? 'ready' : 'pending') : undefined}
    title={current?.failed ? t('enhancementPreviewFailed') : undefined} />
}

export function EnhancePanel({ project, sheet, options, variant, apply, locked }: {
  project: string; sheet: Sheet; options?: Enhancement; variant: boolean; apply: (options: Enhancement, all: boolean) => void; locked: boolean
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(options ?? originalEnhancement)
  const [preset, setPreset] = useState(Object.entries(presets).find(([, value]) =>
    JSON.stringify({ ...originalEnhancement, ...value }) === JSON.stringify(draft))?.[0] ?? 'custom')
  const [comparison, setComparison] = useState(false)
  function set<K extends keyof Enhancement>(key: K, value: Enhancement[K]) {
    setPreset('custom')
    setDraft((before) => ({ ...before, [key]: value }))
  }
  return <>
    <div className={'enhancement-images ' + (comparison ? 'compare' : '')}>
      {comparison && <figure><figcaption>{t('rawCrop')}</figcaption><ScoreImage sheet={sheet} alt={t('rawCrop')} immediate /></figure>}
      <figure><figcaption>{t('adjustedScore')}</figcaption>
        <ScoreImage sheet={sheet} project={project} variant={variant} options={draft} alt={t('adjustedScore')} immediate />
      </figure>
    </div>
    <div className="phase4-form">
      <label className="field"><span>{t('enhancementPreset')}</span><select value={preset} onChange={(event) => {
        const choice = event.target.value
        setPreset(choice)
        if (choice !== 'custom') setDraft({ ...originalEnhancement, ...presets[choice] })
      }}>{[...Object.keys(presets), 'custom'].map((key) => <option key={key} value={key}>{t('imagePreset.' + key)}</option>)}</select></label>
      <Switch label={t('compareScore')} checked={comparison} onChange={setComparison} />
      {filterFields.map(([key, min, max]) => (key !== 'threshold' || draft.monochrome) &&
        <Numeric key={key} label={t('image.' + key)} value={draft[key]} min={min} max={max} onChange={(value) => set(key, value)} />)}
      {(['grayscale', 'monochrome', 'invert'] as const).map((key) =>
        <Switch key={key} label={t('image.' + key)} checked={draft[key]} onChange={(value) => set(key, value)} />)}
    </div>
    <p className="panel-note">{t('enhanceHint')}</p>
    <div className="modal-actions">
      <button className="button secondary" disabled={locked} onClick={() => apply(draft, true)}>{t('applyAllScores')}</button>
      <button className="button primary" disabled={locked} onClick={() => apply(draft, false)}>{t('applyImage')}</button>
    </div>
  </>
}
