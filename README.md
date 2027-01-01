# Birthday Wishes Film

A warm, single-player sequential birthday wishes website that plays friends' videos like one continuous movie.

## Quick Setup

1. **Add original videos** to the `videos/` folder. Never rename, edit, move, or delete originals.
2. **Update the playlist manifest** (appends new files to the end without changing existing order or names):
   ```bash
   npm run refresh
   ```
3. **Personalize `manifest.json`**:
   - `birthdayName`: her name
   - `subtitle`: welcome screen subtitle
   - `closingMessage`: emotional message shown after the final video
   - `wishes`: array of `{ "order": 1, "name": "Priya", "file": "videos/priya.mp4" }`
4. **Start the local server**:
   ```bash
   npm run serve
   ```
   Open `http://127.0.0.1:4173` in a browser.

## Reordering Wishes

Reorder only by editing `manifest.json` (or ask your assistant: *"Move Priya to first"*, *"Put Arun after Sarah"*, *"Move Rahul to the end"*). Original files in `videos/` are never touched.

## Rules

All playback, file safety, error handling, and format rules are documented in [AGENTS.md](./AGENTS.md).
