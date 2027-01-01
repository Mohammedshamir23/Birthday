# AGENTS.md

These rules govern this birthday wishes website project across all future sessions. Follow them strictly.

## Playback Rules

- Use **one reusable HTML5 `<video>` player** running a sequential playlist. Do **not** build separate categories, video grids, or galleries.
- Begin playback **only after** the user clicks **"Unwrap Your Wishes"** (on the start screen). Then automatically play each video one after another.
- If the browser blocks playback (autoplay rejection), show a clear button to continue watching. Never fail silently.
- Play every video from its **first frame to its last frame**. Never trim, crop, skip, speed up, re-encode, or concatenate any video.
- Keep `playbackRate` at `1`.
- Fit the entire picture on screen with `object-fit: contain`. Never cover faces or crop portrait/landscape frames.
- Advance to the next video **only on the video's `ended` event** (never via timers or `timeupdate` heuristics).
- Show the sender's name while their video plays with smooth transitions between friends.
- Show `"Video X of Y"` and a progress bar.
- Provide **Previous**, **Next**, **Pause**, and **Resume** controls.
- After the final video finishes, show an emotional birthday animation and closing message.

## Files and Playlist Rules

- Original videos live in `/videos`. **Never rename, edit, compress, move, or delete** any file inside `/videos`.
- `manifest.json` is the **single central manifest** holding each video's file path, sender name, and order (plus the birthday girl's name, photo, home message, compliments, and closing message). The website must build its playlist **only** from `manifest.json`.
- **Automatic scanning:** Read `/videos` automatically every time the site is started or built (`npm start`, `npm run serve`, `npm run build`, `npm run refresh`, or double-clicking `start-birthday.bat`). Update `manifest.json` before the page loads so the user never has to edit anything manually.
- **Local server auto-rescan:** `serve.mjs` must rescan `/videos` every time `/`, `/index.html`, or `/manifest.json` is opened or refreshed.
- **Preserve order & names:** Keep all existing `order`, `name`, and `file` entries intact. Append new videos to the end using the file name (without extension) as the sender's name.
- **Include every video format found.** Warn clearly if any file container or codec (including HEVC/H.265 `hvc1`/`hev1` or Dolby `ac-3`/`ec-3` inside MP4/MOV/M4V) may not play in browsers.
- **Dynamic wish count only:** Always compute and display the wish count from `manifest.json` (never hardcode a fixed number like `19`).
- **Missing files:** If a listed file in `manifest.json` is missing on disk, report it clearly and **keep its place in the order** — never delete it silently.
- **Reordering:** When the user asks to reorder wishes (for example, "Move Priya to first", "Put Arun after Sarah", or "Move Rahul to the end"), **edit only `manifest.json`** (updating `order` sequentially from `1` and array order to match). Do not touch files in `/videos`.
- If a sender name or requested position is unclear or matches multiple entries, **ask the user before editing** `manifest.json`.

## Error & Format Rules

- For any missing, damaged, unsupported, or slow-loading video, show a clear, friendly message with **"Try again"** and **"Skip for now"**. **Never skip silently.**
- At the end of the playlist, list any wishes that did not play (along with the reason) so they are never forgotten.
- If a video format cannot play in browsers, **tell the user and ask for confirmation before creating a converted copy**. Always keep the original file untouched in `/videos`.

## Design Rules

- Keep the look warm, elegant, and celebratory.
- Ensure the layout works comfortably on both phones and laptops (including portrait and landscape videos).

## Verification Rules

- Before finishing changes that affect playback or UI, test:
  1. Sequential playback order from `manifest.json`
  2. Controls (`Unwrap Your Wishes`, `Pause`, `Resume`, `Previous`, `Next`)
  3. Missing file handling (`Try again` and `Skip for now`, plus ending summary)
  4. Ending animation and closing message
  5. Auto-scan by adding a sample video, confirming the manifest/UI count increases by 1, then removing only that sample.
- Explicitly report anything that could not be tested.
