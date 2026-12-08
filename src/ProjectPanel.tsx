import { useRef, useState } from 'react'
import { ChevronDown, CirclePlay, FileVideo, FlaskConical, FolderOpen, Pause, Play, ScanLine, SlidersHorizontal, Square } from 'lucide-react'
import { clock, dimensions, useI18n } from './i18n'
import type { Detection, Direction, Extraction, Mode, Project, ScoreCandidate } from './types'
import { IconButton, Numeric, Switch } from './ui'
import defaults from '../shared/defaults.json'

const presetDefaults = defaults.extraction as Extraction
const presets: Record<string, { mode: Mode; options?: Partial<Extraction> }> = {
  auto: { mode: 'auto' },
  pages: { mode: 'pages' },
  cursor: { mode: 'cursor', options: { recoverCursor: true, ignoreCursor: true } },
  viewport: { mode: 'viewport' },
  horizontal: { mode: 'scroll', options: { samplingRate: 8, direction: 'x' } },
  vertical: { mode: 'scroll', options: { samplingRate: 8, direction: 'y' } },
}
const customKey = 'tabsnap-custom-extraction'

function readPreset(): { mode: Mode; options: Extraction } | null {
  try { return JSON.parse(localStorage.getItem(customKey) || 'null') }
  catch { return null }
}

export function ProjectPanel({ project, settings, setSettings, restore, open, openDemo, mode, setMode, active, paused, stopping,
  canAnalyze, opening, start, test, togglePause, cancel, detection, detecting, detect, canDetect,
  linked, relink, recommending, recommend, recommendation, useCandidate, nextCandidate, clearCandidate, openRemembered, native,
  preview, canPreview, previewing, scoreCandidates }: {
  project: Project | null; settings: Extraction; setSettings: (settings: Extraction) => void; restore: () => void
  open: () => void; openDemo?: () => void; mode: Mode; setMode: (value: Mode) => void
  active: boolean; paused: boolean; stopping: boolean; canAnalyze: boolean; opening: boolean
  start: () => void; test: () => void; togglePause: () => void; cancel: () => void
  detection: Detection | null; detecting: boolean; detect: () => void; canDetect: boolean
  linked: boolean; relink: (file?: File) => void; recommending: boolean; recommend: () => void; native: boolean
  recommendation: { total: number; current: number; sampled: number; support: number } | null
  useCandidate: () => void; nextCandidate: () => void; clearCandidate: () => void
  openRemembered?: () => void
  preview: (time?: number) => void; canPreview: boolean; previewing: boolean; scoreCandidates: ScoreCandidate[]
}) {
  const { t, number, bytes } = useI18n()
  const [advanced, setAdvanced] = useState(false)
  const [custom, setCustom] = useState(readPreset)
  const file = useRef<HTMLInputElement>(null)
  const effective = mode === 'auto' ? detection?.mode ?? 'unknown' : mode
  const preset = Object.entries(presets).find(([, value]) =>
    value.mode === mode && JSON.stringify({ ...presetDefaults, ...value.options }) === JSON.stringify(settings))?.[0] ?? 'custom'
  function set<K extends keyof Extraction>(key: K, value: Extraction[K]) { setSettings({ ...settings, [key]: value }) }
  return <aside className="panel project-panel" aria-label={t('projectSettings')}>
    <div className="panel-head"><h2><FolderOpen size={17} />{t('projectVideo')}</h2></div>
    <div className="project-scroll">
      <section className="project-source">
        {project ? <>
          <div className="source-file"><div className="file-icon">{project.thumbnail ?
            <img className="source-thumbnail" src={project.thumbnail} alt="" /> : <FileVideo size={21} strokeWidth={1.65} />}</div>
            <div className="file-details"><strong title={project.name}>{project.name}</strong>
              <small>{t(project.demo ? 'sampleVideo' : 'localVideo')} · {bytes(project.fileSize)}</small>
            </div>
          </div>
          <dl className="metadata">
            <div><dt>{t('resolution')}</dt><dd>{dimensions(project.width, project.height)}</dd></div>
            <div><dt>{t('duration')}</dt><dd>{clock(project.duration)}</dd></div>
            <div><dt>{t('frameRate')}</dt><dd>{number(project.fps)} {t('unit.fps')}</dd></div>
            <div><dt>{t('format')}</dt><dd>{project.name.split('.').pop()?.toUpperCase()}</dd></div>
          </dl>
          {!linked && <p className="panel-note" role="status">{t('projectVideoOffline')}</p>}
        </> : <><p className="panel-note">{t('importHint')}</p><p className="panel-note format-note">MP4 · MKV · MOV · AVI · WebM · M4V · MPG · MPEG</p></>}
        <div className="open-actions">
          <button className="button secondary" type="button" onClick={open} disabled={active || opening}><FolderOpen size={15} />{t('open')}</button>
          {openDemo && <IconButton className="secondary" label={t('demo')} onClick={openDemo} disabled={active || opening}><CirclePlay size={17} /></IconButton>}
        </div>
        {openRemembered && <button type="button" className="text-button" disabled={active || opening} onClick={openRemembered}>{t('openRemembered')}</button>}
        {project && !linked && <>
          {!native && <input type="file" ref={file} hidden accept=".mp4,.mkv,.mov,.avi,.webm,.m4v,.mpg,.mpeg" onChange={(event) => {
            const selected = event.target.files?.[0]
            event.target.value = ''
            if (selected) relink(selected)
          }} />}
          <button type="button" className="button secondary" disabled={opening} onClick={() => native ? relink() : file.current?.click()}>{t('relinkVideo')}</button>
        </>}
        {project && linked && <div className="region-tools">
          {recommendation && recommendation.total > 0 ? <>
            <p className="panel-note" role="status">{t('regionFound', { count: recommendation.support, total: recommendation.sampled })}</p>
            <button type="button" className="button primary" onClick={useCandidate}>{t('confirmRegion')}</button>
            <div className="region-actions">
              {recommendation.total > 1 && <button className="text-button" type="button" onClick={nextCandidate}>
                {t('nextCandidate', { page: recommendation.current + 1, total: recommendation.total })}</button>}
              <button type="button" className="text-button" onClick={clearCandidate}>{t('dismissRegion')}</button>
            </div>
          </> : recommendation && <p className="panel-note" role="status">{t('regionNotFound')}</p>}
          <button type="button" className="button secondary" disabled={opening || active || recommending} onClick={recommend}>
            <ScanLine size={15} />{t(recommending ? 'findingRegion' : 'recommendRegion')}</button>
        </div>}
      </section>
      <section className="settings-section">
        <h2 className="section-heading"><SlidersHorizontal size={16} />{t('settings')}</h2>
        <label className="field"><span>{t('extractionPreset')}</span>
          <select value={preset} disabled={active || opening} onChange={(event) => {
            const value = presets[event.target.value]
            if (value) {
              setMode(value.mode)
              setSettings({ ...presetDefaults, ...value.options })
            } else if (custom) {
              setMode(custom.mode)
              setSettings({ ...presetDefaults, ...custom.options })
            } else setAdvanced(true)
          }}>
            {[...Object.keys(presets), 'custom'].map((value) => <option key={value} value={value}>{t('extractPreset.' + value)}</option>)}
          </select>
        </label>
        <label className="field"><span>{t('modeLabel')}</span>
          <select value={mode} disabled={active || detecting} onChange={(event) => setMode(event.target.value as Mode)}>
            {(['auto', 'pages', 'cursor', 'viewport', 'scroll', 'manual'] as const).map((value) =>
              <option key={value} value={value}>{t('mode.' + value)}</option>)}
          </select>
        </label>
        <p className="panel-note">{t('modeHint.' + mode)}</p>
        {mode === 'auto' && <div className="mode-detection">
          <button type="button" className="button secondary" disabled={!canDetect} onClick={detect}><ScanLine size={15} />{t(detecting ? 'detecting' : 'detect')}</button>
          {detection && <p className="panel-note" role="status">
            {detection.mode === 'unknown' ? t('unknownHint') : t('detection', {
              mode: t('mode.' + detection.mode), confidence: number(detection.confidence, { style: 'percent', maximumFractionDigits: 0 }),
            })}
            {detection.flags.includes('cursor') && <span>{t('cursorObserved')}</span>}
          </p>}
        </div>}
        {mode !== 'manual' && <label className="field"><span>{t('scoreSurface')}</span>
          <select value={settings.surface} disabled={active || opening} onChange={(event) => set('surface', event.target.value as Extraction['surface'])}>
            {(['auto', 'ordinary', 'transparent'] as const).map((value) =>
              <option key={value} value={value}>{t('surface.' + value)}</option>)}
          </select>
        </label>}
        <button type="button" className="advanced-toggle" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
          <ChevronDown size={15} className={advanced ? 'rotated' : ''} /> {t('advanced')}
        </button>
        {advanced && <div className="advanced-fields">
        {mode !== 'manual' && <div className="switches">
          <Switch label={t('scorePresence')} checked={settings.presence} disabled={active} onChange={(value) => set('presence', value)} />
          <Switch label={t('normalizeHighlight')} checked={settings.normalizeHighlight} disabled={active} onChange={(value) => set('normalizeHighlight', value)} />
          <Switch label={t('highlight')} checked={settings.ignoreCursor} disabled={active} onChange={(value) => set('ignoreCursor', value)} />
          <Switch label={t('cleanOutput')} checked={settings.cleanOutput} disabled={active} onChange={(value) => set('cleanOutput', value)} />
          <Switch label={t('keepScoreCandidates')} checked={settings.keepCandidates} disabled={active} onChange={(value) => set('keepCandidates', value)} />
          {effective !== 'scroll' && <Switch label={t('repeatFilter')} checked={settings.consecutive} disabled={active} onChange={(value) => set('consecutive', value)} />}
        </div>}
          {mode !== 'manual' && <>
            {effective !== 'scroll' && <label className="field"><span>{t('recover')}</span>
              <select value={String(settings.recoverCursor)} disabled={active} onChange={(event) =>
                set('recoverCursor', event.target.value === 'auto' ? 'auto' : event.target.value === 'true')}>
                {(['auto', 'true', 'false'] as const).map((value) => <option key={value} value={value}>{t('recover.' + value)}</option>)}
              </select>
            </label>}
            {settings.presence && <Numeric label={t('presenceThreshold')} value={settings.presenceThreshold} min={0.15} max={0.9} step={0.01}
              disabled={active} onChange={(v) => set('presenceThreshold', v)} />}
            {settings.surface !== 'ordinary' && <Numeric label={t('backgroundSuppression')} value={settings.backgroundSuppression}
              min={0} max={1} step={0.05} disabled={active} onChange={(v) => set('backgroundSuppression', v)} />}
            <Numeric label={t('localContrast')} value={settings.localContrast} min={0.65} max={1.5} step={0.05}
              disabled={active} onChange={(v) => set('localContrast', v)} />
            {(settings.ignoreCursor || settings.recoverCursor) && <Numeric label={t('cursorSensitivity')} value={settings.cursorSensitivity}
              min={0} max={1} step={0.05} disabled={active} onChange={(v) => set('cursorSensitivity', v)} />}
            <button type="button" className="button secondary" disabled={!canPreview} onClick={() => preview()}>
              <FlaskConical size={15} />{t(previewing ? 'scorePreviewLoading' : 'scorePreview')}</button>
            <Numeric label={t('sampling')} value={settings.samplingRate} min={1} max={15} suffix={t('unit.fps')} disabled={active} onChange={(v) => set('samplingRate', v)} />
            {effective !== 'scroll' && <>
            <Numeric label={t('similarity')} value={settings.similarity} min={0.85} max={1} step={0.005} disabled={active} onChange={(v) => set('similarity', v)} />
            <Numeric label={t('localChange')} value={settings.localChange} min={0.01} max={0.4} step={0.005} disabled={active} onChange={(v) => set('localChange', v)} />
            <Numeric label={t('stableFrame')} value={settings.stableDuration} min={0.15} max={3} step={0.05} suffix={t('unit.seconds')} disabled={active} onChange={(v) => set('stableDuration', v)} />
            <Numeric label={t('minInterval')} value={settings.minimumInterval} min={0} max={8} step={0.05} suffix={t('unit.seconds')} disabled={active} onChange={(v) => set('minimumInterval', v)} />
            <Switch label={t('globalDedup')} checked={settings.global} disabled={active} onChange={(v) => set('global', v)} />
            {settings.recoverCursor && <p className="panel-note">{t('recoverHint')}</p>}
            <Switch label={t('transitions')} checked={settings.filterTransitions} disabled={active} onChange={(v) => set('filterTransitions', v)} />
            <Switch label={t('flagReset')} checked={settings.flagReset} disabled={active} onChange={(v) => set('flagReset', v)} />
            <p className="panel-note">{t('flagResetHint')}</p>
            </>}
            <Numeric label={t('minOverlap')} value={Math.round(settings.overlap * 100)} min={12} max={80} disabled={active} onChange={(v) => set('overlap', v / 100)} />
            <p className="panel-note">{t('minOverlapHint')}</p>
            <Numeric label={t('motionConfidence')} value={settings.motionConfidence} min={0.3} max={0.97} step={0.01} disabled={active} onChange={(v) => set('motionConfidence', v)} />
            <p className="panel-note">{t('motionHint')}</p>
            <label className="field"><span>{t('direction')}</span>
              <select value={settings.direction} disabled={active} onChange={(event) => set('direction', event.target.value as Direction)}>
                {(['auto', 'x', 'y', 'left', 'right', 'up', 'down'] as const).map((value) => <option key={value} value={value}>{t('direction.' + value)}</option>)}
              </select>
            </label>
          </>}
          {effective !== 'scroll' && <>
          <Switch label={t('imageEnhance')} checked={settings.enhance} disabled={active} onChange={(v) => set('enhance', v)} />
          {(mode === 'manual' || (!settings.recoverCursor && !settings.cleanOutput && !settings.enhance)) &&
          <label className="field"><span>{t('quality')}</span>
            <select value={settings.quality} disabled={active} onChange={(event) => set('quality', event.target.value as Extraction['quality'])}>
              <option value="lossless">{t('lossless')}</option><option value="jpeg">{t('jpeg')}</option>
            </select>
          </label>}
          </>}
          <button type="button" className="text-button" onClick={restore} disabled={active}>{t('restore')}</button>
          <button type="button" className="text-button" disabled={active} onClick={() => {
            const record = { mode, options: settings }
            localStorage.setItem(customKey, JSON.stringify(record))
            setCustom(record)
          }}>{t('savePreset')}</button>
          {custom && <button type="button" className="text-button" disabled={active} onClick={() => {
            setMode(custom.mode); setSettings({ ...presetDefaults, ...custom.options })
          }}>{t('loadPreset')}</button>}
        </div>}
        {scoreCandidates.length > 0 && <details className="score-candidates">
          <summary>{t('scoreCandidates', { count: scoreCandidates.length })}</summary>
          <p className="panel-note">{t('scoreCandidatesHint')}</p>
          <ul>{scoreCandidates.map((item) => <li key={item.reason + item.time}>
            <button type="button" className="text-button" disabled={!canPreview} onClick={() => preview(item.time)}>
              {clock(item.time, true)} · {t('scoreCandidate.' + item.reason)}
            </button>
          </li>)}</ul>
        </details>}
      </section>
    </div>
    <div className="project-actions">
      {active ? <>
        <button type="button" className="button primary" onClick={togglePause} disabled={stopping}>{paused ? <Play size={15} /> : <Pause size={15} />}{paused ? t('resume') : t('pauseAnalysis')}</button>
        <button type="button" className="button secondary" onClick={cancel} disabled={stopping}><Square size={13} />{stopping ? t('cancellingAction') : t('cancelAnalysis')}</button>
      </> : mode !== 'manual' ? <>
        <button type="button" className="button primary" onClick={start} disabled={!canAnalyze}><ScanLine size={17} />{t('start')}</button>
        <button type="button" className="button secondary" onClick={test} disabled={!canAnalyze}><FlaskConical size={15} />{t('testButton')}</button>
      </> : <p className="panel-note">{t('manualHint')}</p>}
    </div>
  </aside>
}
