import { useEffect, useState } from 'react'
import { client } from './client'
import { useI18n } from './i18n'
import type { Enhancement, Sheet } from './types'
import { Numeric, Switch } from './ui'
import { ScoreImage } from './ExportImages'
import { enhancementBase } from './scoreImages'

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

export function EnhancePanel({ project, sheet, apply, locked }: {
  project: string; sheet: Sheet; apply: (options: Enhancement, all: boolean) => void; locked: boolean
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(sheet.selectedExportImage.kind === 'enhanced' ? sheet.enhancement?.options ?? originalEnhancement : originalEnhancement)
  const [preset, setPreset] = useState(Object.entries(presets).find(([, value]) =>
    JSON.stringify({ ...originalEnhancement, ...value }) === JSON.stringify(draft))?.[0] ?? 'custom')
  const [comparison, setComparison] = useState(false)
  const base = enhancementBase(sheet)
  const adjusted = JSON.stringify(draft) !== JSON.stringify(originalEnhancement)
  const specification = base.id + JSON.stringify(draft)
  const [rendered, setRendered] = useState({ specification: '', url: '', failed: false })
  useEffect(() => {
    if (!adjusted) return
    let disposed = false
    const timer = window.setTimeout(() => {
      void client.enhance({ id: project, sheet: sheet.id, image: base.id, options: draft })
        .then((url) => { if (!disposed) setRendered({ specification, url, failed: false }) })
        .catch(() => { if (!disposed) setRendered({ specification, url: '', failed: true }) })
    }, 130)
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [adjusted, project, sheet.id, base.id, draft, specification])
  const preview = adjusted && rendered.specification === specification ? rendered : null
  const ready = !adjusted || Boolean(preview?.url)
  function set<K extends keyof Enhancement>(key: K, value: Enhancement[K]) {
    setPreset('custom')
    setDraft((before) => ({ ...before, [key]: value }))
  }
  return <>
    <div className={'enhancement-images ' + (comparison ? 'compare' : '')}>
      {comparison && <figure><figcaption>{t('rawCrop')}</figcaption><ScoreImage image={sheet.originalImage} alt={t('rawCrop')} immediate /></figure>}
      <figure><figcaption>{t('adjustedScore')}</figcaption>
        <img src={preview?.url || base.url} alt={t('adjustedScore')}
          data-enhancement={preview?.failed ? 'error' : ready ? 'ready' : 'pending'} />
        {preview?.failed && <p className="panel-note" role="status">{t('enhancementPreviewFailed')}</p>}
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
      <button className="button secondary" disabled={locked || !ready} onClick={() => apply(draft, true)}>{t('applyAllScores')}</button>
      <button className="button primary" disabled={locked || !ready} onClick={() => apply(draft, false)}>{t('applyImage')}</button>
    </div>
  </>
}
