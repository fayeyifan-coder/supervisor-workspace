$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Only run on an isolated GitHub Windows runner.'}
if((git rev-parse HEAD) -cne 'd2c8ff5ebeb6871467f04ed1b7fd0fdd046c00de'){throw 'Unexpected candidate identity'}
$probe=Join-Path $PSScriptRoot 'native-protection-probe.cjs'
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$os=Get-CimInstance Win32_OperatingSystem
[ordered]@{os=$os.Caption;build=$os.BuildNumber;imageVersion=$env:ImageVersion;node=(node --version);
  compiler=$compiler;compilerSha256=(Get-FileHash -LiteralPath $compiler -Algorithm SHA256).Hash;
  rootAttributes=(Get-Item -LiteralPath $env:TEMP).Attributes.ToString();volume=[IO.Path]::GetPathRoot($env:TEMP)} | ConvertTo-Json -Compress
Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,FileSystem | ConvertTo-Json -Compress

& node scripts/build-recovery.cjs
if($LASTEXITCODE -ne 0){throw 'Native helper compilation failed'}
& node node_modules/typescript/bin/tsc -p tsconfig.main.json
if($LASTEXITCODE -ne 0){throw 'Main process compilation failed'}
& node scripts/copy-export-runtime.cjs
if($LASTEXITCODE -ne 0){throw 'Export runtime preparation failed'}
function ShowHelper {
  [ordered]@{compileExit=0;helperBytes=(Get-Item build/recovery-io.exe).Length;
    helperSha256=(Get-FileHash build/recovery-io.exe -Algorithm SHA256).Hash} | ConvertTo-Json -Compress
}
ShowHelper
& node --require $probe --test --test-name-pattern 'near-capacity committed WAL|native publication verifies four files' test/backup-capacity.test.cjs test/business-export.test.cjs
$focusedExit=$LASTEXITCODE
Write-Output "Targeted exit code $focusedExit"

$env:SW_NATIVE_DIAG_FULL='1'
$env:NODE_OPTIONS='--require "'+$probe+'"'
& npm.cmd test
$fullExit=$LASTEXITCODE
ShowHelper
Write-Output "Full exit code $fullExit"
if($focusedExit -ne 0 -or $fullExit -ne 0){throw 'Native probe observed a test failure'}
