$ErrorActionPreference = 'Stop'
$sdkPath = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$imagePath = Join-Path $sdkPath 'system-images\android-22\google_apis\x86'
foreach ($file in @('system.img','userdata.img','ramdisk.img','kernel-ranchu','source.properties')) {
    if (!(Test-Path (Join-Path $imagePath $file))) { throw "System image extraction is incomplete: $file" }
}
& (Join-Path $PSScriptRoot 'repair-sdk-metadata.ps1') -ImageDirectory 'system-images\android-22\google_apis\x86'
$avdPath = Join-Path $env:USERPROFILE '.android\avd\epub-reader-api22.ini'
if (!(Test-Path $avdPath)) {
    'no' | & (Join-Path $sdkPath 'cmdline-tools\latest\bin\avdmanager.bat') create avd -n 'epub-reader-api22' -k 'system-images;android-22;google_apis;x86' -d 'Nexus 5'
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the test device.' }
}
& (Join-Path $sdkPath 'emulator\emulator.exe') -list-avds
