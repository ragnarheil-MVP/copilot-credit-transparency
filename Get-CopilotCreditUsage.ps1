#requires -Version 7.0
<#
.SYNOPSIS
  Downloads the Copilot Credit usage reports (Power Platform API, public preview) and saves them
  in the format the app (server.mjs / file import) understands directly.

.DESCRIPTION
  Flow as in the Microsoft docs: submit (202) -> poll using Retry-After -> download the file.
  Authentication: delegated user token via the Azure CLI (role: Global Administrator,
  Power Platform Administrator or Dynamics 365 Administrator). Service principals are not supported by the API.
  The script contains no tenant, account or credential data; the tenant ID is passed as a parameter.

.PARAMETER TenantId
  Directory (tenant) ID. Optional: if omitted, the default tenant of the current az sign-in is used.
.PARAMETER Report
  FeatureDetailsPerResource, BillingDetailsPerEnvironment or All (default).
.PARAMETER Granularity
  Daily (default) or Summary.
.PARAMETER StartDate / EndDate
  Inclusive UTC dates (yyyy-MM-dd). Default: the last 30 complete UTC days (the API lookback limit).
.PARAMETER OutputDirectory
  Target folder, default ./data (read by the app as history).
.PARAMETER ResumeOperationUrl
  Resume an already submitted request using the unchanged operation URL (Location header) without submitting again.
  Only usable with a single -Report.
.PARAMETER TimeoutMinutes
  Maximum wait time per report (default 120).

.EXAMPLE
  az login --tenant <directory-id> --allow-no-subscriptions
  ./Get-CopilotCreditUsage.ps1 -TenantId <directory-id>

.EXAMPLE
  ./Get-CopilotCreditUsage.ps1 -Report FeatureDetailsPerResource -StartDate 2026-11-01 -EndDate 2026-11-15
#>
[CmdletBinding()]
param(
    [string] $TenantId,
    [ValidateSet('All', 'FeatureDetailsPerResource', 'BillingDetailsPerEnvironment')]
    [string] $Report = 'All',
    [ValidateSet('Daily', 'Summary')]
    [string] $Granularity = 'Daily',
    [ValidatePattern('^\d{4}-\d{2}-\d{2}$')] [string] $StartDate = ([DateTime]::UtcNow.Date.AddDays(-30).ToString('yyyy-MM-dd')),
    [ValidatePattern('^\d{4}-\d{2}-\d{2}$')] [string] $EndDate = ([DateTime]::UtcNow.Date.AddDays(-1).ToString('yyyy-MM-dd')),
    [string] $OutputDirectory = (Join-Path $PSScriptRoot 'data'),
    [string] $ResumeOperationUrl,
    [int] $TimeoutMinutes = 120
)

$ErrorActionPreference = 'Stop'
$apiBase = 'https://api.powerplatform.com/copilotstudio/licensing/reports'
$apiVersion = '2024-10-01'
$reports = if ($Report -eq 'All') { @('FeatureDetailsPerResource', 'BillingDetailsPerEnvironment') } else { @($Report) }
if ($ResumeOperationUrl -and $reports.Count -ne 1) { throw '-ResumeOperationUrl requires exactly one -Report.' }
if ($ResumeOperationUrl -and -not [Uri]::IsWellFormedUriString($ResumeOperationUrl, [UriKind]::Absolute)) { throw '-ResumeOperationUrl must be the unchanged absolute operation URL.' }
if ($EndDate -lt $StartDate) { throw 'EndDate is before StartDate.' }

function Get-AccessToken {
    $azArgs = @('account', 'get-access-token', '--resource', 'https://api.powerplatform.com', '--query', 'accessToken', '-o', 'tsv')
    if ($TenantId) { $azArgs += @('--tenant', $TenantId) }
    $t = & az @azArgs
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($t)) {
        throw "No token received. Please run 'az login --tenant <directory-id> --allow-no-subscriptions'."
    }
    return $t.Trim()
}

function Get-Header($Response, [string] $Name) {
    $v = $Response.Headers[$Name]
    if ($v -is [array]) { $v = $v[0] }
    return $v
}

function Get-RetryAfter($Response, [string] $Context) {
    $v = Get-Header $Response 'Retry-After'
    $n = 0
    if (-not [int]::TryParse([string]$v, [ref]$n) -or $n -le 0) {
        throw "$Context returned no valid Retry-After header ('$v'). Do not poll in a tight loop."
    }
    return $n
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$token = Get-AccessToken
$saved = @()

foreach ($name in $reports) {
    Write-Host "`n=== $name ($Granularity, $StartDate .. $EndDate) ===" -ForegroundColor Cyan
    $headers = @{ Authorization = "Bearer $token" }

    # 1. Submit (or resume an existing operation)
    if ($ResumeOperationUrl) {
        $operationUrl = $ResumeOperationUrl; $wait = 0
        Write-Host 'Resuming existing operation.'
    }
    else {
        $body = @{ startDate = $StartDate; endDate = $EndDate; granularity = $Granularity; format = 'json' } | ConvertTo-Json
        $submit = Invoke-WebRequest -Method Post -Uri "$apiBase/${name}?api-version=$apiVersion" -Headers $headers `
            -ContentType 'application/json' -Body $body -SkipHttpErrorCheck
        if ([int]$submit.StatusCode -eq 429) {
            throw "Service protection (HTTP 429). Wait at least $(Get-Header $submit 'Retry-After') seconds, then run again."
        }
        if ([int]$submit.StatusCode -ne 202) { throw "Submission failed: HTTP $([int]$submit.StatusCode) $($submit.Content)" }
        $operationUrl = Get-Header $submit 'Location'
        if (-not $operationUrl) { throw 'Response contained no Location header.' }
        $wait = Get-RetryAfter $submit 'Submission'
        Write-Host "Accepted. Operation URL (keep it to resume): $operationUrl"
    }

    # 2. Poll until Succeeded/Failed
    $deadline = [DateTime]::UtcNow.AddMinutes($TimeoutMinutes)
    do {
        if ([DateTime]::UtcNow -gt $deadline) { throw "Timed out. Resume with -ResumeOperationUrl '$operationUrl'." }
        if ($wait -gt 0) { Write-Host "Waiting $wait s ..."; Start-Sleep -Seconds $wait }
        $poll = Invoke-WebRequest -Method Get -Uri $operationUrl -Headers $headers -SkipHttpErrorCheck
        if ([int]$poll.StatusCode -eq 401) {
            $token = Get-AccessToken; $headers = @{ Authorization = "Bearer $token" }
            $poll = Invoke-WebRequest -Method Get -Uri $operationUrl -Headers $headers -SkipHttpErrorCheck
        }
        if ([int]$poll.StatusCode -ne 200) { throw "Status poll: HTTP $([int]$poll.StatusCode)" }
        $op = $poll.Content | ConvertFrom-Json -AsHashtable
        Write-Host "$(Get-Date -Format T)  Status = $($op.status)"
        if ($op.status -eq 'Running') { $wait = Get-RetryAfter $poll 'Running operation' }
    } while ($op.status -eq 'Running')

    if ($op.status -eq 'Failed') { throw "Report generation failed: $($op.error)" }
    if ($op.status -ne 'Succeeded' -or [string]::IsNullOrWhiteSpace([string]$op.fileName)) { throw "Unexpected status '$($op.status)' or missing file name." }

    # 3. Download (use the Location unchanged; PowerShell 7 decompresses gzip automatically)
    $downloadUrl = Get-Header $poll 'Location'
    if (-not $downloadUrl) { throw 'Succeeded without a download Location.' }
    $download = Invoke-WebRequest -Method Get -Uri $downloadUrl -Headers $headers -SkipHttpErrorCheck
    if ([int]$download.StatusCode -ne 200) { throw "Download: HTTP $([int]$download.StatusCode)" }
    $text = if ($download.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($download.Content) } else { [string]$download.Content }
    $text = $text.TrimStart([char]0xFEFF)
    $rows = if ($text.TrimStart().StartsWith('[')) { $text | ConvertFrom-Json -AsHashtable } else { @($text | ConvertFrom-Csv) }
    $count = @($rows).Count

    $stamp = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH-mm-ss-fffZ')
    $file = Join-Path $OutputDirectory "${name}_${Granularity}_${StartDate}_${EndDate}_${stamp}.json"
    @{ report = $name; granularity = $Granularity; startDate = $StartDate; endDate = $EndDate; fetchedAt = [DateTime]::UtcNow.ToString('o'); rows = @($rows) } |
        ConvertTo-Json -Depth 8 -Compress | Set-Content -LiteralPath $file -Encoding utf8NoBOM
    Write-Host "Saved: $file ($count rows)" -ForegroundColor Green
    $saved += $file

    # Short summary
    if ($count -gt 0 -and $name -eq 'FeatureDetailsPerResource') {
        $rows | Group-Object { $_.ResourceName ?? $_.ResourceID } | ForEach-Object {
            [pscustomobject]@{ Agent = $_.Name; Credits = [math]::Round(($_.Group | ForEach-Object { [double]$_.BilledCredits + [double]$_.NonBilledCredits } | Measure-Object -Sum).Sum, 1) }
        } | Sort-Object Credits -Descending | Select-Object -First 10 | Format-Table -AutoSize
    }
    $ResumeOperationUrl = $null
}

Write-Host "`nDone. Open the files in the app via 'Load data' -> import files, or 'Load history from server'." -ForegroundColor Cyan
