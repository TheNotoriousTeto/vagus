# Shortcut setup

Vagus can't read Apple Health itself (no web app can), so two Shortcuts deliver the data:

- **Vagus**: your Home Screen icon. Each tap sends everything new since the last tap and opens the app.
- **Vagus Backfill**: run once at the start (and again if Vagus ever says data is missing). It saves the last 60 days to a file you import.

It takes about 15 minutes on the iPhone. Replace `YOU` below with your GitHub username.

> Vagus must open in **Safari**. If your default browser is something else, set Safari as default (Settings › Apps › Default Browser App), or the data ends up in a different browser's storage.

## Part 1: the "Vagus" Shortcut

Open **Shortcuts** › **+** › name it **Vagus**. Add these actions in order (search each name in the action list).

### Step 1: read the last sync time

1. **Get File from Folder**
   - Folder: **Shortcuts** (tap the folder name to choose it)
   - File path: `vagus/last_sync.txt`
   - **Error If Not Found: off**
2. **Get Dates from Input**: input = *File* from step 1.
3. **Adjust Date**: **Subtract 3 hours** from *Dates*. Rename the output (tap it › Rename) to **Since**.
   The 3-hour overlap is deliberate. Vagus removes the duplicates.
4. **If** *Dates* **does not have any value**:
   - **Show Alert**: "Run Vagus Backfill first." Turn off "Show Cancel Button".
   - **Stop This Shortcut**
   - **End If**

### Step 2: find the samples (one block per type)

For **each row** in the table, add this block. It's quickest to build the first one, then duplicate it (long-press › Duplicate) and change the type and the `t` code.

1. **Find Health Samples**
   - Type: *(from the table)*
   - Add filter: **Start Date** › **is after** › *Since*
   - Sort by: Start Date, Oldest First. Limit: **off**.
2. **Repeat with Each** *Health Samples*:
   - **Text**, containing exactly one line (type it as shown, inserting the variables in place of the ⟨…⟩):

     ```
     {"t":"hr","s":"⟨Repeat Item › Start Date⟩","e":"⟨Repeat Item › End Date⟩","v":"⟨Repeat Item › Value⟩","src":"⟨Repeat Item › Source⟩"}
     ```

     - For **Start Date** and **End Date**: tap the inserted variable › **Date Format: ISO 8601**, and turn **Include ISO 8601 Time** on.
     - Keep the quotes around `⟨Value⟩`: then decimal commas (`42,1`) can't break the line.
   - **End Repeat**
3. **Add to Variable**: *Repeat Results* › variable name **Lines**.

| Health type in Shortcuts | `t` code | Needed? |
|---|---|---|
| Heart Rate Variability | `hrv` | essential |
| Heart Rate | `hr` | essential |
| Resting Heart Rate | `rhr` | recommended |
| Steps | `steps` | essential (detects activity) |
| Active Energy | `energy` | essential (detects activity) |
| Sleep Analysis | `sleep` | essential |
| Respiratory Rate | `resp` | recommended |
| Sleeping Wrist Temperature (only if your iOS lists it) | `wtemp` | optional |
| Mindful Minutes | `mindful` | optional |

**Workouts.** If your Shortcuts app has a **Find Workouts** action, add one more block using it with `t` = `workout`. Use `⟨Repeat Item › Type⟩` (the workout type, e.g. Running) as `v` instead of Value. If it doesn't, skip it. Vagus still recognises exercise from steps and active energy, but logged Workouts give it a proper recovery period afterwards.

The first run asks for Health permission for each type: allow them all.

### Step 3: pack it

1. **Combine Text**: *Lines*, separator **New Lines**.
2. **Make Archive**: input = *Combined Text*, format **.gz** (if not offered, **.zip** works too), name `sync.ndjson`.
3. **Base64 Encode**: input = *Archive*, Line Breaks: **None**.
4. **Replace Text** three times on the result (Regular Expression **off**):
   - `+` → `-`
   - `/` → `_`
   - `=` → *(nothing)*

   Rename the final result **Payload**.

### Step 4: save the new sync time

1. **Current Date**
2. **Format Date**: *Current Date*, Date Format **ISO 8601**, Include ISO 8601 Time **on**.
3. **Save File**: *Formatted Date* to **Shortcuts** folder, subpath `vagus/last_sync.txt`, **Ask Where to Save: off**, **Overwrite If File Exists: on**.

### Step 5: open Vagus (with the size fallback)

1. **Count**: **Characters** in *Payload*.
2. **If** *Count* **is greater than** `400000`:
   - **Save File**: *Combined Text* (from step 3.1) to **Shortcuts**, subpath `vagus/sync.ndjson`, Ask Where to Save **off**, Overwrite **on**.
   - **Open URLs**: `https://YOU.github.io/vagus/#file=1`
   - **Otherwise**
   - **Open URLs**: `https://YOU.github.io/vagus/#d=` followed by the *Payload* variable (no spaces).
   - **End If**

Why 400,000: a normal daily sync is about 10–40 K characters, so this only triggers after a long break. Beyond that, very long links risk being cut off on their way from Shortcuts to Safari. Vagus would then show "The sync data is incomplete or damaged" and import nothing, rather than import half.

When the fallback triggers, Vagus shows a big **Import sync file** button. Pick `sync.ndjson` from iCloud Drive › Shortcuts › vagus.

### Step 6: put it on your Home Screen

In the Shortcuts app, long-press **Vagus** › **Details** (or tap the ⓘ / shortcut name at the top) › **Add to Home Screen**. Choose a name ("Vagus") and an icon (a red heart-wave or any glyph and colour you like). From now on, this icon *is* the app. Don't use a Safari bookmark or "Add to Home Screen" from Safari: those open in a separate storage area without your data.

## Part 2: the "Vagus Backfill" Shortcut

The easiest way: duplicate **Vagus** (long-press › Duplicate), rename it **Vagus Backfill**, then change it.

1. **Delete Step 1** (the four actions that read `last_sync.txt`). Replace them with:
   - **Date** › `60 days ago`. Rename the output **Since**.
2. Keep **Step 2** unchanged. The filters already use *Since*.
3. **Replace Step 3** with only:
   - **Combine Text**: *Lines*, separator **New Lines**.
   - **Save File**: *Combined Text* to **Shortcuts**, subpath `vagus/backfill.ndjson`, Ask Where to Save **off**, Overwrite **on**.
4. Keep **Step 4** (it sets `last_sync`, so the next "Vagus" run continues from here).
5. **Replace Step 5** with **Open URLs**: `https://YOU.github.io/vagus/#file=1`.

Then in Vagus: **Settings › Import file…** › iCloud Drive › Shortcuts › vagus › `backfill.ndjson`. You'll see "Imported N new records…". Calibration is immediate after 60 days of data.

## First-time order

1. Build both Shortcuts.
2. Run **Vagus Backfill** and import `backfill.ndjson` in Settings.
3. From then on, open Vagus only with the **Vagus** Home Screen icon. Each tap syncs.

## How long does it take?

The **Repeat** loops are the slow part: Shortcuts handles roughly a few hundred samples per second, depending on the iPhone. Rough expectations (not measured on your phone):

| Situation | Samples | Time |
|---|---|---|
| Daily sync | 500–1,500 | a few seconds to ~15 s |
| After a week without syncing | 5,000–10,000 | ~30 s to 2 min |
| Backfill, 60 days | 40,000–80,000 | several minutes |

Heart Rate and Steps are the biggest types (Steps arrive from both iPhone and Watch). If the backfill is too slow or Shortcuts stops it:
- change *60 days ago* to *30 days ago* (calibration only needs about a week), **or**
- run it in two halves: first the normal Backfill with *30 days ago*, then a copy whose filters say **Start Date is between** *60 days ago* and *30 days ago*. In that copy, replace **Save File** with **Append to Text File** (same path), so it adds to the same `backfill.ndjson`. Import once at the end.

Syncing every day or two keeps each run short.

## Troubleshooting

| Vagus says | Meaning / fix |
|---|---|
| "Run Vagus Backfill first" (alert in Shortcuts) | `last_sync.txt` doesn't exist yet. Run Vagus Backfill once. |
| "Data missing since … run Vagus Backfill" | Vagus's storage was cleared (Safari does this to sites you don't open for a while), or the Shortcut's sync time got ahead of Vagus. Run Vagus Backfill and import the file. Nothing is lost: Health keeps your history. |
| "The sync data is incomplete or damaged" | The link got cut off. Tap the Vagus icon again. If it keeps happening, lower the 400000 in step 5 (e.g. 200000) so big syncs use the file instead. |
| "… lines aren't valid JSON" | The Text template in step 2 is off: check the quotes and braces. A `"` in your Watch's name (Settings › General › About › Name) also breaks it. |
| "Already up to date." | Nothing new since the last sync. That's fine. |
| No HRV for most of the day | Normal. Apple records HRV only a few times a day. The score then relies on heart rate and shows lower confidence. |

## What leaves your phone?

Nothing. The data travels in the part of the link after `#`, which browsers never send to a server, and Vagus removes it from the address bar immediately. The GitHub Pages site only serves the app's code.
