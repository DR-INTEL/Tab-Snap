param([Parameter(Mandatory)][string]$Output)

Add-Type -AssemblyName System.Drawing
$studio = [System.Drawing.Image]::FromFile((Resolve-Path 'fixtures/studio-guitar.png').Path)
$ink = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(34,36,37))
$paper = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(248,247,240))
$line = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(108,109,104), 1.35)
$bar = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(65,66,62), 2)
$chordFont = [System.Drawing.Font]::new('Segoe UI', 24, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$noteFont = [System.Drawing.Font]::new('Consolas', 22, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$tabFont = [System.Drawing.Font]::new('Segoe UI', 23, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$first = @(0,2,2,0,1,0,3,2,0,2,2,0,1,0,3,5,3,2,0,2,2,3,2,0)
$variants = @(
    $first,
    @(0,2,2,0,1,0,3,2,0,2,2,0,1,0,3,5,3,2,0,2,2,3,2,7),
    @(3,2,0,0,3,5,7,5,3,2,0,1,3,2,0,2,3,5,3,1,0,2,3,0),
    @(5,3,1,2,3,2,0,3,2,3,5,7,5,3,2,0,0,3,2,0,3,2,0,2)
)
$chords = @(@('Am7','C','G','D/F#'), @('Am7','C','G','D/F#'), @('Em','G','Cmaj7','Am'), @('F','Dm','G','C'))
$strings = @(5,3,2,1,0,2,4,3,2,1,0,2,5,3,2,1,0,2,4,3,2,1,0,2)
for ($page = 0; $page -lt $variants.Count; $page++) {
    $bitmap = [System.Drawing.Bitmap]::new(1280,720)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.Clear([System.Drawing.Color]::FromArgb(23,21,20))
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $frame = [System.Drawing.Rectangle]::new(0,0,1280,450)
    $graphics.DrawImage($studio, $frame)
    $graphics.FillRectangle($paper, 28, 452, 1224, 246)
    $left = 121
    $right = 1194
    $top = 523
    for ($string = 0; $string -lt 6; $string++) {
        $y = $top + $string * 24
        $graphics.DrawLine($line, $left, $y, $right, $y)
    }
    for ($measure = 0; $measure -le 4; $measure++) {
        $x = $left + [int](($right - $left) * $measure / 4)
        $graphics.DrawLine($bar, $x, $top, $x, ($top + 120))
        if ($measure -lt 4) { $graphics.DrawString($chords[$page][$measure], $chordFont, $ink, ($x + 15), 478) }
    }
    for ($glyph = 0; $glyph -lt 3; $glyph++) {
        $graphics.DrawString('TAB'[$glyph].ToString(), $tabFont, $ink, 72, (538 + $glyph * 30))
    }
    for ($note = 0; $note -lt 24; $note++) {
        $x = 144 + $note * 43.9
        $string = $strings[($note + [Math]::Max(0,$page - 1)) % 24]
        $y = $top + $string * 24
        $graphics.FillRectangle($paper, ([single]($x - 2)), ([single]($y - 11)), 19, 22)
        $graphics.DrawString($variants[$page][$note].ToString(), $noteFont, $ink, ([single]$x), ([single]($y - 13)))
    }
    $end = Join-Path $Output "score-$page.png"
    $bitmap.Save($end, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bitmap.Dispose()
}
$studio.Dispose()
@($ink,$paper,$line,$bar,$chordFont,$noteFont,$tabFont) | ForEach-Object { $_.Dispose() }
