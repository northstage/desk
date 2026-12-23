# Recovering desk's state after a crash

Desk keeps everything (cards, settings, threads) in one file, `state.json`, in its data folder (`DESK_DATA`). Uploaded images live in `uploads/`, card briefs in `cards/`.

## What protects the file
- Writes are `fsync`ed before the rename.
- An hourly copy is kept in `backups/state-YYYYMMDDHH.json`, the last 24.
- An empty or unreadable `state.json` is moved to `state.json.corrupt-<ms>` and the newest valid backup is loaded. With no valid backup desk refuses to start; read its log.

## Recovery steps
1. **Stop desk first.** A running desk rewrites the file from memory.
2. **Keep what is there:** `cp state.json state.json.bak-pre-restore-<date>`. This is the undo.
3. **Find a source, newest first:** `backups/`, then manual copies (`state.json.bak-*`), then your own host or VM backup.
4. **Merge, do not overwrite.** Load the old file as the base, then:
   - add cards the live state does not have (`intake`), with their `overrides` and `threads`;
   - for a card in both, keep the live one only if it arrived after the crash; an older live copy loses to the backup;
   - fill empty `tabOrder`, `dict`, `sent` from the backup, and take the other sections key by key.
   Write to `state.json.new`, check it parses, then move it over `state.json`.
5. **Start desk** and count the cards.
6. **Ask the lanes to re-push** what changed after the backup point. The same `source` and `ref` updates a card, so there are no duplicates.
7. **Check closed cards before reopening.** A card that looks lost may have been closed on purpose: `overrides[<id>]` has `cleanedTs`/`cleanedReason` (clean-up) or `dismissed` (you).
8. Write down the numbers: cards before, after, and what is still missing.

## What stays lost
Cards created or changed after the backup point and not re-pushed by their lane. Image uploads and card briefs are separate files and are not affected.

## Check
`python3 -c "import json,collections;s=json.load(open('state.json'));print(len(s['intake']),collections.Counter(v.get('status') for v in s['intake'].values()))"`
