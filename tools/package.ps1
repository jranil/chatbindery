$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'extension'
$files = @('manifest.json','worker.js','panel.html','panel.css','panel.js','format.js','model.js',
  'store.js','health.js','obsidian.js','reader.js','backup.js','html.js','library.js','privacy.html','icon16.png','icon32.png','icon48.png','icon128.png','README.md')
$dist = Join-Path $root 'dist'
$dest = Join-Path $dist 'ChatBindery.zip'
foreach ($file in $files) {
  $path = Join-Path $source $file
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing file $file" }
  if ($file.EndsWith('.js')) {
    node --check $path
    if ($LASTEXITCODE -ne 0) { throw "Syntax error in $file" }
  }
}
node --test (Join-Path $root 'tests/*.test.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Tests failed' }
New-Item -ItemType Directory -Path $dist -Force | Out-Null
$files += 'LICENSE'
$inputs = $files | ForEach-Object { if ($_ -eq 'LICENSE') { Join-Path $root $_ } else { Join-Path $source $_ } }
Compress-Archive -LiteralPath $inputs -DestinationPath $dest -CompressionLevel Optimal -Force
$zip=[IO.Compression.ZipFile]::OpenRead($dest)
try {
  if ($zip.Entries.Count -ne $files.Count) { throw 'Unexpected ZIP contents' }
  foreach ($file in $files) {
    $stream = $zip.GetEntry($file).Open()
    try {
      $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
      $original = if ($file -eq 'LICENSE') { Join-Path $root $file } else { Join-Path $source $file }
      if ($hash -ne (Get-FileHash -LiteralPath $original -Algorithm SHA256).Hash) { throw "ZIP mismatch for $file" }
    } finally { $stream.Dispose() }
  }
} finally { $zip.Dispose() }
Get-Item -LiteralPath $dest | Select-Object FullName,Length
Get-FileHash -LiteralPath $dest -Algorithm SHA256 | Select-Object -ExpandProperty Hash
