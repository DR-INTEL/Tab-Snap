import { useState } from 'react'
import { ArrowDown, ArrowUp, Camera, Check, Copy, Crop, ExternalLink, GripVertical, Images, ListChecks, MoreHorizontal, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import { clock, useI18n } from './i18n'
import type { Enhancement, Sheet } from './types'
import { IconButton } from './ui'
import { ScoreImage } from './EnhancePanel'

export function SheetsPanel({ sheets, current, chosen, setChosen, jump, inspect, recrop, remove, reorder, capture, canCapture, locked,
  duplicate, restore, edited, project, useRestored, linked }: {
  sheets: Sheet[]; current: string | null; chosen: Set<string>; setChosen: (value: Set<string>) => void
  jump: (sheet: Sheet) => void; inspect: (sheet: Sheet) => void; recrop: (sheet: Sheet) => void
  remove: (ids: string[]) => void; reorder: (id: string, target: string) => void; capture: () => void
  canCapture: boolean; locked: boolean
  duplicate: (item: Sheet) => void; restore: (item: Sheet) => void; edited: Record<string, Enhancement>; project?: string; useRestored: boolean; linked: boolean
}) {
  const { t } = useI18n()
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const menuIndex = menu ? sheets.findIndex((entry) => entry.id === menu.id) : -1
  const item = menuIndex < 0 ? null : sheets[menuIndex]

  function toggle(id: string) {
    const next = new Set(chosen)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setChosen(next)
  }

  return <aside className="panel sheets-panel" aria-label={t('sheets')}>
    <div className="panel-head"><h2><Images size={17} />{t('sheets')}</h2><span className="count">{sheets.length}</span></div>
    <div className="sheets-top"><button type="button" className="button capture-button" aria-label={t('capture')} onClick={capture} disabled={!canCapture}>
      <Camera size={16} />{t('capture')}<kbd aria-hidden>C</kbd></button>
    </div>
    <div className="sheet-list">
      {!sheets.length && <div className="empty-sheets"><Images size={26} strokeWidth={1.4} /><h3>{t('noSheets')}</h3><p>{t('noSheetsHint')}</p></div>}
      {sheets.map((sheet, index) => <article key={sheet.id}
        className={'sheet-card ' + (current === sheet.id ? 'current ' : '') + (chosen.has(sheet.id) ? 'chosen ' : '') + (over === sheet.id && drag !== sheet.id ? 'drop-target' : '')}
        draggable={!locked} onDragStart={(event) => {
          setDrag(sheet.id)
          event.dataTransfer.setData('application/x-tabsnap-sheet', sheet.id)
          event.dataTransfer.effectAllowed = 'move'
        }} onDragEnd={() => { setDrag(null); setOver(null) }} onDragOver={(event) => {
          if (drag && !locked) { event.preventDefault(); setOver(sheet.id); event.dataTransfer.dropEffect = 'move' }
        }} onDrop={(event) => {
          if (!drag || locked) return
          event.preventDefault()
          event.stopPropagation()
          reorder(drag, sheet.id)
          setDrag(null)
          setOver(null)
        }}>
        <div className="sheet-top">
          <span className="sheet-order"><GripVertical size={14} /><strong>{t('sheetIndex', { number: String(index + 1).padStart(2, '0') })}</strong>
            {!!sheet.flags?.length && <span className="sheet-flag" aria-label={t('needsReview')} title={sheet.flags.map((flag) => t('flag.' + flag)).join(' ')}><TriangleAlert size={13} /></span>}
          </span>
          <div className="sheet-actions">
            <label className="sheet-check" title={t('selectSheet')}><input type="checkbox" aria-label={t('chooseSheet', { number: index + 1 })}
              checked={chosen.has(sheet.id)} onChange={() => toggle(sheet.id)} /><Check size={12} aria-hidden /></label>
            <IconButton label={t('actionsSheet', { number: index + 1 })} onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              setMenu({ id: sheet.id, x: Math.max(8, rect.right - 184), y: Math.min(rect.bottom + 4, window.innerHeight - 280) })
            }}><MoreHorizontal size={16} /></IconButton>
          </div>
        </div>
        <button className="sheet-image" type="button" onClick={() => inspect(sheet)} aria-label={t('inspectSheet', { number: index + 1 })}>
          <ScoreImage sheet={sheet} alt="" project={project} options={edited[sheet.id]} variant={useRestored} /><span><ExternalLink size={13} /></span>
        </button>
        <div className="sheet-bottom">
          {linked ? <button type="button" className="time-link" onClick={() => jump(sheet)} title={t('timeJump')}>{clock(sheet.time, true)}</button> :
            <span>{clock(sheet.time, true)}</span>}
          <span>{sheet.source === 'manual' ? t('manual') : t('auto')}</span>
        </div>
      </article>)}
    </div>
    <div className="sheets-footer">
      <button className="text-button" type="button" disabled={!sheets.length} onClick={() => setChosen(chosen.size === sheets.length ? new Set() : new Set(sheets.map((sheet) => sheet.id)))}>
        <ListChecks size={15} />{chosen.size ? t('chosenCount', { count: chosen.size }) : t('selectAll')}
      </button>
      {chosen.size > 0 && <IconButton label={t('deleteSelected')} disabled={locked} className="danger" onClick={() => remove([...chosen])}><Trash2 size={15} /></IconButton>}
    </div>
    {menu && item && <>
      <button className="menu-backdrop" tabIndex={-1} type="button" aria-label={t('dismissSheet')} onClick={() => setMenu(null)} />
      <div className="sheet-menu" style={{ left: menu.x, top: menu.y }} onKeyDown={(event) => { if (event.key === 'Escape') setMenu(null) }}>
        <button autoFocus onClick={() => { inspect(item); setMenu(null) }}><ExternalLink size={15} />{t('viewOriginal')}</button>
        <button disabled={locked || !linked} onClick={() => { recrop(item); setMenu(null) }}><Crop size={15} />{t('recropInVideo')}</button>
        <button disabled={locked} onClick={() => { duplicate(item); setMenu(null) }}><Copy size={15} />{t('duplicateSheet')}</button>
        <button disabled={locked || !(item.rootId || edited[item.id])} onClick={() => { restore(item); setMenu(null) }}><RotateCcw size={15} />{t('restoreSheet')}</button>
        <button disabled={locked || menuIndex === 0} onClick={() => { reorder(item.id, sheets[menuIndex - 1].id); setMenu(null) }}><ArrowUp size={15} />{t('moveUp')}</button>
        <button disabled={locked || menuIndex === sheets.length - 1} onClick={() => { reorder(item.id, sheets[menuIndex + 1].id); setMenu(null) }}><ArrowDown size={15} />{t('moveDown')}</button>
        <button className="danger" disabled={locked} onClick={() => { remove([item.id]); setMenu(null) }}><Trash2 size={15} />{t('deleteSheet')}</button>
      </div>
    </>}
  </aside>
}
