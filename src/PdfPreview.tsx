import { useI18n } from './i18n'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, FileText, LayoutTemplate, Minus, Plus, SlidersHorizontal } from 'lucide-react'
import type { PdfLayout, Placement } from '../shared/layout.mjs'
import type { ImageChoice, ImageSelection, PdfGraphics, PdfOptions, Sheet } from './types'
import { IconButton, Numeric, Switch } from './ui'
import { ScoreImage, VersionPicker } from './ExportImages'
import { choiceFor } from './scoreImages'

const paperPresets = {
  compact: { margin: 10, spacing: 2.5, scale: 100 },
  balanced: { margin: 14, spacing: 4, scale: 100 },
  comfortable: { margin: 14, spacing: 8, scale: 100 },
}

export function orderedSheets(sheets: Sheet[], order = [] as string[]) {
  if (!order.length) return sheets
  const byId = new Map(sheets.map((sheet) => [sheet.id, sheet]))
  const result = order.flatMap((id) => {
    const sheet = byId.get(id)
    byId.delete(id)
    return sheet ? [sheet] : []
  })
  return [...result, ...byId.values()]
}

export function pdfGraphics(settings: PdfOptions, layout: PdfLayout): PdfGraphics {
  const output: PdfGraphics = {}
  for (const key of ['title', 'header', 'footer'] as const) {
    const box = layout.labels[key]
    if (!box) continue
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(layout.contentWidth * 3))
    canvas.height = box.height * 3
    const context = canvas.getContext('2d')!
    context.scale(3, 3)
    context.fillStyle = '#17191d'
    const draw = (value: string, font: string, y: number) => {
      context.font = font + ' Arial, "Microsoft YaHei", sans-serif'
      context.fillText(value.trim(), 0, y, layout.contentWidth)
    }
    if (key === 'title') {
      if (settings.title.trim()) draw(settings.title, '700 20px', 21)
      if (settings.author?.trim()) draw(settings.author, '11px', settings.title.trim() ? 36 : 21)
    } else draw(settings[key] ?? '', '10px', 10)
    output[key] = canvas.toDataURL('image/png')
  }
  return output
}

export function PdfPreview({ sheets, settings, layout, graphics, selection, chooseImage, setSettings, checkpoint, locked, sourceControls, alignment }: {
  sheets: Sheet[]; settings: PdfOptions; setSettings: (settings: PdfOptions) => void
  layout: PdfLayout; graphics: PdfGraphics; selection: ImageSelection; chooseImage: (id: string, value: ImageChoice) => void; locked: boolean
  sourceControls?: React.ReactNode; alignment?: React.ReactNode
  checkpoint: () => void
}) {
  const { t } = useI18n()
  const [page, setPage] = useState(0)
  const [zoom, setZoom] = useState(85)
  const [fit, setFit] = useState<'width' | 'page' | null>(null)
  const [continuous, setContinuous] = useState(false)
  const [showSources, setShowSources] = useState(false)
  const [selected, setSelected] = useState('')
  const [space, setSpace] = useState({ width: 0, height: 0 })
  const stage = useRef<HTMLDivElement>(null)
  const images = useMemo(() => new Map(sheets.map((sheet) => [sheet.id, sheet])), [sheets])
  const total = layout.pages.length
  const active = Math.max(0, Math.min(page, total - 1))
  const selectedPage = layout.pages.findIndex((items) => items.some((item) => item.id === selected))
  const selectedIndex = sheets.findIndex((item) => item.id === selected)
  const row = settings.rows?.[selected] ?? {}
  const preset = settings.margins ? 'custom' : Object.entries(paperPresets).find(([, value]) =>
    value.margin === settings.margin && value.spacing === settings.spacing && value.scale === settings.scale)?.[0] ?? 'custom'
  const widthFit = space.width / layout.width
  const heightFit = space.height / layout.height
  const scale = fit ? Math.max(0.18, fit === 'page' ? Math.min(widthFit, heightFit) : widthFit) : zoom / 100
  useEffect(() => {
    if (!stage.current) return
    const observer = new ResizeObserver(([entry]) => setSpace({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { if (selectedPage >= 0) setPage(selectedPage) }, [selectedPage])
  function goTo(index: number) {
    setPage(index)
    if (continuous) stage.current?.querySelector('[data-page="' + index + '"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  function set<K extends keyof PdfOptions>(key: K, value: PdfOptions[K]) { setSettings({ ...settings, [key]: value }) }
  function updateRow(values: typeof row) { set('rows', { ...settings.rows, [selected]: { ...row, ...values } }) }
  function moveRow(index: number) {
    checkpoint()
    const order = sheets.map(({ id }) => id)
    order.splice(selectedIndex, 1)
    order.splice(index, 0, selected)
    set('order', order)
  }
  function movePage(direction: -1 | 1) {
    const target = layout.pages[selectedPage + direction]
    const source = layout.pages[selectedPage]
    if (!source || !target) return
    checkpoint()
    const order = sheets.map(({ id }) => id).filter((id) => id !== selected)
    const targetStart = target[0].id
    const position = order.indexOf(targetStart)
    order.splice(position, 0, selected)
    const rows = { ...settings.rows }
    const setBreak = (id: string, breakBefore: boolean) => { rows[id] = { ...rows[id], breakBefore } }
    for (const page of layout.pages) {
      const first = page.find(({ id }) => id !== selected)?.id
      if (first) setBreak(first, true)
    }
    setBreak(targetStart, false)
    setBreak(selected, true)
    setSettings({ ...settings, order, rows })
  }

  function paper(placements: Placement[], index: number, ratio: number, mini = false) {
    return <div className={'paper ' + (mini ? 'mini' : '')} style={{ width: layout.width * ratio, height: layout.height * ratio }}>
      {(['title', 'header', 'footer'] as const).map((key) => {
        const box = layout.labels[key]
        return box && graphics[key] && (key !== 'title' || index === 0) && <img key={key} className={'paper-' + key}
          alt={mini ? '' : settings[key]} src={graphics[key]} style={{
            left: layout.margin * ratio, top: box.y * ratio, width: layout.contentWidth * ratio, height: box.height * ratio,
          }} />
      })}
      {placements.map(({ id, x, y, width, height }) => {
        const sheet = images.get(id)!
        const position = { left: x * ratio, top: y * ratio, width: width * ratio, height: height * ratio }
        const image = <ScoreImage image={sheet.selectedExportImage}
          alt={mini ? '' : t('scoreFragment')} style={mini ? position : undefined} />
        return mini ? <Fragment key={id}>{image}</Fragment> : <button key={id} type="button"
          aria-label={t('chooseSheet', { number: sheets.indexOf(sheet) + 1 })} aria-pressed={selected === id}
          className={'paper-row' + (showSources && sheet.selectedExportImage.kind === 'original' ? ' export-original' : '')}
          data-sheet-id={sheet.id} style={position} onClick={() => setSelected(id)}>
          {image}{showSources && <span className="paper-source-label">{t('imageKind.' + sheet.selectedExportImage.kind)}</span>}
        </button>
      })}
      {settings.numbered && <span className="page-number" style={{
        bottom: (layout.height - layout.labels.numberY - 2) * ratio, fontSize: 9 * ratio,
      }}>{index + 1}</span>}
    </div>
  }

  return <div className="workspace pdf-workspace">
    <aside className="panel pdf-settings" aria-label={t('pdfSettings')}>
      <div className="panel-head"><h2><SlidersHorizontal size={17} />{t('pageSettings')}</h2></div>
      <div className="pdf-fields">
        {sourceControls}
        <label className="field"><span>{t('layoutPreset')}</span><select value={preset} onChange={(event) => {
          const values = paperPresets[event.target.value as keyof typeof paperPresets]
          setSettings(values ? { ...settings, ...values, margins: undefined } : { ...settings, margins: { ...settings.margins } })
        }}>{['compact', 'balanced', 'comfortable', 'custom'].map((key) => <option key={key} value={key}>{t('layout.' + key)}</option>)}</select></label>
        {(['title', 'author'] as const).map((key) => <label className="field" key={key}><span>{t(key === 'title' ? 'documentTitle' : 'author')}</span>
          <input value={settings[key] ?? ''} maxLength={150} placeholder={t('optional')} onChange={(event) => set(key, event.target.value)} /></label>)}
        <label className="field"><span>{t('paperSize')}</span><select value={settings.paper} onChange={(event) => set('paper', event.target.value as PdfOptions['paper'])}>
          <option value="a4">A4</option><option value="letter">{t('letter')}</option><option value="custom">{t('customPaper')}</option>
        </select></label>
        {settings.paper === 'custom' && <div className="phase4-form">
          <Numeric label={t('width')} value={settings.paperWidth ?? 210} min={90} max={600} suffix={t('unit.mm')} onChange={(v) => set('paperWidth', v)} />
          <Numeric label={t('height')} value={settings.paperHeight ?? 297} min={90} max={600} suffix={t('unit.mm')} onChange={(v) => set('paperHeight', v)} />
        </div>}
        <label className="field"><span>{t('orientation')}</span><select value={settings.orientation} onChange={(event) => set('orientation', event.target.value as PdfOptions['orientation'])}>
          <option value="portrait">{t('portrait')}</option><option value="landscape">{t('landscape')}</option>
        </select></label>
        <Numeric label={t('margins')} value={settings.margin} min={5} max={35} suffix={t('unit.mm')} onChange={(v) => setSettings({ ...settings, margin: v, margins: undefined })} />
        <details className="advanced-layout"><summary>{t('morePageSettings')}</summary>
          <div className="phase4-form">
            {(['top', 'right', 'bottom', 'left'] as const).map((key) => <Numeric key={key} label={t(key)} value={settings.margins?.[key] ?? settings.margin}
              min={5} max={45} suffix={t('unit.mm')} onChange={(v) => set('margins', { ...settings.margins, [key]: v })} />)}
          </div>
          {(['header', 'footer'] as const).map((key) => <label className="field" key={key}><span>{t(key)}</span>
            <input value={settings[key] ?? ''} maxLength={120} placeholder={t('optional')} onChange={(event) => set(key, event.target.value)} /></label>)}
        </details>
        <Numeric label={t('spacing')} value={settings.spacing} min={0} max={24} step={0.5} suffix={t('unit.mm')} onChange={(v) => set('spacing', v)} />
        <Numeric label={t('imageWidth')} value={settings.scale} min={25} max={100} suffix="%" onChange={(v) => set('scale', v)} />
        <Switch label={t('pageNumbers')} checked={settings.numbered} onChange={(v) => set('numbered', v)} />
        <div className="alignment-controls">
          <button type="button" className="button secondary" disabled={!settings.rows || locked} onClick={() => {
            checkpoint()
            const rows = Object.entries(settings.rows ?? {}).map(([id, value]) => [id, { ...value, breakBefore: false }])
            set('rows', Object.fromEntries(rows))
          }}>{t('repaginate')}</button>
          <button type="button" className="button secondary" disabled={(!settings.rows && !settings.order) || locked}
            onClick={() => { checkpoint(); setSettings({ ...settings, order: undefined, rows: undefined }) }}>{t('automaticLayout')}</button>
        </div>
        {alignment}
      </div>
    </aside>
    <section className="panel pdf-panel">
      <div className="panel-head"><h2><FileText size={17} />{t('pdfPreview')}</h2>
        <div className="panel-head-tools zoom-tools">
          <IconButton label={t('zoomOut')} disabled={scale <= 0.35} onClick={() => { setFit(null); setZoom(Math.max(35, Math.round(scale * 100) - 10)) }}><Minus size={15} /></IconButton>
          <button className="zoom-level" type="button" title={t('resetZoom')} onClick={() => { setFit(null); setZoom(85) }}>{Math.round(scale * 100)}%</button>
          <IconButton label={t('zoomIn')} disabled={scale >= 1.75} onClick={() => { setFit(null); setZoom(Math.min(175, Math.round(scale * 100) + 10)) }}><Plus size={15} /></IconButton>
        </div>
      </div>
      <div className="pdf-view-tools">
        <button type="button" className="text-button" aria-pressed={fit === 'width'} onClick={() => setFit('width')}>{t('fitWidth')}</button>
        <button type="button" className="text-button" aria-pressed={fit === 'page'} onClick={() => setFit('page')}>{t('fitPage')}</button>
        <Switch label={t('continuousPages')} checked={continuous} onChange={setContinuous} />
        <Switch label={t('showExportImageTypes')} checked={showSources} onChange={setShowSources} />
      </div>
      <div className={'pdf-stage ' + (continuous ? 'continuous' : '')} ref={stage}>
        {total ? (continuous ? layout.pages.map((items, index) => <div key={index} data-page={index}>{paper(items, index, scale)}</div>) :
          paper(layout.pages[active], active, scale)) :
          <div className="video-placeholder"><div className="empty-icon"><FileText size={26} /></div><h3>{t('noPreview')}</h3><p>{t('noPreviewHint')}</p></div>}
      </div>
      <div className="pdf-navigation">
        <IconButton label={t('previousPage')} disabled={active === 0} onClick={() => goTo(active - 1)}><ArrowLeft size={16} /></IconButton>
        {total ? <><input type="number" min={1} max={total} value={active + 1} aria-label={t('jumpPage')}
          onChange={(event) => goTo(Math.max(0, Math.min(total - 1, Number(event.target.value) - 1)))} />
          <span>{t('pagePosition', { page: active + 1, total })}</span></> : <span>{t('noPages')}</span>}
        <IconButton label={t('nextPage')} disabled={active >= total - 1} onClick={() => goTo(active + 1)}><ArrowRight size={16} /></IconButton>
      </div>
    </section>
    <aside className="panel pdf-pages" aria-label={t('pdfPages')}>
      <div className="panel-head"><h2><LayoutTemplate size={17} />{t('pages')}</h2><span className="count">{total}</span></div>
      {selectedIndex >= 0 && <div className="pdf-row-controls">
        <strong>{t('sheetIndex', { number: selectedIndex + 1 })}</strong>
        <p className="panel-note">{t('currentExportImage', { version: t('imageKind.' + sheets[selectedIndex].selectedExportImage.kind) })}</p>
        <VersionPicker sheet={sheets[selectedIndex]} value={choiceFor(sheets[selectedIndex], selection)}
          choose={(choice) => chooseImage(selected, choice)} locked={locked} />
        <div className="pdf-row-buttons">
          <button className="text-button" disabled={locked || selectedIndex === 0} onClick={() => moveRow(selectedIndex - 1)}>{t('moveUp')}</button>
          <button className="text-button" disabled={locked || selectedIndex >= sheets.length - 1} onClick={() => moveRow(selectedIndex + 1)}>{t('moveDown')}</button>
          <button className="text-button" disabled={locked || selectedPage < 1} onClick={() => movePage(-1)}>{t('movePreviousPage')}</button>
          <button className="text-button" disabled={locked || selectedPage >= total - 1} onClick={() => movePage(1)}>{t('moveNextPage')}</button>
        </div>
        <Switch label={t('pageBreak')} checked={Boolean(row.breakBefore)} disabled={locked || selectedIndex === 0} onChange={(breakBefore) => {
          checkpoint(); updateRow({ breakBefore })
        }} />
        <Numeric label={t('rowScale')} value={row.scale ?? 100} min={25} max={100} suffix="%" disabled={locked} onChange={(scale) => updateRow({ scale })} />
        <Numeric label={t('rowSpacing')} value={row.spacing ?? settings.spacing} min={0} max={24} suffix={t('unit.mm')} disabled={locked}
          onChange={(spacing) => updateRow({ spacing })} />
      </div>}
      <div className="page-list">{layout.pages.map((items, index) => <button key={index} type="button" className={index === active ? 'active' : ''}
        aria-label={t('goPage', { page: index + 1 })} onClick={() => goTo(index)}>
        {paper(items, index, 140 / layout.width, true)}<span>{index + 1}</span>
      </button>)}</div>
    </aside>
  </div>
}
