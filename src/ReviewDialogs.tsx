import { client } from './client'
import { useState } from 'react'
import { ArrowLeft, ArrowRight, Crop, Merge, Scissors } from 'lucide-react'
import { clock, dimensions, errorKey, useI18n } from './i18n'
import type { Enhancement, ImageChoice, Join, Overrides, Roi, Sheet } from './types'
import { IconButton, Modal, Numeric } from './ui'
import { EnhancePanel } from './EnhancePanel'
import { ScoreImage, VersionPicker } from './ExportImages'

export function SheetReview({ sheet, project, jump, recrop, close, locked, video, canRecrop, choice, choose, chooseAll, crop, enhance, restore, duplicate }: {
  sheet: Sheet; project: string; jump: () => void; recrop: () => void; close: () => void; locked: boolean
  video: boolean; canRecrop: boolean; choice: ImageChoice; choose: (choice: ImageChoice) => void; chooseAll: (choice: ImageChoice) => void
  crop: (roi?: Roi) => void; enhance: (options: Enhancement, all: boolean) => void; restore: () => void; duplicate: () => void
}) {
  const { t } = useI18n()
  const [tab, setTab] = useState<'selected' | 'crop' | 'cleaned' | 'enhanced' | 'analysis' | 'compare' | 'video' | 'trim' | 'enhance'>('selected')
  const [trim, setTrim] = useState({ left: 0, right: 0, top: 0, bottom: 0 })
  const [zoom, setZoom] = useState(false)
  const [original, setOriginal] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function fullFrame() {
    setTab('video')
    if (original || loading) return
    setError('')
    setLoading(true)
    try { setOriginal(await client.original({ id: project, sheet: sheet.id })) }
    catch (cause) { setError(errorKey(cause)) }
    finally { setLoading(false) }
  }
  const inspected = tab === 'selected' ? sheet.selectedExportImage : tab === 'crop' ? sheet.originalImage
    : tab === 'cleaned' ? sheet.cleanedImage : tab === 'enhanced' ? sheet.enhancedImage : tab === 'analysis' ? sheet.analysisImage : undefined
  const comparison = sheet.cleanedImage ?? sheet.enhancedImage
  const actual = sheet.selectedExportImage.kind
  const batchChoice = actual === 'stitched' || actual === 'analysis' ? 'auto' : actual
  return <Modal title={t('originalTitle')} wide onClose={close}>
    <div className="score-version-controls">
      <div>
        <p>{t('currentExportImage', { version: t('imageKind.' + actual) })}</p>
        <VersionPicker sheet={sheet} value={choice} choose={(next) => { choose(next); setTab('selected') }} locked={locked} />
      </div>
      <button type="button" className="button small secondary" disabled={locked} onClick={() => { chooseAll(batchChoice); setTab('selected') }}>
        {t('useVersionForAll', { version: t('imageChoice.' + batchChoice) })}</button>
    </div>
    <div className="review-tabs">
      <button type="button" className="button small secondary" aria-pressed={tab === 'selected'} onClick={() => setTab('selected')}>{t('showSelectedExportImage')}</button>
      <button type="button" className="button small secondary" aria-pressed={tab === 'crop'} onClick={() => setTab('crop')}>{t('imageKind.' + sheet.originalImage.kind)}</button>
      {(['cleaned', 'enhanced', 'analysis'] as const).map((kind) => sheet[`${kind}Image`] &&
        <button key={kind} type="button" className="button small secondary" aria-pressed={tab === kind} onClick={() => setTab(kind)}>{t('imageKind.' + kind)}</button>)}
      {comparison && <button type="button" className="button small secondary" aria-pressed={tab === 'compare'} onClick={() => setTab('compare')}>{t('compare')}</button>}
      {video && <button type="button" className="button small secondary" aria-pressed={tab === 'video'} onClick={() => void fullFrame()}>{t('sourceFrame')}</button>}
      <button type="button" className="button small secondary" aria-pressed={tab === 'trim'} onClick={() => setTab('trim')}>{t('trimImage')}</button>
      <button type="button" className="button small secondary" aria-pressed={tab === 'enhance'} onClick={() => setTab('enhance')}>{t('enhanceImage')}</button>
      {tab !== 'trim' && tab !== 'enhance' && <button className="text-button" type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{t('actualPixels')}</button>}
    </div>
    {sheet.flags?.map((flag) => <p key={flag} className="review-warning">{t('flag.' + flag)}</p>)}
    {tab !== 'trim' && tab !== 'enhance' && <div className={'original-score ' + (zoom ? 'actual-pixels' : '')}>
      {inspected && <ScoreImage image={inspected} alt={t('imageKind.' + inspected.kind)} immediate />}
      {tab === 'compare' && comparison && <div className="comparison">
        <figure><figcaption>{t('imageKind.' + sheet.originalImage.kind)}</figcaption>
          <ScoreImage image={sheet.originalImage} alt={t('imageKind.' + sheet.originalImage.kind)} immediate /></figure>
        <figure><figcaption>{t('imageKind.' + comparison.kind)}</figcaption>
          <ScoreImage image={comparison} alt={t('imageKind.' + comparison.kind)} immediate /></figure>
      </div>}
      {tab === 'video' && (original ? <img src={original} alt={t('sourceFrame')} /> : <p className="review-warning">{t(error || 'sourceLoading')}</p>)}
    </div>}
    {tab === 'enhance' && <EnhancePanel project={project} sheet={sheet} apply={enhance} locked={locked} />}
    {tab === 'trim' && <>
      <div className="trim-preview">
        <ScoreImage image={sheet.selectedExportImage} alt={t('showSelectedExportImage')} immediate />
        <span style={{ left: 100 * trim.left / sheet.width + '%', right: 100 * trim.right / sheet.width + '%',
          top: 100 * trim.top / sheet.height + '%', bottom: 100 * trim.bottom / sheet.height + '%' }} />
      </div>
      <div className="phase4-form">
        {(['left', 'right', 'top', 'bottom'] as const).map((key) => {
          const other = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const
          const size = key === 'left' || key === 'right' ? sheet.width : sheet.height
          return <Numeric key={key} label={t(key)} value={trim[key]} min={0} max={Math.max(0, size - trim[other[key]] - 4)}
            suffix={t('unit.pixels')} onChange={(value) => setTrim({ ...trim, [key]: value })} />
        })}
      </div>
      <div className="modal-actions">
        <button className="button secondary" type="button" disabled={locked} onClick={() => crop()}>{t('autoCropImage')}</button>
        <button className="button primary" type="button" disabled={locked || !Object.values(trim).some(Boolean)} onClick={() => crop({
          x: trim.left / sheet.width, y: trim.top / sheet.height,
          w: (sheet.width - trim.left - trim.right) / sheet.width, h: (sheet.height - trim.top - trim.bottom) / sheet.height,
        })}>{t('applyCrop')}</button>
      </div>
    </>}
    <div className="modal-actions">
      <span className="modal-meta">{dimensions(sheet.width, sheet.height)} {t('unit.pixels')} · {clock(sheet.time, true)}</span>
      <button type="button" className="button secondary" disabled={locked} onClick={duplicate}>{t('duplicateSheet')}</button>
      {(sheet.rootId || sheet.enhancedImage) && <button className="button secondary" type="button" disabled={locked} onClick={restore}>{t('restoreSheet')}</button>}
      {video && <button type="button" className="button secondary" onClick={jump}>{t('goVideo')}</button>}
      {video && canRecrop && <button type="button" className="button secondary" disabled={locked} onClick={recrop}><Crop size={15} />{t('recrop')}</button>}
    </div>
  </Modal>
}

export function StitchReview({ joins, index, setIndex, sheets, apply, busy, close, issue }: {
  joins: Join[]; index: number; setIndex: (index: number) => void; sheets: Sheet[]
  apply: (id: string, change?: Overrides[string]) => void; busy: boolean; close: () => void; issue: string
}) {
  const { t } = useI18n()
  const boundary = joins[index]
  const a = sheets.find((sheet) => sheet.id === boundary.a)!
  const b = sheets.find((sheet) => sheet.id === boundary.b)!
  const [dx, setX] = useState(() => boundary.dx ?? Math.round(a.width / 2))
  const [dy, setY] = useState(boundary.dy)
  const [scale, setScale] = useState(boundary.scale)
  const left = Math.max(0, dx)
  const top = Math.max(0, dy)
  const right = Math.min(a.width, dx + b.width * scale)
  const bottom = Math.min(a.height, dy + b.height * scale)
  const overlaps = right > left && bottom > top
  const nextProblem = joins.findIndex((join, i) => i > index && (join.type === 'break' || join.type === 'same'))
  function image(sheet: Sheet, x: number, y: number, w: number, h: number) {
    return <figure><figcaption>{clock(sheet.time, true)}</figcaption><div className="overlap-image">
      <ScoreImage image={sheet.selectedExportImage} alt={t('scoreFragment')} immediate />
      {overlaps && <span style={{ left: x / sheet.width * 100 + '%', top: y / sheet.height * 100 + '%',
        width: w / sheet.width * 100 + '%', height: h / sheet.height * 100 + '%' }} />}
    </div></figure>
  }
  const joined = boundary.type === 'join'
  return <Modal wide title={t('alignmentReview')} onClose={close}>
    <div className="review-tabs">
      <IconButton label={t('priorBoundary')} disabled={index < 1 || busy} onClick={() => setIndex(index - 1)}><ArrowLeft size={16} /></IconButton>
      <span>{t('alignmentBoundary', { current: index + 1, total: joins.length })}</span>
      <IconButton label={t('nextBoundary')} disabled={index === joins.length - 1 || busy} onClick={() => setIndex(index + 1)}><ArrowRight size={16} /></IconButton>
      <button type="button" className="text-button" disabled={nextProblem < 0 || busy} onClick={() => setIndex(nextProblem)}>{t('showUncertain')}</button>
    </div>
    <p className={joined ? 'panel-note' : 'review-warning'}>{t(boundary.manual ? 'manualJoin' : joined ? 'joined' :
      boundary.type === 'split' ? 'split' : 'needsReview')} · {t('alignmentSources')}</p>
    <div className="comparison">
      {image(a, left, top, right - left, bottom - top)}
      {image(b, (left - dx) / scale, (top - dy) / scale, (right - left) / scale, (bottom - top) / scale)}
    </div>
    <div className="review-fields">
      <Numeric label={t('offsetX')} value={dx} min={-b.width} max={a.width} suffix={t('unit.pixels')} onChange={setX} disabled={busy} />
      <Numeric label={t('offsetY')} value={dy} min={-b.height} max={a.height} suffix={t('unit.pixels')} onChange={setY} disabled={busy} />
      <Numeric label={t('matchScale')} value={scale} min={0.8} max={1.2} step={0.01} onChange={setScale} disabled={busy} />
    </div>
    {issue && <p className="review-warning" role="alert">{t(issue)}</p>}
    <div className="modal-actions">
      <button type="button" className="text-button" disabled={busy} onClick={() => apply(b.id)}>{t('resetJoin')}</button>
      <button type="button" className="button secondary" disabled={busy} onClick={() => apply(b.id, { split: true })}><Scissors size={15} />{t('splitJoin')}</button>
      <button type="button" className="button primary" disabled={busy || !overlaps} onClick={() => apply(b.id, { dx, dy, scale })}>
        <Merge size={15} />{t(busy ? 'aligning' : 'applyJoin')}
      </button>
    </div>
  </Modal>
}
