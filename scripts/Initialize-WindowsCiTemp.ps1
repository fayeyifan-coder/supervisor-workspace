$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or
    $env:GITHUB_RUN_ID -cnotmatch '\A[0-9]+\z' -or $env:GITHUB_RUN_ATTEMPT -cnotmatch '\A[0-9]+\z') {
    throw 'A hosted Windows CI run identity is required.'
}
$drive = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
if ($drive.DriveType -ne 3 -or $drive.FileSystem -cne 'NTFS') {
    throw 'Native Windows validation requires a fixed local NTFS C: volume.'
}
$base = 'C:\sw-ci-native'
$target = Join-Path $base "$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT"
foreach ($directory in $base, $target) {
    if (!(Test-Path -LiteralPath $directory)) {
        New-Item -Path $directory -ItemType Directory | Out-Null
    }
    $item = Get-Item -LiteralPath $directory
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The CI temporary directory must be a real directory.'
    }
}
Write-Host 'Native Windows validation uses the fixed NTFS C: volume.'
$target
