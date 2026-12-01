# Copilot Credit Transparenz

Lokale App (Node ≥ 18, keine Abhängigkeiten), die die **Copilot-Credit-Nutzungsberichte** der
Power-Platform-API ([Tutorial](https://learn.microsoft.com/de-de/power-platform/admin/programmability-tutorial-download-copilot-credit-usage-reports))
abruft und alle Spalten beider Berichte auswertet.

```bash
node server.mjs          # http://127.0.0.1:4173
# ?demo=1 startet direkt mit synthetischen Demo-Daten
```

## Datenquellen (maximal genutzt)

| Bericht | Spalten | Verwendung |
| --- | --- | --- |
| `FeatureDetailsPerResource` (18) | Datum, Plattform, Umgebung (ID/Name/Typ), Ressource (ID/Name/Typ), Produkt, Harness, Szenario, Feature, Kanal, Wissensquellen, Tool, LLM-Modell, Billed, Non-billed | Agents, Features & Modelle, Heatmaps, Treemap, Pivot, Anomalien, Prognose |
| `BillingDetailsPerEnvironment` (11) | Datum, Tenant, Umgebung, Entitlement, Billing-Policy, zugeteilte Pack-Credits, Pack verbraucht, Pay-as-you-go | Umgebungen & Abrechnung, Kosten, Auslastung, Abgleich beider Berichte |

## Eingänge
1. **Live**: „Daten laden“ → Berichte abrufen. Der Server nutzt `az account get-access-token` (delegiert, wie in der Doku;
   Service-Principals werden von der API nicht unterstützt), sendet Submit → pollt per `Retry-After` → lädt die Datei und
   speichert sie unter `data/`. Rolle: Global-, Power-Platform- oder Dynamics-365-Admin. Vorher:
   `az login --tenant <ID> --allow-no-subscriptions`.
2. **Dateien**: CSV, JSON oder `.gz` (Drag & Drop). Berichtstyp wird automatisch erkannt.
3. **Historie**: Tageszeilen werden je Datum zusammengeführt (spätere Abrufe überschreiben Korrekturen). „Historie vom
   Server laden“ baut aus allen Dateien in `data/` einen Verlauf über das 30-Tage-Fenster der API hinaus auf.
   Im Browser wird zusätzlich in IndexedDB gespeichert.

## Auswertungen
Übersicht (KPIs, Tagesverlauf, Top-Agents, Agent×Tag-Heatmap, Treemap), Agent-Detail-Drawer, Feature×Modell/Kanal-Matrizen,
Modell-Kosten und Token-Äquivalent, Kapazität vs. Pay-as-you-go, Anomalie-Erkennung (robuster z-Wert, Trendbruch, neue
Verbraucher), automatische Erkenntnisse, Monatsprognose mit Wochentagsmuster und Budget-Abgleich, Pivot (16 Dimensionen) und
Rohdaten mit CSV-Export.

## Annahmen / Grenzen
- Preise (0,01 $/Credit Pay-as-you-go, 0,008 $/Credit Pack) sind Listenpreise → unter „Einstellungen“ anpassen.
- „Zugeteilt“ = größte `AllocatedCapacityPackCredits` je Entitlement; Auslastung bezieht sich auf den letzten Monat im Bericht.
- Die API ist in Public Preview; die beiden Berichte gleichen sich laut Microsoft nicht zwingend aus.
- Server bindet nur an 127.0.0.1 und akzeptiert nur lokale Origins.
