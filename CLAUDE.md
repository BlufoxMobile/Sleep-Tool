# Night Sounds (Sleep-Tool)

A personal sleep-sound web app, not a work tool. Live: https://blufoxmobile.github.io/Sleep-Tool/
Used at night, on a phone, screen locked. Six field recordings, presets, timer, breathing guide.

## Run, test, release
- `python3 -m http.server 8000`, open http://localhost:8000. No build step, no dependencies.
- `node --test tests/*.test.cjs` before every push.
- The live site is built from the branch **`improve/night-sanctuary`**, not `main` (pushing only `main`
  changes nothing live). Keep both the same. To release:
  `git push origin main main:improve/night-sanctuary`, then open the live page and check it.
- Bump `?v=N` on every file in `index.html` **and** the cache name in `sw.js` together (a test checks).

## Key files
- `player.js`: two `<audio>` elements taking turns; renders passes; downloads and keeps files.
- `audio-core.js`: audio maths, no DOM (mixing chunks, choosing stretches, random events, timer).
- `app.js`: `SOUNDS`, `SCENES`, controls. `audio/v4/manifest.json` must list the same sound ids.
- `tools/build_sounds.py`: makes `audio/v4/` from archive.org originals (`--only beach` for one).
- `docs/design/`: decisions and reasons. `CREDITS.md`: must match `SOURCES` in the builder (tested).

## Rules learned the hard way
- **Never loop a file for playback.** iPhone Safari stops, seeks to 0 and restarts: that was the audible
  loop in v3, though the files themselves were seamless. Overlap two elements instead.
- **Do not flatten recordings.** v3 levelled the drops and swells away and it sounded like static.
- iOS ignores `element.volume` and pauses Web Audio on lock. Volume, fades and the timer go in the samples;
  Web Audio only decodes (OfflineAudioContext). The breathing guide's tones are the one exception.
- Both elements must be started inside the tap, or the second one is blocked later.
- WebKit sometimes refuses a blob it plays fine a moment later: `go()` retries. Keep it.
- While paused, a half-played tail still counts: do not load the next pass over it (`quiet()`).
- The same stretch at a fixed interval is a loop by another name: `pickStart` holds back what was heard lately.
- Look for crickets, owls, cars and mic thuds in new recordings (a peep every 2 s is maddening at night).
  `hush_peeps`, `hush_calls`, `tame_low`, `soften_thuds` in the builder take them out.
- Changing audio files: use a new folder (`audio/v5/`) and a new `STORE` name in `player.js`, or phones
  keep the old ones. Only public-domain sources (Public Domain Mark or CC0).

## Look and words
- Amber on true black, no blue light, no bright flashes. Plain, short, calm copy.
- Everything must work one-handed on a phone in the dark: big targets, nothing to confirm.

## Testing sound without ears
- Chrome: route both elements through a ScriptProcessor and save the PCM.
- WebKit: Playwright WebKit with GStreamer plugins and a PulseAudio null sink, record its monitor.
- Compare 0.5 s levels across joins with ordinary moments; look at spectrograms; look for 5 ms dropouts.
