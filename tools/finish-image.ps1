$ErrorActionPreference = 'Stop'
$repairLock = [IO.File]::Open((Join-Path $PSScriptRoot 'image-repair.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
Start-Transcript -Path (Join-Path $PSScriptRoot 'image-repair.log') -Append
try {
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archivePath = Join-Path $PSScriptRoot 'android22-image.zip'
$destination = Join-Path $env:LOCALAPPDATA 'Android\Sdk\system-images\android-22\google_apis'
$archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
try {
    foreach ($entry in $archive.Entries) {
        if ($entry.FullName.EndsWith('/')) { continue }
        $target = Join-Path $destination $entry.FullName
        if ((Test-Path $target) -and (Get-Item $target).Length -eq $entry.Length) {
            Write-Output "Complete: $($entry.FullName)"
            continue
        }
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
        $completedBytes = if (Test-Path $target) { (Get-Item $target).Length } else { 0 }
        if ($completedBytes -gt $entry.Length) { throw "Unexpected file size: $target" }
        Write-Output "Resuming: $($entry.FullName) from $completedBytes of $($entry.Length) bytes"
        $inputStream = $entry.Open()
        $outputStream = $null
        try {
            $buffer = New-Object byte[] (1024 * 1024)
            $skippedBytes = 0L
            while ($skippedBytes -lt $completedBytes) {
                $readBytes = $inputStream.Read($buffer, 0, [int][Math]::Min($buffer.Length, $completedBytes - $skippedBytes))
                if (!$readBytes) { throw "Unexpected end of archive while resuming $target" }
                $skippedBytes += $readBytes
            }
            $outputStream = [IO.File]::Open($target, 'OpenOrCreate', 'Write', 'Read')
            $null = $outputStream.Seek($completedBytes, 'Begin')
            while (($readBytes = $inputStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
                $outputStream.Write($buffer, 0, $readBytes)
            }
            $outputStream.Flush($true)
        } finally {
            if ($outputStream) { $outputStream.Dispose() }
            $inputStream.Dispose()
        }
        if ((Get-Item $target).Length -ne $entry.Length) { throw "Incomplete extraction: $target" }
    }
} finally { $archive.Dispose() }
& (Join-Path $PSScriptRoot 'create-test-device.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Test device setup failed.' }
@{state='complete';time=(Get-Date).ToString('s')} | ConvertTo-Json | Set-Content (Join-Path $PSScriptRoot 'image-repair-status.json')
} catch {
    @{state='failed';error="$($_)";time=(Get-Date).ToString('s')} | ConvertTo-Json | Set-Content (Join-Path $PSScriptRoot 'image-repair-status.json')
    throw
} finally {
    Stop-Transcript
    $repairLock.Dispose()
}
