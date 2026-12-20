$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$src = Join-Path $root '04-DFD.html'
$out = Join-Path $root '04-DFD.pdf'
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
    $doc = $word.Documents.Open($src, $false, $false)
    # A4 landscape fits the wide DFD figures and tables
    $doc.PageSetup.Orientation = 1
    $doc.PageSetup.TopMargin = 20
    $doc.PageSetup.BottomMargin = 20
    $doc.PageSetup.LeftMargin = 20
    $doc.PageSetup.RightMargin = 20
    $doc.PageSetup.HeaderDistance = 15
    $doc.PageSetup.FooterDistance = 15
    $doc.ExportAsFixedFormat($out, 17)
    $doc.Close($false)
    Write-Output "PDF OK: $out"
} catch {
    Write-Output ("ERROR: " + $_.Exception.Message)
} finally {
    try { $word.Quit() } catch {}
}
