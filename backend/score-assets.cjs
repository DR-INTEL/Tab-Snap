const variantNames = ['analysisImage', 'cleanedImage', 'enhancedImage']

function scoreImages(sheet) {
  const { id, width, height, format } = sheet
  const base = { id, width, height, format, kind: sheet.stitched ? 'stitched' : 'original' }
  return [base, ...variantNames.flatMap((name) => {
    const image = sheet[name] ?? (name === 'cleanedImage' && sheet.recovered ? { id: sheet.recovered } : null)
    if (!image) return []
    return [{ id: image.id, width: image.width ?? width, height: image.height ?? height, format: 'png', kind: name.slice(0, -5) }]
  })]
}

module.exports = { scoreImages, variantNames }
