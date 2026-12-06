param(
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][string]$Manifest,
    [Parameter(Mandatory)][string]$Output,
    [int]$Columns = 3,
    [int]$Width = 600,
    [int]$ImageHeight = 105
)

Add-Type -AssemblyName System.Drawing
$items = Get-Content -Raw -Encoding utf8 $Manifest | ConvertFrom-Json
$rows = [Math]::Ceiling($items.Count / $Columns)
$tileHeight = $ImageHeight + 27
$bmp = [System.Drawing.Bitmap]::new(($Width * $Columns), ($rows * $tileHeight))
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(30,33,37))
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$font = [System.Drawing.Font]::new('Consolas', 13)
for ($i = 0; $i -lt $items.Count; $i++) {
    $item = $items[$i]
    $image = [System.Drawing.Image]::FromFile((Join-Path $Directory ($item.id + '.' + $item.format)))
    $x = ($i % $Columns) * $Width
    $y = [Math]::Floor($i / $Columns) * $tileHeight
    $w = [Math]::Min(($Width - 6), ($image.Width * $ImageHeight / $image.Height))
    $h = $w * $image.Height / $image.Width
    $g.DrawString(('{0:000}   {1:0.000}s' -f ($i + 1), $item.time), $font, [System.Drawing.Brushes]::White, ($x + 3), ($y + 3))
    $g.DrawImage($image, [System.Drawing.Rectangle]::new(($x + 3), ($y + 24), $w, $h))
    $image.Dispose()
}
$bmp.Save($Output, [System.Drawing.Imaging.ImageFormat]::Png)
$font.Dispose()
$g.Dispose()
$bmp.Dispose()
