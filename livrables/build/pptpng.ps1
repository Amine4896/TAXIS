param([string]$in, [string]$outdir)
New-Item -ItemType Directory -Force $outdir | Out-Null
Get-ChildItem $outdir -Filter *.png | Remove-Item -Force -Confirm:$false
$app = New-Object -ComObject PowerPoint.Application
$p = $app.Presentations.Open($in, $true, $false, $false)
$i = 1
foreach ($s in $p.Slides) { $s.Export((Join-Path $outdir ("slide{0:D2}.png" -f $i)), "PNG", 1333, 750); $i++ }
$p.Close(); $app.Quit()
