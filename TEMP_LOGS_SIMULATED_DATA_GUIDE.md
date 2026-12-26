# Temperature Logging — `TEST / SIMULATED` Data Guide

This document explains how the **TEST / SIMULATED** baseline log utility works in the Temperature Logging module, how simulated records differ from real staff manual logs and Jaalee IoT sensor readings, where they are stored, every place the `TEST / SIMULATED` labels appear, and all source files and line references involved.

---

## 1. How the `TEST / SIMULATED` System Works

### Double Master Admin PIN Gate
In **Temperature Logging → Module Settings & IoT**, the **Baseline Log Utility** card is only rendered when the signed-in user is an active Store Admin (`currentUser.active && currentUser.permissions.adminSettings`).

It asks for a valid **4-digit Master Admin PIN** twice:
1. **First PIN prompt (`expand`)** — required to expand/unlock the **Baseline Log Utility** accordion (`SettingsTab.tsx`, lines 639–646). Collapsing the card does not require a PIN.
2. **Second PIN prompt (`seed` or `clear`)** — required before executing **Sync Baseline Logs** or **Clear Baseline Logs** (`SettingsTab.tsx`, lines 726–748, 1140–1215).

PIN validation checks `staffProfiles` for an active profile with `permissions.adminSettings === true` and a matching 4-digit `pin` (`AdminPinModal.tsx`, lines 48–50).

### Seed Window Modes
`generateSimulatedTestRecords()` supports six modes (`src/modules/temp-logs/utils/compliance.ts`, line 384):

| Mode Key | Dropdown Label | Behavior |
|---|---|---|
| `1d` | Today Only | Seeds missing slots for today (AEST). |
| `3d` | 3-Day Window (Today + Last 2 Days) | Today + previous 2 AEST days. |
| `7d` | 7-Day Window (Today + Last 6 Days) | Today + previous 6 AEST days (default selection). |
| `14d` | 14-Day Window (Covers Full Last Week) | Today + previous 13 AEST days. |
| `8m` | 8 Months (Initial Backfill) | Full 8-month historical backfill up to today (AEST). |
| `catchup` | Since Last Reading (Catch-up) | Checks each manual unit individually: fills from the day after that unit's latest reading up to today (AEST). If a unit has zero readings, it starts 8 months ago. |

### Generation Rules
- Only runs on **manual** equipment units (`!equip.isJaalee`). Jaalee IoT sensors are skipped.
- Generates **up to 4 entries per unit per day**, respecting existing readings so it never overwrites or duplicates dates/slots.
- Timestamps are non-overlapping (minimum spacing within the day) inside trading hours in **AEST (`Australia/Brisbane`)**:
  - **Weekdays:** 6:00 AM – 8:00 PM AEST
  - **Weekends:** 8:00 AM – 7:00 PM AEST
- Temperatures are chosen strictly inside each unit's configured safe range (`tempMinThreshold` to `tempMaxThreshold`).
- Uses compact IDs so large 8-month backfills stay small:
  `sim-${shortEquipId}-${dateIso}-${slotIdx}-${randTag}` (`compliance.ts`, line 669).
- Runs unit-by-unit with event-loop yields (`window.setTimeout(resolve, 0)`) during `8m` / `catchup` runs so the browser remains responsive (`TempLogModule.tsx`, lines 594–619).

### Overdue Checkpoint Isolation
`getOverdueCheckpoints()` explicitly ignores simulated entries (`compliance.ts`, line 144):
```ts
if (!r.timestamp || !r.isManual || isSimulatedRecord(r)) return false;
```
This ensures seeded `TEST / SIMULATED` entries **never** clear real overdue manual-check reminders for staff.

### Clearing Only Simulated Entries
Clicking **Clear Baseline Logs** calls `handleClearSimulatedLogs()` (`TempLogModule.tsx`, lines 674–704):
```ts
const nextRecords = records.filter((r) => !isSimulatedRecord(r));
```
It removes **only** entries where `rec.source === 'SIMULATED'` from the single combined `records` array, then writes the updated list to `localStorage` and Supabase. Real staff manual logs and Jaalee IoT readings are untouched.

---

## 2. How `TEST / SIMULATED` Differs from Real Staff & IoT Data

All three entry types share the same TypeScript interface (`TempRecord`) and live in the same combined array/table, distinguished by their fields:

| Field / Behavior | Real Staff Manual Log | Jaalee IoT Reading | `TEST / SIMULATED` Entry |
|---|---|---|---|
| `source` | `'MANUAL'` (or omitted on older legacy records) | `'IOT'` (or omitted on older legacy records) | `'SIMULATED'` |
| `isManual` | `true` | `false` | `true` |
| `enteredBy` | Signed-in staff member's name (e.g. `Sarah Jenkins`) | Sensor / Jaalee label | `'TEST / SIMULATED'` |
| `id` prefix | `rec-${timestamp}-${rand}` | Jaalee-generated ID | `sim-${shortEquipId}-${dateIso}-${slotIdx}-${randTag}` |
| Detected by `isSimulatedRecord()` | `false` | `false` | `true` (`rec.source === 'SIMULATED'`) |
| Satisfies overdue shift reminders | Yes | No (`isManual: false`) | **No** (explicitly excluded) |
| Removed by **Clear Baseline Logs** | **Never** | **Never** | **Yes** |
| Backward compatible with old records | Yes (`source` is optional) | Yes (`source` is optional) | Yes |

> **Note:** Older records saved before `source` was introduced do not have a `source` property. Because `isSimulatedRecord(rec)` checks strictly `rec.source === 'SIMULATED'`, legacy real records are always treated as real data and never accidentally cleared.

---

## 3. Where Everything Is Stored

There are **NOT two separate tables**. Real staff manual logs, Jaalee IoT readings, and `TEST / SIMULATED` entries are all stored together inside **one single combined `records` array**:

1. **In-Memory App State**
   - `records: TempRecord[]` in `src/modules/temp-logs/TempLogModule.tsx` (line 102).
   - Both `logTempReading()` (real logs, lines 428–468) and `handleSeedSimulatedLogs()` (simulated logs, lines 554–672) append into this same array.
2. **Browser `localStorage`**
   - Key name: `food_temp_records` (defined as `STORAGE_KEYS.RECORDS` in `src/modules/temp-logs/constants.ts`, line 6).
   - Written on state changes (`TempLogModule.tsx`, line 197) and directly inside `handleSeedSimulatedLogs()` (line 631) and `handleClearSimulatedLogs()` (line 682), wrapped in `try/catch` for quota safety.
3. **Supabase Cloud Database**
   - Table name: `public.ksbm_module_records` (`src/shared/supabaseSync.ts`, lines 592–617, 677, 768, 948).
   - Module key: `'temp_logs'` (`src/shared/supabaseSync.ts`, line 13).
   - Payload shape (`TempLogCloudPayload` in `src/modules/temp-logs/utils/syncStorage.ts`, lines 17–24):
     `{ equipments, records, jaaleeConfig, notifications, reminderTimes, notificationOptions }`.
   - `handleSeedSimulatedLogs()` and `handleClearSimulatedLogs()` call `writeKsbmModuleRecord('temp_logs', payload, actorName)` directly (with one automatic retry after 500–600 ms) and set `skipCloudSyncRef.current = true` to avoid duplicate writes from the `useEffect` sync hook.

> **Important:** Because the entire module shares one `records` array in `ksbm_module_records` (`temp_logs`), any deleted equipment unit stays safe in historical reports — missing units render as `Removed Unit` / `Archived` instead of crashing.

---

## 4. Every Place `TEST / SIMULATED` Tags & Warnings Are Shown

| Area | File & Lines | What Is Displayed |
|---|---|---|
| **Settings — Disclosure Box** | `src/modules/temp-logs/components/SettingsTab.tsx` (lines 668–675) | Info box explaining `source: 'SIMULATED'`, `TEST` badges everywhere, and that overdue reminders are unaffected. |
| **Settings — PIN Modal Prompts** | `src/modules/temp-logs/components/SettingsTab.tsx` (lines 1152–1157) | Clearly states whether the action will seed or remove `SIMULATED` test records while preserving real logs. |
| **Settings — Status Feedback Banner** | `src/modules/temp-logs/components/SettingsTab.tsx` (lines 1197, 1207–1208) | Reports exact count seeded or cleared and whether Supabase sync succeeded. |
| **Dashboard — Equipment Unit Card** | `src/modules/temp-logs/components/DashboardTab.tsx` (lines 216–220, 279–286) | Shows an indigo `TEST` pill badge and `TEST / SIMULATED` operator text when the unit's latest reading is simulated. |
| **Dashboard — Unit Inspection Modal (Latest Reading)** | `src/modules/temp-logs/components/DashboardTab.tsx` (lines 631–635) | Displays `TEST / SIMULATED` badge next to the latest temperature. |
| **Dashboard — Temperature Chart Tooltip** | `src/modules/temp-logs/components/DashboardTab.tsx` (lines 137, 701) | Passes `isSimulated` into chart points and appends ` [TEST / SIMULATED]` inside the hover tooltip. |
| **Dashboard — Previous Audited Logs List** | `src/modules/temp-logs/components/DashboardTab.tsx` (lines 754–761) | Shows `Simulated entry` + indigo `TEST` badge inline with real staff entries in the single combined history list. |
| **Audit Reports — Preview Warning Banner** | `src/modules/temp-logs/components/ReportTab.tsx` (lines 830–841) | Shows combined real vs. simulated count and instructs using **Clear Baseline Logs** in Settings before official audit export. |
| **Audit Reports — Combined Listing Heading** | `src/modules/temp-logs/components/ReportTab.tsx` (lines 845–851) | Shows total count plus `· X real, Y TEST / SIMULATED` when simulated records are present. |
| **Audit Reports — On-Screen Table Row** | `src/modules/temp-logs/components/ReportTab.tsx` (lines 901–905) | Displays indigo `TEST / SIMULATED` badge in the **Operator / Source** column. |
| **CSV Excel Export** | `src/modules/temp-logs/components/ReportTab.tsx` (line 283) | Sets **Entry Type** column to `'SIMULATED (TEST)'` (vs. `'Manual'` or `'Jaalee Sensor'`). |
| **A4 Council PDF Export** | `src/modules/temp-logs/components/ReportTab.tsx` (lines 321, 351–353) | Sets **Operator** column to `'TEST / SIMULATED'` and adds a footer warning note with both simulated and real counts. |
| **Copy Summary (Clipboard Text)** | `src/modules/temp-logs/components/ReportTab.tsx` (lines 367–368) | Appends ` [TEST / SIMULATED]` to simulated lines. |

---

## 5. Complete Code & File Map

| File | Responsibility | Key Symbols / Lines |
|---|---|---|
| `src/modules/temp-logs/types.ts` | Defines record source types and optional `source` field on `TempRecord`. | `TempRecordSource` (line 51), `TempRecord` (lines 53–63) |
| `src/modules/temp-logs/constants.ts` | Defines localStorage persistence keys. | `STORAGE_KEYS.RECORDS = 'food_temp_records'` (line 6) |
| `src/modules/temp-logs/utils/compliance.ts` | Core detection, AEST timezone math, overdue exclusion, range preview, and seed generator. | `isSimulatedRecord` (line 52), `getOverdueCheckpoints` (line 126 / exclusion line 144), `zonedDateTimeToUtcMs` (line 302), `addDaysToIsoDate` (line 317), `subtractMonthsFromIsoDate` (line 326), `getZonedDayBounds` (line 344), `SimulatedSeedMode` (line 384), `getSeedModeRangePreview` (line 404), `generateSimulatedTestRecords` (line 484) |
| `src/modules/temp-logs/utils/syncStorage.ts` | Reads/writes the unified `temp_logs` module payload to `localStorage`. | `TempLogCloudPayload` (line 17), `loadTempLogCloudPayload` (line 35), `applyRemoteTempLogPayload` (line 54) |
| `src/modules/temp-logs/TempLogModule.tsx` | Owns combined `records` state, tags real logs as `MANUAL`/`IOT`, runs chunked seeding and selective clearing, and syncs to Supabase. | `logTempReading` (lines 428–468), `handleSeedSimulatedLogs` (lines 554–672), `handleClearSimulatedLogs` (lines 674–704) |
| `src/modules/temp-logs/components/AdminPinModal.tsx` | Reusable 4-digit Master Admin PIN verification dialog. | `AdminPinModal` (lines 16–154) |
| `src/modules/temp-logs/components/SettingsTab.tsx` | Admin-only **Baseline Log Utility** UI, double PIN gate, seed mode dropdown, live AEST range preview, and sync/clear feedback. | `simulatedCount` (line 125), `pinModalAction` (line 122), card UI (lines 636–768), PIN modal wiring (lines 1140–1215) |
| `src/modules/temp-logs/components/DashboardTab.tsx` | Shows `TEST` / `TEST / SIMULATED` badges on unit cards, modal, chart tooltips, and history rows using AEST day bounds. | `getChartData` (lines 103–140), card badge (lines 216–220), tooltip tag (line 701), history row badge (lines 754–761) |
| `src/modules/temp-logs/components/ReportTab.tsx` | Single combined Audit Reports table, AEST date-boundary filtering, pagination (250 initial / +500), warning banner, and tagged CSV/PDF/Clipboard exports. | `getFilteredRecords` (lines 142–221), `simulatedEntriesCount` / `realEntriesCount` (lines 226–227), CSV (line 283), PDF (lines 321, 351–353), Copy Summary (line 367), warning banner & table (lines 830–916) |
| `src/shared/supabaseSync.ts` | Shared cloud persistence layer reading/writing `public.ksbm_module_records`. | `KsbmModuleSyncKey` including `'temp_logs'` (line 13), `ksbm_module_records` queries (lines 592–617, 677, 768, 948) |

---

## 6. Note on Existing Legacy Utility

`src/modules/temp-logs/TempLogModule.tsx` also contains an older `handleTriggerDodgySpawner` function (lines 487–552) connected to the separate **Archive Back-Date Synchronization** accordion in `SettingsTab.tsx` (lines 564–633), which is gated by `canUseBackdateAudit` and writes `isDodgy: true` (without `source: 'SIMULATED'`). It is separate from the **Baseline Log Utility** described above, so **Clear Baseline Logs** only removes records with `source: 'SIMULATED'`.
