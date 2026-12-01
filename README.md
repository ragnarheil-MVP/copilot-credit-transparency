# Copilot Credit Transparency

A local app (Node ≥ 18, no dependencies) that retrieves the **Copilot Credit usage reports** from the
Power Platform API ([tutorial](https://learn.microsoft.com/en-us/power-platform/admin/programmability-tutorial-download-copilot-credit-usage-reports))
and analyzes every column of both reports.

```bash
node server.mjs          # http://127.0.0.1:4173
# append ?demo=1 to start directly with synthetic demo data
```

## Data sources (fully used)

| Report | Columns | Used for |
| --- | --- | --- |
| `FeatureDetailsPerResource` (18) | date, platform, environment (ID/name/type), resource (ID/name/type), product, harness, scenario, feature, channel, knowledge sources, tool, LLM model, billed, non-billed | Agents, features & models, heatmaps, treemap, pivot, anomalies, forecast |
| `BillingDetailsPerEnvironment` (11) | date, tenant, environment, entitlement, billing policy, allocated pack credits, pack consumed, pay-as-you-go | Environments & billing, costs, utilization, reconciliation of both reports |

## Inputs
1. **Live**: “Load data” → fetch reports. The server uses `az account get-access-token` (delegated, as in the docs;
   service principals are not supported by the API), submits the request, polls using `Retry-After`, downloads the file and
   stores it under `data/`. Role: Global, Power Platform or Dynamics 365 administrator. Beforehand:
   `az login --tenant <ID> --allow-no-subscriptions`.
2. **Files**: CSV, JSON or `.gz` (drag & drop). The report type is detected automatically.
3. **History**: daily rows are merged per date (later fetches overwrite late corrections). “Load history from server”
   builds a history beyond the API's 30-day window from all files in `data/`.
   Data is additionally stored in IndexedDB in the browser.

## Get-CopilotCreditUsage.ps1 (no server needed)

A PowerShell 7 script that downloads the reports independently of the app (e.g. scheduled via Task Scheduler/cron) and writes
them to `./data` in the app's format. It contains no tenant, account or credential data – the tenant ID is a parameter and
sign-in is delegated through the Azure CLI.

```powershell
az login --tenant <directory-id> --allow-no-subscriptions
./Get-CopilotCreditUsage.ps1 -TenantId <directory-id>                          # both reports, Daily, last 30 days
./Get-CopilotCreditUsage.ps1 -Report BillingDetailsPerEnvironment -Granularity Summary
./Get-CopilotCreditUsage.ps1 -StartDate 2026-11-01 -EndDate 2026-11-15
./Get-CopilotCreditUsage.ps1 -Report FeatureDetailsPerResource -ResumeOperationUrl '<Location-URL>'   # resume an operation
```

| Parameter | Meaning |
| --- | --- |
| `-TenantId` | Directory ID (optional; otherwise the default tenant of the `az` sign-in) |
| `-Report` | `All` (default), `FeatureDetailsPerResource`, `BillingDetailsPerEnvironment` |
| `-Granularity` | `Daily` (default) or `Summary` |
| `-StartDate` / `-EndDate` | inclusive UTC days; default: the last 30 complete days |
| `-OutputDirectory` | target folder, default `./data` |
| `-ResumeOperationUrl` | resume an already submitted operation without a new request (protects the service limit) |

The script honors `Retry-After`, aborts on `429` instead of retrying, and refreshes the token on `401`.
The generated files can be read by the app via import or “Load history from server”. `data/` is excluded from Git
via `.gitignore`.

## Analyses
Overview (KPIs, daily trend, top agents, agent × day heatmap, treemap), agent detail drawer, feature × model/channel matrices,
model costs and token equivalent, capacity vs. pay-as-you-go, anomaly detection (robust z-score, trend break, new
consumers), automatic insights, monthly forecast with weekday pattern and budget comparison, pivot (16 dimensions) and
raw data with CSV export.

## Assumptions / limits
- Prices (0.01 $/credit pay-as-you-go, 0.008 $/credit pack) are list prices → adjust them under “Settings”.
- “Allocated” = largest `AllocatedCapacityPackCredits` per entitlement; utilization refers to the last month in the report.
- The API is in public preview; according to Microsoft the two reports don't necessarily reconcile.
- The server binds to 127.0.0.1 only and accepts local origins only.
