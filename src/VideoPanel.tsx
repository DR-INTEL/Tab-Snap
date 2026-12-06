import { client } from './client'
import { useEffect, useImperativeHandle, useRef, useState, type PointerEvent, type Ref } from 'react'
import { Camera, Crop, Film, Maximize, Pause, Play, RotateCcw, Scan, SkipBack, SkipForward, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react'
import { clock, dimensions, useI18n } from './i18n'
import type { Project, Roi, Sheet } from './types'
import { IconButton } from './ui'

export type Player = { playPause: () => void; pause: () => void; time: () => number; step: (direction: -1 | 1) => void }
type Point = { x: number; y: number }
type Gesture = { handle: string; at: Point; before: Roi | null; pointer: number }
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(value, max))

export function VideoPanel({ playerRef, project, roi, setRoi, time, setTime, seek, seekTarget, sheets, recropping, capture, draw, setDraw,
  open, sample, onError, opening, disabled, editRoi, recommendation }: {
  playerRef: Ref<Player>; project: Project | null; roi: Roi | null; setRoi: (roi: Roi | null) => void
  time: number; setTime: (value: number) => void; seek: (value: number) => void; seekTarget: { time: number } | null; sheets: Sheet[]
  recropping: boolean; capture: () => void; draw: boolean; setDraw: (value: boolean) => void
  open: () => void; sample?: () => void; onError: (message: string) => void; opening: boolean; disabled: boolean; editRoi: () => void
  recommendation?: Roi
}) {
  const { t } = useI18n()
  const panel = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const actual = useRef(0)
  const stepToken = useRef(0)
  const fallback = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [rate, setRate] = useState(1)
  const [src, setSrc] = useState(project?.videoUrl)
  const [fitting, setFitting] = useState({ width: 0, height: 0 })
  const [ready, setReady] = useState(false)
  const [converting, setConverting] = useState(false)

  useEffect(() => {
    setSrc(project?.videoUrl)
    fallback.current = false
    actual.current = project?.time ?? 0
    stepToken.current++
  }, [project])

  useEffect(() => {
    if (!stage.current || !project) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      const w = Math.min(width, height * project.displayAspect)
      setFitting({ width: w, height: w / project.displayAspect })
    })
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [project])

  useEffect(() => {
    const node = video.current
    const output = canvas.current
    if (!node || !project) return
    let handle: number
    const context = output?.getContext('2d')
    function render() {
      if (!node || !output || !context || node.readyState < 2 || !roi || roi.w <= 0 || roi.h <= 0) return
      const w = node.videoWidth * roi.w
      const h = node.videoHeight * roi.h
      if (w < 1 || h < 1) return
      const width = Math.round(Math.min(1120, w))
      const height = Math.max(1, Math.round(width / (project!.width * roi.w / (project!.height * roi.h))))
      if (output.width !== width || output.height !== height) {
        output.width = width
        output.height = height
      }
      context.drawImage(node, node.videoWidth * roi.x, node.videoHeight * roi.y, w, h, 0, 0, width, height)
    }
    function onFrame(_now: number, info: VideoFrameCallbackMetadata) {
      actual.current = info.mediaTime
      render()
      if (node) handle = node.requestVideoFrameCallback(onFrame)
    }
    node.addEventListener('seeked', render)
    node.addEventListener('loadeddata', render)
    render()
    handle = node.requestVideoFrameCallback(onFrame)
    return () => {
      node.cancelVideoFrameCallback(handle)
      node.removeEventListener('seeked', render)
      node.removeEventListener('loadeddata', render)
    }
  }, [roi, src, project])

  useEffect(() => {
    const node = video.current
    if (!node || !project || !ready || !seekTarget) return
    if (Math.abs(node.currentTime - seekTarget.time) >= 0.0005) node.currentTime = clamp(seekTarget.time, 0, node.duration || project.duration)
  }, [seekTarget, project, ready])

  function getTime() {
    const current = video.current?.currentTime ?? time
    return Math.abs(current - actual.current) <= Math.max(0.06, 1.7 / (project?.fps ?? 30)) ? actual.current : current
  }

  function playPause() {
    const node = video.current
    if (!node || !ready) return
    if (node.paused) void node.play().catch(() => onError('VIDEO_FAILED'))
    else node.pause()
  }

  async function step(direction: -1 | 1) {
    if (!project || !ready) return
    video.current?.pause()
    const token = ++stepToken.current
    const at = video.current?.currentTime ?? time
    try {
      const next = await client.step({ id: project.id, time: at, direction })
      if (token === stepToken.current) {
        if (video.current) video.current.currentTime = next
        seek(next)
      }
    } catch (error) {
      onError((error as Error).message)
    }
  }

  useImperativeHandle(playerRef, () => ({ playPause, time: getTime, pause: () => video.current?.pause(), step }))

  function point(event: PointerEvent): Point {
    const rect = frame.current!.getBoundingClientRect()
    return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) }
  }

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!ready || disabled || event.button !== 0) return
    const target = (event.target as HTMLElement).dataset.handle
    if (!target && roi && !draw) return
    event.preventDefault()
    video.current?.pause()
    const at = point(event)
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = { at, before: roi, handle: draw || !roi ? 'new' : target!, pointer: event.pointerId }
  }

  function nextRegion(at: Point): Roi | null {
    if (!gesture.current || !project) return null
    const { before, at: from, handle } = gesture.current
    const dx = at.x - from.x
    const dy = at.y - from.y
    if (handle === 'new' || !before) return { x: Math.min(from.x, at.x), y: Math.min(from.y, at.y), w: Math.abs(dx), h: Math.abs(dy) }
    if (handle === 'move') return { ...before, x: clamp(before.x + dx, 0, 1 - before.w), y: clamp(before.y + dy, 0, 1 - before.h) }
    const right = before.x + before.w
    const bottom = before.y + before.h
    const minX = 4 / project.width
    const minY = 4 / project.height
    const x = handle.includes('w') ? clamp(before.x + dx, 0, right - minX) : before.x
    const y = handle.includes('n') ? clamp(before.y + dy, 0, bottom - minY) : before.y
    const r = handle.includes('e') ? clamp(right + dx, x + minX, 1) : right
    const b = handle.includes('s') ? clamp(bottom + dy, y + minY, 1) : bottom
    return { x, y, w: r - x, h: b - y }
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== gesture.current?.pointer || !project) return
    const next = nextRegion(point(event))
    const valid = next && next.w * project.width >= 4 && next.h * project.height >= 4
    setRoi(valid ? next : gesture.current.before)
    gesture.current = null
    if (valid) setDraw(false)
  }

  async function onVideoError() {
    if (!project || !src) return
    if (fallback.current) {
      setReady(false)
      onError('VIDEO_FAILED')
      return
    }
    fallback.current = true
    setConverting(true)
    try { setSrc(await client.proxy({ id: project.id })) }
    catch (error) { onError((error as Error).message) }
    finally { setConverting(false) }
  }

  const selectedSize = project && roi ? dimensions(
    Math.round((roi.x + roi.w) * project.width) - Math.round(roi.x * project.width),
    Math.round((roi.y + roi.h) * project.height) - Math.round(roi.y * project.height),
  ) : ''
  const progress = project ? Math.min(100, time / project.duration * 100) : 0
  return <section className="panel video-panel" ref={panel} aria-label={t('video')}>
    <div className="panel-head">
      <h2><Film size={17} />{t('video')}</h2>
      <div className="panel-head-tools">{project && <span className="resolution">{dimensions(project.width, project.height)}</span>}
        <IconButton label={t('fullscreen')} disabled={!project} onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen()
          else void panel.current?.requestFullscreen().catch(() => {})
        }}><Maximize size={15} /></IconButton>
      </div>
    </div>
    <div className="player">
      <div className="player-stage" ref={stage}>
        {project ? <div className={'video-frame ' + (draw || !roi ? 'drawing' : '')} style={fitting} ref={frame}
          onPointerDown={begin} onPointerMove={(event) => {
            if (gesture.current?.pointer === event.pointerId) setRoi(nextRegion(point(event)))
          }} onPointerUp={finish} onPointerCancel={() => {
            if (gesture.current) setRoi(gesture.current.before)
            gesture.current = null
          }}>
          <video src={src} poster={project.thumbnail} ref={video} preload="auto" muted={muted} playsInline
            onLoadedMetadata={(event) => {
              const node = event.currentTarget
              node.currentTime = clamp(time, 0, node.duration)
              node.playbackRate = rate
              setPlaying(!node.paused)
              setReady(true)
            }}
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
            onLoadStart={() => { setReady(false); setPlaying(false) }}
            onError={() => void onVideoError()} />
          {recommendation && <div className="roi roi-suggested" aria-label={t('recommendedRegion')}
            style={{ left: recommendation.x * 100 + '%', top: recommendation.y * 100 + '%',
              width: recommendation.w * 100 + '%', height: recommendation.h * 100 + '%' }}>
            <span className={'roi-badge ' + (recommendation.y < 0.09 ? 'inside' : '')}><Scan size={11} />{t('recommendedRegion')}</span>
          </div>}
          {roi && roi.w > 0 && roi.h > 0 && <div className="roi" data-handle="move" aria-label={t('selectedRegion')}
            style={{ left: roi.x * 100 + '%', top: roi.y * 100 + '%', width: roi.w * 100 + '%', height: roi.h * 100 + '%' }}>
            <span className={'roi-badge ' + (roi.y < 0.09 ? 'inside' : '')}><Scan size={11} />{recropping ? t('recrop') : t('regionBadge')}</span>
            {['nw', 'ne', 'sw', 'se'].map((direction) => <span key={direction} className={'roi-handle ' + direction} data-handle={direction} />)}
          </div>}
        </div> : <div className="video-placeholder"><div className="empty-icon"><Film size={28} strokeWidth={1.5} /></div>
          <h3>{t('openVideoHeading')}</h3><p>{t('dropHint')}</p>
          <div><button type="button" className="button secondary" onClick={open} disabled={opening}>{t('open')}</button>
            {sample && <button type="button" className="text-button" onClick={sample} disabled={opening}>{t('trySample')}</button>}</div>
        </div>}
        {converting && <div className="video-loading">{t('previewLoading')}</div>}
      </div>
      <div className="transport">
        <div className="timeline" style={{ '--timeline-progress': progress + '%' } as React.CSSProperties}>
          <div className="timeline-marks" aria-hidden>{project && sheets.map((sheet) => <i key={sheet.id} style={{ left: (sheet.time / project.duration * 100) + '%' }} />)}</div>
          <input type="range" aria-label={t('timeline')} min={0} max={project?.duration || 1} step={0.001} value={time}
            disabled={!ready} onChange={(event) => { stepToken.current++; seek(Number(event.target.value)) }} />
        </div>
        <div className="transport-row">
          <div className="timecode"><strong>{clock(time, true)}</strong><span>/</span><span>{clock(project?.duration || 0)}</span></div>
          <div className="transport-center">
            <IconButton label={t('previousFrame')} disabled={!ready} onClick={() => void step(-1)}><SkipBack size={16} /></IconButton>
            <IconButton className="play-button" label={playing ? t('pausePlayback') : t('playPlayback')} disabled={!ready} onClick={playPause}>
              {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            </IconButton>
            <IconButton label={t('nextFrame')} disabled={!ready} onClick={() => void step(1)}><SkipForward size={16} /></IconButton>
          </div>
          <div className="transport-end">
            <IconButton label={muted ? t('unmute') : t('mute')} disabled={!ready} onClick={() => setMuted(!muted)}>{muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</IconButton>
            <select className="speed" aria-label={t('speed')} value={rate} disabled={!ready} onChange={(event) => {
              const next = Number(event.target.value)
              if (video.current) video.current.playbackRate = next
              setRate(next)
            }}>{[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => <option key={value} value={value}>{value}×</option>)}</select>
          </div>
        </div>
      </div>
    </div>
    <div className="region-section">
      <div className="region-header">
        <h2><Crop size={16} />{t('region')}</h2>
        <div className="region-tools">{roi && <span className="region-size">{selectedSize} {t('unit.pixels')}</span>}
          <button type="button" className={'button small ' + (draw ? 'active-outline' : 'secondary')} aria-pressed={draw}
            disabled={!ready || disabled} onClick={() => setDraw(!draw)}><Scan size={14} />{t('draw')}</button>
          <IconButton className="secondary" label={t('editRegion')} disabled={!roi || disabled} onClick={editRoi}><SlidersHorizontal size={14} /></IconButton>
          <IconButton className="secondary" label={t('reset')} disabled={!roi || disabled} onClick={() => { setRoi(null); setDraw(true) }}><RotateCcw size={14} /></IconButton>
        </div>
      </div>
      <div className={'region-image ' + (roi ? 'has-region' : '')}>
        {roi ? <canvas ref={canvas} aria-label={t('regionPreview')} /> : <span>{project ? t('drawHint') : t('regionEmpty')}</span>}
        {recropping && roi && <IconButton className="recrop-shortcut" label={t('applyNewCrop')} onClick={capture} disabled={disabled}><Camera size={16} /></IconButton>}
      </div>
    </div>
  </section>
}
