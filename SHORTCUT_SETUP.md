# Shortcut setup

Vagus can't read Apple Health itself (no web app can), so two Shortcuts deliver the data:

- **Vagus**: copies the last 3 days of Health data to the clipboard and opens the Vagus app, where you tap **Paste new data**. Vagus skips everything it already has, so the overlap is harmless.
- **Vagus Backfill**: run once at the start (and again if Vagus ever says data is missing). It saves the last 10 days to a file you import.

Building them takes about 20 minutes on the iPhone. You don't need to know any programming: it's tapping actions together and typing a few short lines exactly as shown. Replace `YOU` below with your GitHub username.

> **Install Vagus first.** Open `https://YOU.github.io/vagus/` in Safari, tap **Share › Add to Home Screen**, and from then on open Vagus from that icon. The installed app keeps its data **separately from Safari**, so always use the icon.

**Two iPhone settings to check once:**
- **Settings › Apps › Shortcuts › Advanced › Allow Sharing Large Amounts of Data**: turn it on. The backfill needs it.
- Optional: **Settings › Apps › Safari › Paste from Other Apps › Allow**. Without it, iOS asks "Allow Paste?" each time you tap Paste new data.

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

One exception is fine: **Sleep blocks may have no source lines at all** (nothing under `#src`). Apple's sleep samples often report no source. Vagus then records them with the source "unknown".

## Before you start: two things to know in Shortcuts

- **Adding an action:** tap the search field at the bottom ("Search for apps and actions"), type the action's name, tap it. New actions go to the end.
- **Inserting a variable into text:** tap inside a text field where it should go. Above the keyboard is a bar of variables: tap the one you need. If it isn't there, tap **Select Variable** and pick it. It appears as a coloured token. **Tap the token** to change what it shows (for example *Start Date* instead of the whole sample) and how dates look.

## Part 1: the "Vagus" Shortcut

Open **Shortcuts** › **+** (top right) › tap the name at the top and call it **Vagus**. Add the actions below in order.

### Step 1: check that the backfill ran

1. **Get File from Folder**
   - Tap *Folder* and choose **Shortcuts** (the Shortcuts folder in iCloud Drive).
   - File path: `vagus/last_sync.txt`
   - Tap the arrow (›) on the action and turn **Error If Not Found** off.
2. **If**: set it to *File* **does not have any value**. Inside the If:
   - **Show Alert** with the text `Run Vagus Backfill first.` (open the action's options and turn off *Show Cancel Button*)
   - **Stop This Shortcut**

   Shortcuts adds *Otherwise* and *End If* for you. Leave *Otherwise* empty.

If you built an earlier version with **Get Dates from Input** and **Adjust Date** (*Since*) here, you can delete those two: nothing uses *Since* any more.

### Step 2: one block per Health type

You'll build the first block (Heart Rate) carefully, then copy it for the other types.

**The Heart Rate block: four actions.**

1. **Find Health Samples**
   - Tap *Type* and choose **Heart Rate**.
   - Tap **Add Filter**. Set it to **Start Date** › **is in the last** › `3` › **days**.
     (Not "is between *Since* and *Current Date*": on some iPhones that returns nothing.)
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

**Workouts (optional).** If your Shortcuts app has a **Find Workouts** action, make one more block with it in place of *Find Health Samples*, same filter (Start Date is in the last 3 days). Use `#type workout`. Under `#v`, choose the token's **Type** property (the workout type, such as Running) instead of Value. If there is no such action, skip it: Vagus still spots exercise from steps and active energy. Logged workouts just give it a proper recovery period afterwards.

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

### Step 4: save the sync time

1. **Current Date**
2. **Format Date**: *Current Date*, Date Format **ISO 8601**, Include ISO 8601 Time **on**.
3. **Save File**: *Formatted Date* to the **Shortcuts** folder, subpath `vagus/last_sync.txt`, **Ask Where to Save** off, **Overwrite If File Exists** on.

Vagus doesn't need the time itself: the file only tells Step 1 that the backfill has run.

### Step 5: hand it to Vagus

If you built an earlier version, delete **Count** and the whole **If / Otherwise / End If** with the two Open URLs. Then add:

1. **Copy to Clipboard**: input *Payload*.
2. **Open App** › **Vagus**, if the installed web app appears in that action's app list.
   If it doesn't, add **Show Notification** instead, with the text `Synced. Open Vagus and tap Paste.`

In Vagus, tap **Paste new data** at the top of Today. iOS may ask "Allow Paste?" (see the Safari setting at the top to stop that). You'll see "Synced N new records…".

There's no size limit to worry about any more: the clipboard has none of the link's limits.

### Step 6: run it quickly

The Vagus app has a **Sync** button next to Paste: it runs this Shortcut for you. You can also add the Shortcut as a widget, or to Back Tap (Settings › Accessibility › Touch › Back Tap). Don't open Vagus from a Safari tab or bookmark: that's Safari's storage, not the installed app's.

### Test it once

Before the first real run, add a **Quick Look** action right after **Combine Text** (step 3.1) and run the Shortcut with the ▶ button. You should see blocks like the example at the top: a `#type` line, then `#s` followed by dates like `2026-12-10T08:00:00+01:00`, then `#e`, `#v` and `#src`. Check that:
- each date has a `T` and a time in it (if not, fix that token's Date Format, Part 1 step 2)
- each `#` line is on a line by itself
- under `#v` there are numbers (or sleep stages like *Core*), not the words *Health Sample*
- the Sleep block's `#src` section may be empty: that's fine

Then delete the Quick Look action.

## Part 2: the "Vagus Backfill" Shortcut

The easiest way: long-press **Vagus** › **Duplicate**, rename the copy **Vagus Backfill**, then change it.

1. **Step 1:** delete its actions (Get File and the If with its contents). The backfill doesn't need them.
2. **Step 2:** in every *Find Health Samples* (and *Find Workouts*), change the filter to **Start Date** › **is in the last** › `10` › **days**.
3. **Step 3:** keep **Combine Text** and delete Make Archive, Base64 Encode and the three Replace Text. Add:
   - **Save File**: *Combined Text* to **Shortcuts**, subpath `vagus/backfill.txt`, Ask Where to Save off, Overwrite on.
4. **Step 4:** keep it. It creates `last_sync.txt`, so "Vagus" knows the backfill has run.
5. **Step 5:** delete Copy to Clipboard and Open App / Show Notification (or, from an earlier version, the Open URLs). Add **Show Notification** with the text `Backfill saved. Open Vagus → Import → backfill.txt.`

Run it, open Vagus from its Home Screen icon and tap **Import** (on Today when Vagus has no data yet, otherwise in Settings). Pick iCloud Drive › Shortcuts › vagus › `backfill.txt`. You'll see "Imported N new records…". With 10 days of data, calibration is immediate.

If the backfill stops with an error about the amount of data, turn on **Allow Sharing Large Amounts of Data** (see the top of this guide).

## First-time order

1. Add Vagus to your Home Screen from Safari (Share › Add to Home Screen).
2. Build both Shortcuts.
3. Run **Vagus Backfill**, open Vagus from its icon, tap **Import** and pick `backfill.txt`.
4. From then on: run **Vagus** (or tap **Sync** in the app), then tap **Paste new data**.

## How long does it take?

Without the per-sample loop, the Shortcut's time is mostly Health searching its database. A daily sync should take seconds, and the 10-day backfill longer, with heart rate as the biggest type. These are expectations, not measurements on your phone.

## If you built the earlier version

The earlier guide used **Repeat with Each** and one line of `{"t":…}` text per sample. Vagus still reads data from that version, but it's far slower. To switch, rebuild Part 1 step 2 as above, and in Part 2 rename the file to `backfill.txt`. Old `.ndjson` files still import fine.

The version before this one opened a `https://…/#d=…` link instead of using the clipboard. Those links still work, but they open in Safari, whose storage is separate from the installed app. Switch Step 5 to Copy to Clipboard as above.

## Troubleshooting

| Vagus says | Meaning / fix |
|---|---|
| "Run Vagus Backfill first" (alert in Shortcuts) | `last_sync.txt` doesn't exist yet. Run Vagus Backfill once. |
| "Data missing since … run Vagus Backfill" | Vagus's storage was cleared (Safari does this to sites you don't open for a while), or the Shortcut's sync time got ahead of Vagus. Run Vagus Backfill and import the file. Nothing is lost: Health keeps your history. |
| "Heart Rate (#type hr, line …): the sections have different lengths" | In that block's Text, a token is wrong or missing. Typical causes: a token left as *Samples* instead of a property, two tokens on one line, or an extra empty line typed by hand inside a section. Use **Test it once** above to see the text. |
| "… no #s section" / "no #v section" | A `#` line in that block's Text is missing or mistyped. It must be exactly `#s`, `#e`, `#v`, `#src`. |
| "The clipboard doesn't contain Vagus data" | The clipboard holds something else (you copied something after running the Shortcut, or it didn't finish). Run the Vagus Shortcut again, then tap Paste new data. |
| "The sync data is incomplete or damaged" | The copied text got cut off. Run the Vagus Shortcut again. |
| Paste opens a text box instead | iOS didn't let Vagus read the clipboard. Tap the box, choose Paste, then Import. Allowing *Paste from Other Apps* (top of this guide) avoids this. |
| Vagus shows no data although you imported it | You probably imported in a Safari tab. Open Vagus from its Home Screen icon and import there. |
| "Already up to date." | Nothing new since the last sync. That's fine. |
| No HRV for most of the day | Normal. Apple records HRV only a few times a day. The score then relies on heart rate and shows lower confidence. |

## What leaves your phone?

Nothing. The data goes from the Shortcut to Vagus through the iPhone's clipboard (or a file you pick), and Vagus stores it on the phone. The GitHub Pages site only serves the app's code.
