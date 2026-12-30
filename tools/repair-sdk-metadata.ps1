param([string]$ImageDirectory = '')

$ErrorActionPreference = 'Stop'
$sdkPath = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$repositoryFile = Join-Path $PSScriptRoot 'repo.xml'
[xml]$repository = Get-Content -Raw $repositoryFile

function Register-SdkPackage([string]$packagePath, [string]$relativeDirectory, [string]$requiredFile) {
    $directory = Join-Path $sdkPath $relativeDirectory
    if (!(Test-Path (Join-Path $directory $requiredFile))) { throw "Missing package contents: $directory" }
    $metadata = Join-Path $directory 'package.xml'
    if (Test-Path $metadata) { Write-Output "Already registered: $packagePath"; return }
    $remote = $repository.DocumentElement.ChildNodes | Where-Object { $_.LocalName -eq 'remotePackage' -and $_.GetAttribute('path') -eq $packagePath } | Select-Object -First 1
    if (!$remote) { throw "No official package metadata for $packagePath" }
    $doc = New-Object System.Xml.XmlDocument
    $root = $doc.CreateElement('ns2', 'repository', 'http://schemas.android.com/repository/android/common/02')
    foreach ($attribute in $repository.DocumentElement.Attributes) {
        if ($attribute.Prefix -eq 'xmlns') { $null = $root.SetAttribute($attribute.Name, $attribute.Value) }
    }
    $null = $doc.AppendChild($root)
    foreach ($license in $repository.DocumentElement.ChildNodes | Where-Object LocalName -eq 'license') { $null = $root.AppendChild($doc.ImportNode($license, $true)) }
    $local = $doc.CreateElement('localPackage')
    $local.SetAttribute('path', $packagePath)
    foreach ($child in $remote.ChildNodes) {
        if ($child.LocalName -in @('type-details','revision','display-name','uses-license','dependencies')) { $null = $local.AppendChild($doc.ImportNode($child, $true)) }
    }
    $null = $root.AppendChild($local)
    $doc.Save($metadata)
    Write-Output "Registered: $packagePath"
}

Register-SdkPackage 'cmdline-tools;latest' 'cmdline-tools\latest' 'bin\sdkmanager.bat'
Register-SdkPackage 'platforms;android-37.0' 'platforms\android-37.0' 'android.jar'

if ($ImageDirectory) {
    [xml]$script:repository = Get-Content -Raw (Join-Path $PSScriptRoot 'google-images.xml')
    Register-SdkPackage 'system-images;android-22;google_apis;x86' $ImageDirectory 'system.img'
}
