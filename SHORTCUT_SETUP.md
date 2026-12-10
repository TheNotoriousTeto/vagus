# Shortcut setup

Vagus can't read Apple Health itself (no web app can), so two Shortcuts deliver the data:

- **Vagus**: your Home Screen icon. Each tap sends everything new since the last tap and opens the app.
- **Vagus Backfill**: run once at the start (and again if Vagus ever says data is missing). It saves the last 60 days to a file you import.

Building them takes about 20 minutes on the iPhone. You don't need to know any programming: it's tapping actions together and typing a few short lines exactly as shown. Replace `YOU` below with your GitHub username.

> Vagus must open in **Safari**. If your default browser is something else, set Safari as default (Settings › Apps › Default Browser App), or the data ends up in a different browser's storage.

## How it works (one minute)

For each kind of Health data (heart rate, HRV, sleep, …) the Shortcut asks Health for all new samples at once. It then writes them as a small block of text. Each piece of information sits in its own section, one sample per line:

```
#type hr
#s
2026-12-10T08:00:00+01:00
2026-12-10T08:05:00+01:00
#e
2026-12-10T08:00:00+01:00
2026-12-10T08:05:00+01:00
#v
61
64
#src
Apple Watch
Apple Watch
```

`#s` holds the start times, `#e` the end times, `#v` the values and `#src` where each came from. Line 1 of every section belongs together, line 2 belongs together, and so on. Shortcuts fills a whole section in one go, so there is **no Repeat loop**, which is what made the first version so slow.

If one block's sections come out with different numbers of lines, Vagus skips that block rather than mixing up values and times. It also tells you which Health type it skipped.

## Before you start: two things to know in Shortcuts

- **Adding an action:** tap the search field at the bottom ("Search for apps and actions"), type the action's name, tap it. New actions go to the end.
- **Inserting a variable into text:** tap inside a text field where it should go. Above the keyboard is a bar of variables: tap the one you need. If it isn't there, tap **Select Variable** and pick it. It appears as a coloured token. **Tap the token** to change what it shows (for example *Start Date* instead of the whole sample) and how dates look.

## Part 1: the "Vagus" Shortcut

Open **Shortcuts** › **+** (top right) › tap the name at the top and call it **Vagus**. Add the actions below in order.

### Step 1: read the last sync time

1. **Get File from Folder**
   - Tap *Folder* and choose **Shortcuts** (the Shortcuts folder in iCloud Drive).
   - File path: `vagus/last_sync.txt`
   - Tap the arrow (›) on the action and turn **Error If Not Found** off.
2. **Get Dates from Input**. Its input should already be *File*. If not, tap it and choose the File from step 1.
3. **Adjust Date**: tap *Add* and change it to **Subtract**, `3` **hours**, from *Dates*. Then tap the action's result (*Adjusted Date*) › **Rename** › `Since`.
   The 3-hour overlap is on purpose: Vagus removes the duplicates.
4. **If**: set it to *Dates* **does not have any value**. Inside the If:
   - **Show Alert** with the text `Run Vagus Backfill first.` (open the action's options and turn off *Show Cancel Button*)
   - **Stop This Shortcut**

   Shortcuts adds *Otherwise* and *End If* for you. Leave *Otherwise* empty.

### Step 2: one block per Health type

You'll build the first block (Heart Rate) carefully, then copy it for the other types.

**The Heart Rate block: four actions.**

1. **Find Health Samples**
   - Tap *Type* and choose **Heart Rate**.
   - Tap **Add Filter**. Set it to **Start Date** › **is after** › tap the date and choose the variable **Since**.
   - Sort by **Start Date**, Order **Oldest First**, **Limit** off.
2. **Set Variable**: name it `Samples`. Its input is *Health Samples* from the action above.
3. **Text**: type these lines exactly, pressing return after each. Where it says ⟨…⟩, insert a variable instead of typing:

   ```
   #type hr
   #s
   ⟨Samples: Start Date⟩
   #e
   ⟨Samples: End Date⟩
   #v
   ⟨Samples: Value⟩
   #src
   ⟨Samples: Source⟩
   ```

   How to insert ⟨Samples: Start Date⟩:
   - Put the cursor on the empty line under `#s`, then tap **Samples** in the bar above the keyboard (or **Select Variable** › Samples).
   - **Tap the Samples token.** In the list, choose **Start Date**.
   - Still in that menu, set **Date Format** to **ISO 8601** and turn **Include ISO 8601 Time** on. Tap Done.

   Do the same for the other three lines: **End Date** (same date settings), **Value**, and **Source**. Every token must be on its own line, with the `#` line above it.
4. **Add to Variable**: variable name `Blocks`. Its input is the *Text* above.

**Copy it for each other type.** In the table below, for each row:
1. Select the four actions: tap **Select** (or long-press the first one › Select), then tap all four.
2. Tap **Duplicate**. Drag the copy to below the last block if needed.
3. In the copy, change only two things:
   - the **Type** in *Find Health Samples*
   - the first line of the **Text**, `#type hr`, to the code from the table.

   The other lines stay as they are: they use the variable **Samples**, which each block sets fresh.

| Type in Find Health Samples | First line of the Text | Needed? |
|---|---|---|
| Heart Rate | `#type hr` | essential (already done) |
| Heart Rate Variability | `#type hrv` | essential |
| Resting Heart Rate | `#type rhr` | recommended |
| Steps | `#type steps` | essential (detects activity) |
| Active Energy | `#type energy` | essential (detects activity) |
| Sleep Analysis | `#type sleep` | essential |
| Respiratory Rate | `#type resp` | recommended |
| Sleeping Wrist Temperature (only if your iOS lists it) | `#type wtemp` | optional |
| Mindful Minutes | `#type mindful` | optional |

**Workouts (optional).** If your Shortcuts app has a **Find Workouts** action, make one more block with it in place of *Find Health Samples*, same filter. Use `#type workout`. Under `#v`, choose the token's **Type** property (the workout type, such as Running) instead of Value. If there is no such action, skip it: Vagus still spots exercise from steps and active energy. Logged workouts just give it a proper recovery period afterwards.

The first run asks for Health permission for each type: allow them all.

### Step 3: pack it

1. **Combine Text**: input *Blocks*, separator **New Lines**.
2. **Make Archive**: input *Combined Text*, format **.gz** (if not offered, **.zip** works too), name `sync`.
3. **Base64 Encode**: input *Archive*. In its options, set Line Breaks to **None**.
4. **Replace Text** three times, one after another, each working on the previous result (Regular Expression **off**):
   - replace `+` with `-`
   - replace `/` with `_`
   - replace `=` with nothing (leave the second field empty)

   Rename the last result `Payload`.

### Step 4: save the new sync time

1. **Current Date**
2. **Format Date**: *Current Date*, Date Format **ISO 8601**, Include ISO 8601 Time **on**.
3. **Save File**: *Formatted Date* to the **Shortcuts** folder, subpath `vagus/last_sync.txt`, **Ask Where to Save** off, **Overwrite If File Exists** on.

### Step 5: open Vagus (with the size fallback)

1. **Count**: **Characters** in *Payload*.
2. **If** *Count* **is greater than** `400000`:
   - **Save File**: *Combined Text* (from step 3.1) to **Shortcuts**, subpath `vagus/sync.txt`, Ask Where to Save off, Overwrite on.
   - **Open URLs**: `https://YOU.github.io/vagus/#file=1`
   - **Otherwise**
   - **Open URLs**: type `https://YOU.github.io/vagus/#d=` and then insert the *Payload* variable right after the `=` (no space).
   - **End If**

Why 400,000: a normal daily sync is well under that, so it only triggers after a long break. Beyond it, a very long link risks being cut off on its way to Safari. Vagus would then import nothing and say so, rather than import half.

When the fallback triggers, Vagus shows a big **Import sync file** button. Pick `sync.txt` from iCloud Drive › Shortcuts › vagus.

### Step 6: put it on your Home Screen

In the Shortcuts app, long-press **Vagus** › **Details** (or tap the name at the top › ⓘ) › **Add to Home Screen**. Choose a name ("Vagus") and an icon. From now on, this icon *is* the app. Don't use Safari's own "Add to Home Screen": that opens a separate storage area without your data.

### Test it once

Before the first real run, add a **Quick Look** action right after **Combine Text** (step 3.1) and run the Shortcut with the ▶ button. You should see blocks like the example at the top: a `#type` line, then `#s` followed by dates like `2026-12-10T08:00:00+01:00`, then `#e`, `#v` and `#src`. Check that:
- each date has a `T` and a time in it (if not, fix that token's Date Format, Part 1 step 2)
- each `#` line is on a line by itself
- under `#v` there are numbers (or sleep stages like *Core*), not the words *Health Sample*

Then delete the Quick Look action.

## Part 2: the "Vagus Backfill" Shortcut

The easiest way: long-press **Vagus** › **Duplicate**, rename the copy **Vagus Backfill**, then change it.

1. **Step 1:** delete its actions (Get File, Get Dates, Adjust Date and the If with its contents). In their place add:
   - **Date**: type `60 days ago`. Rename its result `Since`.

   Drag it to the very top.
2. **Step 2:** keep it unchanged. The filters already use *Since*.
3. **Step 3:** keep **Combine Text** and delete Make Archive, Base64 Encode and the three Replace Text. Add:
   - **Save File**: *Combined Text* to **Shortcuts**, subpath `vagus/backfill.txt`, Ask Where to Save off, Overwrite on.
4. **Step 4:** keep it. It sets `last_sync`, so the next "Vagus" run continues from here.
5. **Step 5:** delete Count and the whole If. Add **Open URLs**: `https://YOU.github.io/vagus/#file=1`.

Run it. Vagus opens with a big **Import sync file** button: tap it, then pick iCloud Drive › Shortcuts › vagus › `backfill.txt`. You'll see "Imported N new records…". With 60 days of data, calibration is immediate.

## First-time order

1. Build both Shortcuts.
2. Run **Vagus Backfill** and import `backfill.txt`.
3. From then on, open Vagus only with the **Vagus** Home Screen icon. Each tap syncs.

## How long does it take?

Without the per-sample loop, the Shortcut's time is mostly Health searching its database. A daily sync should take seconds, and the 60-day backfill longer, with heart rate as the biggest type. These are expectations, not measurements on your phone. If the backfill is still too slow, change *60 days ago* to *30 days ago*: calibration only needs about a week.

## If you built the earlier version

The earlier guide used **Repeat with Each** and one line of `{"t":…}` text per sample. Vagus still reads data from that version, but it's far slower. To switch, rebuild Part 1 step 2 as above, and in step 5 and Part 2 rename the files to `sync.txt` and `backfill.txt`. Old `.ndjson` files still import fine.

## Troubleshooting

| Vagus says | Meaning / fix |
|---|---|
| "Run Vagus Backfill first" (alert in Shortcuts) | `last_sync.txt` doesn't exist yet. Run Vagus Backfill once. |
| "Data missing since … run Vagus Backfill" | Vagus's storage was cleared (Safari does this to sites you don't open for a while), or the Shortcut's sync time got ahead of Vagus. Run Vagus Backfill and import the file. Nothing is lost: Health keeps your history. |
| "Heart Rate (#type hr, line …): the sections have different lengths" | In that block's Text, a token is wrong or missing. Typical causes: a token left as *Samples* instead of a property, two tokens on one line, or an extra empty line typed by hand inside a section. Use **Test it once** above to see the text. |
| "… no #s section" / "no #v section" | A `#` line in that block's Text is missing or mistyped. It must be exactly `#s`, `#e`, `#v`, `#src`. |
| "The sync data is incomplete or damaged" | The link got cut off. Tap the Vagus icon again. If it keeps happening, lower the 400000 in step 5 (e.g. 200000) so big syncs use the file instead. |
| "Already up to date." | Nothing new since the last sync. That's fine. |
| No HRV for most of the day | Normal. Apple records HRV only a few times a day. The score then relies on heart rate and shows lower confidence. |

## What leaves your phone?

Nothing. The data travels in the part of the link after `#`, which browsers never send to a server, and Vagus removes it from the address bar immediately. The GitHub Pages site only serves the app's code.
