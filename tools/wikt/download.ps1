$ErrorActionPreference = 'Continue'
$log = 'tools\wikt\download.log'
for ($i = 1; $i -le 40; $i++) {
  Add-Content $log "attempt $i $(Get-Date -Format o)"
  & curl.exe -L --ssl-no-revoke --retry 5 --retry-all-errors --retry-delay 2 -C - --max-time 1200 -o tools\wikt\en-en.tar.zst "https://github.com/xxyzz/wiktionary_stardict/releases/download/20261115/en-en.tar.zst" 2>>$log
  if ($LASTEXITCODE -eq 0) { Add-Content $log "DONE $(Get-Date -Format o)"; break }
  Start-Sleep -Seconds 3
}
