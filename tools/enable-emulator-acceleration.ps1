# Run as administrator. This does not restart Windows automatically.
$ErrorActionPreference = 'Stop'
$logPath = Join-Path $PSScriptRoot 'emulator-acceleration.log'
Start-Transcript -Path $logPath -Append
try {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if (!$principal.IsInRole([Security.Principal.WindowsBuiltinRole]::Administrator)) { throw 'Run this script as administrator to enable Windows Hypervisor Platform.' }
    $feature = Get-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform
    if ($feature.State -ne 'Enabled') {
        $result = Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart
        Write-Output "Windows Hypervisor Platform enabled. Restart needed: $($result.RestartNeeded)"
    } else { Write-Output 'Windows Hypervisor Platform already enabled.' }
    & bcdedit.exe /set hypervisorlaunchtype Auto
    if ($LASTEXITCODE -ne 0) { throw 'Could not enable hypervisor startup.' }
    Write-Output 'Configuration complete. Save your work and restart Windows, then run emulator -accel-check.'
} catch {
    Write-Output "FAILED: $_"
    throw
} finally { Stop-Transcript }
