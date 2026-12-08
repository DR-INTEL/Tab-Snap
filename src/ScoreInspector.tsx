import { clock, useI18n } from './i18n'
import type { ScorePreview } from './types'
import { Modal } from './ui'

export function ScoreInspector({ preview, close }: { preview: ScorePreview; close: () => void }) {
  const { t, number } = useI18n()
  const percent = (value: number) => number(value, { style: 'percent', maximumFractionDigits: 1 })
  const [top, bottom] = preview.bounds
  return <Modal title={t('scorePreview')} onClose={close} wide>
    <dl className="score-inspector-metrics">
      <div><dt>{t('scoreTime')}</dt><dd>{clock(preview.time, true)}</dd></div>
      <div><dt>{t('scorePresence')}</dt><dd>{t('presence.' + preview.status)} · {percent(preview.confidence)}</dd></div>
      <div><dt>{t('scoreSurface')}</dt><dd>{t(preview.transparent ? 'surface.transparent' : 'surface.ordinary')}</dd></div>
      <div><dt>{t('scoreState')}</dt><dd>{t('scoreState.' + preview.state)}</dd></div>
      {preview.similarity !== undefined && <div><dt>{t('scoreSimilarity')}</dt><dd>{percent(preview.similarity)}</dd></div>}
      {preview.coverage !== undefined && <div><dt>{t('scoreCoverage')}</dt><dd>{percent(preview.coverage)}</dd></div>}
    </dl>
    <p>{t('scoreReason.' + preview.reason)}</p>
    <div className="score-inspector-images">
      <figure>
        <figcaption>{t('scoreOriginal')}</figcaption>
        <div className="score-overlay">
          <img src={preview.original} alt={t('scoreOriginal')} />
          {[preview.highlights, preview.cursor].map((ranges, kind) => ranges.map(([from, to]) =>
            <span aria-hidden="true" key={kind + ':' + from} className={kind ? 'cursor' : 'highlight'}
              style={{ left: from * 100 + '%', width: (to - from) * 100 + '%', top: top * 100 + '%', height: (bottom - top) * 100 + '%' }} />))}
        </div>
        {(preview.highlights.length > 0 || preview.cursor.length > 0) && <div className="score-overlay-key">
          {preview.highlights.length > 0 && <span className="highlight">{t('detectedHighlight')}</span>}
          {preview.cursor.length > 0 && <span className="cursor">{t('detectedPlayhead')}</span>}
        </div>}
      </figure>
      <figure><figcaption>{t('scoreNormalized')}</figcaption><img src={preview.normalized} alt={t('scoreNormalized')} /></figure>
      <figure><figcaption>{t('scoreFeatures')}</figcaption><img src={preview.features} alt={t('scoreFeatures')} /></figure>
    </div>
  </Modal>
}
