$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Only run on an isolated GitHub Windows runner.'}
$sources=[ordered]@{previous='6c1193eb7e619ebd4fcac34cb9dd0ec87e581f0d';candidate='d2c8ff5ebeb6871467f04ed1b7fd0fdd046c00de'}
$diag=Join-Path $env:GITHUB_WORKSPACE 'scripts\native-protection-probe.cjs'
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$stage=Join-Path $env:RUNNER_TEMP 'sw-native-ci-checkouts'
$systemTemp=Join-Path $env:LOCALAPPDATA 'sw-native-ci-isolated'
$runnerIdentity=[Security.Principal.WindowsIdentity]::GetCurrent()
$runnerHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($runnerIdentity.User.Value)))
$windowsVolume=Get-CimInstance Win32_OperatingSystem
[ordered]@{os=$windowsVolume.Caption;build=$windowsVolume.BuildNumber;osVersion=$windowsVolume.Version;architecture=$windowsVolume.OSArchitecture;
  runnerOS=$env:RUNNER_OS;runnerArch=$env:RUNNER_ARCH;imageOS=$env:ImageOS;imageVersion=$env:ImageVersion;principalHash=$runnerHash.Substring(0,12);
  node=(node --version);npm=(npm.cmd --version);powershell=$PSVersionTable.PSVersion.ToString();compiler=$compiler;
  compilerVersion=(Get-Item -LiteralPath $compiler).VersionInfo.FileVersion;
  compilerSha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $compiler).Hash} | ConvertTo-Json -Compress
Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, DriveType, FileSystem | ConvertTo-Json -Compress
New-Item -Path $stage,$systemTemp -ItemType Directory | Out-Null
$results=@()
foreach($source in $sources.GetEnumerator()){
  $checkout=Join-Path $stage $source.Key
  & git worktree add --detach $checkout $source.Value
  if($LASTEXITCODE -ne 0){throw 'Independent checkout failed'}
  Push-Location -LiteralPath $checkout
  try{
    & npm.cmd ci
    if($LASTEXITCODE -ne 0){throw 'Locked dependency installation failed'}
    & node scripts/build-recovery.cjs
    if($LASTEXITCODE -ne 0){throw 'Native helper compilation failed'}
    & node node_modules/typescript/bin/tsc -p tsconfig.main.json
    if($LASTEXITCODE -ne 0){throw 'Main process compilation failed'}
    & node scripts/copy-export-runtime.cjs
    if($LASTEXITCODE -ne 0){throw 'Export runtime preparation failed'}
    [ordered]@{commit=$source.Value;compileExit=0;helperBytes=(Get-Item build/recovery-io.exe).Length;
      helperSha256=(Get-FileHash build/recovery-io.exe -Algorithm SHA256).Hash} | ConvertTo-Json -Compress
    $roots=[ordered]@{runner=Join-Path $env:RUNNER_TEMP ('sw-native-ci-'+$source.Key);system=Join-Path $systemTemp $source.Key}
    foreach($root in $roots.GetEnumerator()){
      New-Item -Path $root.Value -ItemType Directory | Out-Null
      $env:TEMP=$root.Value
      $env:TMP=$root.Value
      $env:TMPDIR=$root.Value
      $env:SW_NATIVE_DIAG_ROOT=$root.Value
      $permissionTest=Join-Path $root.Value 'access-probe.txt'
      $rw=$false
      try{
        [IO.File]::WriteAllText($permissionTest,'synthetic')
        $rw=[IO.File]::ReadAllText($permissionTest) -ceq 'synthetic'
      }catch{}
      [ordered]@{commit=$source.Value;tempKind=$root.Key;volume=[IO.Path]::GetPathRoot($root.Value);
        rootAttributes=(Get-Item -LiteralPath $root.Value).Attributes.ToString();ordinaryCreateWriteRead=$rw} | ConvertTo-Json -Compress
      & node --require $diag --test --test-name-pattern 'near-capacity committed WAL|native publication verifies four files' test/backup-capacity.test.cjs test/business-export.test.cjs
      $exitCode=$LASTEXITCODE
      $results+=([pscustomobject]@{commit=$source.Value;tempKind=$root.Key;exitCode=$exitCode})
    }
  }finally{
    Pop-Location
    $env:TEMP=$env:RUNNER_TEMP
    $env:TMP=$env:RUNNER_TEMP
    $env:TMPDIR=$env:RUNNER_TEMP
    Remove-Item Env:SW_NATIVE_DIAG_ROOT -ErrorAction SilentlyContinue
  }
}
$results | ConvertTo-Json -Compress
if($results.exitCode -contains 1){throw 'Diagnostic target reproduced a failure; see NATIVE_PROBE entries.'}
