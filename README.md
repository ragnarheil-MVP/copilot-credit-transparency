# Copilot Credit Transparency

A local app (Node ≥ 18, no dependencies) that retrieves the **Copilot Credit usage reports** from the
Power Platform API ([tutorial](https://learn.microsoft.com/en-us/power-platform/admin/programmability-tutorial-download-copilot-credit-usage-reports))
and analyzes every column of both reports.

## Quick start

1. Install Node.js 18 or later and Git. If you already have the project files, open a terminal in the project folder and skip to step 3.
2. Clone the repository and enter the project folder.

   ```bash
   git clone https://github.com/ragnarheil-MVP/copilot-credit-transparency.git
   cd copilot-credit-transparency
   ```

3. Start the server. There are no npm dependencies to install.

   ```bash
   node server.mjs
   ```

4. Open [the dashboard](http://127.0.0.1:4173/) in your browser. Keep the terminal running while you use the app. Press Ctrl+C in that terminal to stop the server.

To try the dashboard without signing in to Azure, open [demo mode](http://127.0.0.1:4173/?demo=1). It loads synthetic data.

## Data sources (fully used)

| Report | Columns | Used for |
| --- | --- | --- |
| `FeatureDetailsPerResource` (18) | date, platform, environment (ID/name/type), resource (ID/name/type), product, harness, scenario, feature, channel, knowledge sources, tool, LLM model, billed, non-billed | Agents, features & models, heatmaps, treemap, pivot, anomalies, forecast |
| `BillingDetailsPerEnvironment` (11) | date, tenant, environment, entitlement, billing policy, allocated pack credits, pack consumed, pay-as-you-go | Environments & billing, costs, utilization, reconciliation of both reports |

## Load reports from your tenant

1. Install the Azure CLI. Sign in with an account that has the Global Administrator, Power Platform Administrator, or Dynamics 365 Administrator role in the tenant.
2. In a separate terminal, replace `YOUR_TENANT_ID` with your directory (tenant) ID, run the command, and complete sign-in in your browser.

   ```bash
   az login --tenant YOUR_TENANT_ID --allow-no-subscriptions
   ```

3. In the dashboard, select **Load data**. Check the tenant and date range, leave both reports selected for the full dashboard, and click **Fetch reports**. Report generation can take several minutes. Downloaded reports are saved in `data/`.

If you already have a CSV, JSON, or gzip-compressed report, use **Load data → Import files** and drop it in or select **choose files**. The app detects the report type automatically.

To open previously downloaded reports, select **Load data → Load history from server**. The app merges daily rows by date and uses newer downloads when dates overlap. This lets you keep history beyond the API's 30-day window. The browser also stores data in IndexedDB.

## Download reports with PowerShell (optional)

Use PowerShell 7 to download reports from a terminal or a scheduled task. Sign in with Azure CLI as described above, then run this command from the project folder, replacing `YOUR_TENANT_ID` with your directory ID.

```bash
pwsh -File "./Get-CopilotCreditUsage.ps1" -TenantId YOUR_TENANT_ID
```

By default, the script downloads both daily reports for the last 30 complete UTC days. You can run it with the server stopped. When you open the dashboard again, select **Load data → Load history from server** to view the downloads.

| Parameter | Meaning |
| --- | --- |
| `-TenantId` | Directory ID (optional; otherwise the default tenant of the `az` sign-in) |
| `-Report` | `All` (default), `FeatureDetailsPerResource`, `BillingDetailsPerEnvironment` |
| `-Granularity` | `Daily` (default) or `Summary` |
| `-StartDate` / `-EndDate` | inclusive UTC days; default: the last 30 complete days |
| `-OutputDirectory` | target folder, default `./data` |
| `-ResumeOperationUrl` | resume an already submitted operation without a new request (protects the service limit) |
| `-TimeoutMinutes` | maximum wait per report, default 120 minutes |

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
