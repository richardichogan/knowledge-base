# Runs the model-backed outcome suite with the production model settings, read from the
# container app into this process only. Nothing is written to disk except the report.
param(
  [Parameter(Mandatory = $true)][string]$Cases,
  [Parameter(Mandatory = $true)][string]$Report,
  [int]$Streak = 5,
  [int]$MaxCalls = 400,
  [int]$Repairs = 0,
  [string]$Settings = '',
  [switch]$Diagnostics,
  [switch]$Routing
)
az account set --subscription "sub-ibmc-projImagine-sandbox" 2>$null
$app = 'imagine-demo-sandbox-api'; $group = 'rg-imagine-demo-sandbox'
$items = az containerapp show -n $app -g $group --query "properties.template.containers[0].env" -o json 2>$null | ConvertFrom-Json
if (-not $items) { throw "Could not read the model settings from $app. Sign in with az login first." }
$names = @()
foreach ($item in $items) {
  if ($item.name -like 'DECISION1_*' -and -not $Routing) { continue }
  if ($item.name -notmatch '^(AZURE_OPENAI_|ATHENA_CONTEXT_SELECTION$|KNOWLEDGE_ORCHESTRATION$|DECISION1_)') { continue }
  $value = if ($item.secretRef) { az containerapp secret show -n $app -g $group --secret-name $item.secretRef --query value -o tsv 2>$null } else { $item.value }
  if ($value) { Set-Item -Path "Env:$($item.name)" -Value $value; $names += $item.name }
}
Write-Output "Loaded $($names.Count) model settings$(if ($Routing) { ' (with Decision-1.1 routing)' })."
$env:NODE_NO_WARNINGS = '1'
$arguments = @('--import', 'tsx/esm', '.\scripts\athena-outcome-eval.ts', '--live', "--case=$Cases", "--report=$Report",
  "--streak=$Streak", "--max-calls=$MaxCalls", "--repairs=$Repairs")
if ($Settings) { $arguments += "--settings=$Settings" }
if ($Diagnostics) { $arguments += '--diagnostics' }
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  & node @arguments 2>&1 | ForEach-Object { "$_" }
  Write-Output "Exit code: $LASTEXITCODE"
} finally {
  Pop-Location
  foreach ($name in $names) { Remove-Item -Path "Env:$name" -ErrorAction SilentlyContinue }
}
