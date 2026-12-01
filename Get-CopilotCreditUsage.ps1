#requires -Version 7.0
<#
.SYNOPSIS
  Lädt die Copilot-Credit-Nutzungsberichte (Power Platform API, Public Preview) herunter und speichert sie
  im Format, das die App (server.mjs / Datei-Import) direkt versteht.

.DESCRIPTION
  Ablauf wie in der Microsoft-Doku: Senden (202) -> per Retry-After abfragen -> Datei herunterladen.
  Authentifizierung: delegiertes Benutzertoken über die Azure CLI (Rolle: Globaler Administrator,
  Power-Platform-Administrator oder Dynamics-365-Administrator). Service Principals werden von der API nicht unterstützt.
  Das Skript enthält keine Mandanten-, Konto- oder Zugangsdaten; Tenant-ID wird als Parameter übergeben.

.PARAMETER TenantId
  Verzeichnis-(Mandanten-)ID. Optional: ohne Angabe wird der Standardmandant der aktuellen az-Anmeldung verwendet.
.PARAMETER Report
  FeatureDetailsPerResource, BillingDetailsPerEnvironment oder All (Standard).
.PARAMETER Granularity
  Daily (Standard) oder Summary.
.PARAMETER StartDate / EndDate
  Inklusive UTC-Daten (yyyy-MM-dd). Standard: die letzten 30 vollständigen UTC-Tage (Lookback-Grenze der API).
.PARAMETER OutputDirectory
  Zielordner, Standard ./data (wird von der App als Historie gelesen).
.PARAMETER ResumeOperationUrl
  Unveränderte Operation-URL (Location-Header) einer bereits übermittelten Anfrage fortsetzen, ohne neue Übermittlung.
  Nur mit einem einzelnen -Report verwendbar.
.PARAMETER TimeoutMinutes
  Maximale Wartezeit je Bericht (Standard 120).

.EXAMPLE
  az login --tenant <Verzeichnis-ID> --allow-no-subscriptions
  ./Get-CopilotCreditUsage.ps1 -TenantId <Verzeichnis-ID>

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
if ($ResumeOperationUrl -and $reports.Count -ne 1) { throw '-ResumeOperationUrl erfordert genau einen -Report.' }
if ($ResumeOperationUrl -and -not [Uri]::IsWellFormedUriString($ResumeOperationUrl, [UriKind]::Absolute)) { throw '-ResumeOperationUrl muss die unveränderte absolute Operation-URL sein.' }
if ($EndDate -lt $StartDate) { throw 'EndDate liegt vor StartDate.' }

function Get-AccessToken {
    $azArgs = @('account', 'get-access-token', '--resource', 'https://api.powerplatform.com', '--query', 'accessToken', '-o', 'tsv')
    if ($TenantId) { $azArgs += @('--tenant', $TenantId) }
    $t = & az @azArgs
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($t)) {
        throw "Kein Token erhalten. Bitte 'az login --tenant <Verzeichnis-ID> --allow-no-subscriptions' ausführen."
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
        throw "$Context lieferte keinen gültigen Retry-After-Header ('$v'). Nicht in enger Schleife abfragen."
    }
    return $n
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$token = Get-AccessToken
$saved = @()

foreach ($name in $reports) {
    Write-Host "`n=== $name ($Granularity, $StartDate .. $EndDate) ===" -ForegroundColor Cyan
    $headers = @{ Authorization = "Bearer $token" }

    # 1. Senden (oder vorhandene Operation fortsetzen)
    if ($ResumeOperationUrl) {
        $operationUrl = $ResumeOperationUrl; $wait = 0
        Write-Host 'Setze vorhandene Operation fort.'
    }
    else {
        $body = @{ startDate = $StartDate; endDate = $EndDate; granularity = $Granularity; format = 'json' } | ConvertTo-Json
        $submit = Invoke-WebRequest -Method Post -Uri "$apiBase/${name}?api-version=$apiVersion" -Headers $headers `
            -ContentType 'application/json' -Body $body -SkipHttpErrorCheck
        if ([int]$submit.StatusCode -eq 429) {
            throw "Dienstschutz (HTTP 429). Mindestens $(Get-Header $submit 'Retry-After') Sekunden warten, dann erneut ausführen."
        }
        if ([int]$submit.StatusCode -ne 202) { throw "Übermittlung fehlgeschlagen: HTTP $([int]$submit.StatusCode) $($submit.Content)" }
        $operationUrl = Get-Header $submit 'Location'
        if (-not $operationUrl) { throw 'Antwort enthielt keinen Location-Header.' }
        $wait = Get-RetryAfter $submit 'Übermittlung'
        Write-Host "Angenommen. Operation-URL (zum Fortsetzen aufbewahren): $operationUrl"
    }

    # 2. Abfragen bis Succeeded/Failed
    $deadline = [DateTime]::UtcNow.AddMinutes($TimeoutMinutes)
    do {
        if ([DateTime]::UtcNow -gt $deadline) { throw "Zeitüberschreitung. Mit -ResumeOperationUrl '$operationUrl' fortsetzen." }
        if ($wait -gt 0) { Write-Host "Warte $wait s ..."; Start-Sleep -Seconds $wait }
        $poll = Invoke-WebRequest -Method Get -Uri $operationUrl -Headers $headers -SkipHttpErrorCheck
        if ([int]$poll.StatusCode -eq 401) {
            $token = Get-AccessToken; $headers = @{ Authorization = "Bearer $token" }
            $poll = Invoke-WebRequest -Method Get -Uri $operationUrl -Headers $headers -SkipHttpErrorCheck
        }
        if ([int]$poll.StatusCode -ne 200) { throw "Statusabfrage: HTTP $([int]$poll.StatusCode)" }
        $op = $poll.Content | ConvertFrom-Json -AsHashtable
        Write-Host "$(Get-Date -Format T)  Status = $($op.status)"
        if ($op.status -eq 'Running') { $wait = Get-RetryAfter $poll 'Laufende Operation' }
    } while ($op.status -eq 'Running')

    if ($op.status -eq 'Failed') { throw "Berichtserzeugung fehlgeschlagen: $($op.error)" }
    if ($op.status -ne 'Succeeded' -or [string]::IsNullOrWhiteSpace([string]$op.fileName)) { throw "Unerwarteter Status '$($op.status)' oder fehlender Dateiname." }

    # 3. Herunterladen (Location unverändert verwenden; PowerShell 7 entpackt gzip automatisch)
    $downloadUrl = Get-Header $poll 'Location'
    if (-not $downloadUrl) { throw 'Succeeded ohne Download-Location.' }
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
    Write-Host "Gespeichert: $file ($count Zeilen)" -ForegroundColor Green
    $saved += $file

    # Kurze Zusammenfassung
    if ($count -gt 0 -and $name -eq 'FeatureDetailsPerResource') {
        $rows | Group-Object { $_.ResourceName ?? $_.ResourceID } | ForEach-Object {
            [pscustomobject]@{ Agent = $_.Name; Credits = [math]::Round(($_.Group | ForEach-Object { [double]$_.BilledCredits + [double]$_.NonBilledCredits } | Measure-Object -Sum).Sum, 1) }
        } | Sort-Object Credits -Descending | Select-Object -First 10 | Format-Table -AutoSize
    }
    $ResumeOperationUrl = $null
}

Write-Host "`nFertig. Dateien in der App über „Daten laden“ -> Dateien importieren bzw. „Historie vom Server laden“ öffnen." -ForegroundColor Cyan
