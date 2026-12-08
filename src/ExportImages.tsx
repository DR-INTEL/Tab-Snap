import { useI18n } from './i18n'
import { imageChoices } from './scoreImages'
import type { ImageChoice, ImageSelection, ScoreAsset, Sheet } from './types'

export function ScoreImage({ image, alt, style, immediate = false }: {
  image: ScoreAsset; alt: string; style?: React.CSSProperties; immediate?: boolean
}) {
  return <img src={image.url} alt={alt} style={style} loading={immediate ? 'eager' : 'lazy'}
    data-score-image={image.id} data-image-kind={image.kind} />
}

export function VersionPicker({ sheet, value, choose, locked }: {
  sheet: Sheet; value: ImageChoice; choose: (choice: ImageChoice) => void; locked: boolean
}) {
  const { t } = useI18n()
  return <label className="field export-version-picker"><span>{t('exportImageVersion')}</span>
    <select value={value} disabled={locked} onChange={(event) => choose(event.target.value as ImageChoice)}>
      {imageChoices.map((choice) => <option key={choice} value={choice}
        disabled={(choice === 'cleaned' && !sheet.cleanedImage) || (choice === 'enhanced' && !sheet.enhancedImage)}>
        {t(choice === 'original' && sheet.originalImage.kind === 'stitched' ? 'imageKind.stitched' : 'imageChoice.' + choice)}
      </option>)}
    </select>
  </label>
}

export function ExportImagesPanel({ rows, sources, selection, chooseAll, locked }: {
  rows: Sheet[]; sources: Sheet[]; selection: ImageSelection; chooseAll: (choice: ImageChoice) => void; locked: boolean
}) {
  const { t } = useI18n()
  if (!rows.length) return null
  const kinds = ['original', 'cleaned', 'enhanced', 'stitched'] as const
  const describe = (sheets: Sheet[]) => kinds.flatMap((kind) => {
    const size = sheets.filter(({ selectedExportImage }) => selectedExportImage.kind === kind).length
    return size ? [t('imageKind.' + kind) + ' ' + size] : []
  }).join(' · ')
  const choices = [...rows, ...sources]
  const mixed = choices.some(({ id }) => selection.choices[id] && selection.choices[id] !== selection.preference)
  return <section className="export-image-panel" aria-label={t('exportImages')}>
    <label className="field"><span>{t('exportImagePolicy')}</span>
      <select value={mixed ? 'mixed' : selection.preference} disabled={locked} onChange={(event) => chooseAll(event.target.value as ImageChoice)}>
        {mixed && <option value="mixed" disabled>{t('imageChoice.mixed')}</option>}
        {imageChoices.map((choice) => <option key={choice} value={choice}
          disabled={(choice === 'cleaned' && !choices.some((sheet) => sheet.cleanedImage)) ||
            (choice === 'enhanced' && !choices.some((sheet) => sheet.enhancedImage))}>{t('imageChoice.' + choice)}</option>)}
      </select>
    </label>
    <p className="panel-note" aria-live="polite">{t('exportImageCount', { count: rows.length })} · {describe(rows)}</p>
    {rows.some(({ selectedExportImage }) => selectedExportImage.kind === 'stitched') &&
      <p className="panel-note">{t('stitchedSources', { versions: describe(sources) })}</p>}
    {rows.some(({ selectedExportImage }) => selectedExportImage.kind === 'original') && <p className="panel-note">{t('originalExportHint')}</p>}
  </section>
}
