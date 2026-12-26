# Night Sounds

A static, privacy-minded sound mixer for falling asleep: six real field recordings,
presets, saved mixes, a sleep timer, a sleep screen that fades the page to near-black
10 seconds after sound starts, and an optional breathing guide. Amber on black, no
blue light. No account, no analytics, no build step.

## The sounds

| Sound | What you hear | How often things happen |
|---|---|---|
| Rain on Tent | rain on canvas, from inside | |
| Summer Rain | drizzle through forest leaves | |
| Distant Thunder | light night rain, 17 far-off rolls | Thunder: Rare, Some, Often |
| Gentle Breeze | wind coming and going in trees | Gusts: Off, Some, More |
| Beach Walk | easy surf, steps in wet sand and shallows | Footsteps: Off, Some, More |
| Dock of the Bay | small water under a jetty, boats, a few gulls | Creaks and gulls: Off, Some, More |

Each sound is a **bed** (8 to 11 minutes of field recording) plus, for four of them,
**events**: single real sounds (one thunder roll, one stretch of footsteps, one creak)
dropped in at random moments. All recordings are public domain; see `CREDITS.md`.

`python3 tools/build_sounds.py` makes everything in `audio/v4/` from the originals: it
downloads them from the Internet Archive, checks their MD5, cleans and matches them, cuts
each bed into 30 second chunks and encodes them (needs ffmpeg with soxr, fdkaac, numpy and
scipy, and about 3 GB of space; `--only beach,dock` for some of them). `manifest.json` is what
the player reads, `processing-report.json` is what was measured. The natural rise and fall
and the single drops are kept on purpose: version 3 levelled them away and sounded like static.

## Why it never loops

iPhone Safari cannot loop an audio file cleanly. At the end it stops, goes back to zero and
starts again, and you hear the sound drop out and come back. So nothing here is looped:

1. The player renders a **pass** of 2.5 to 4 minutes (the first two are shorter, so it starts
   fast): one stretch of each bed, with new random events, mixed into a WAV in the page.
2. Its first and last 8 seconds are faded in the samples themselves.
3. Two `<audio>` elements take turns. The next pass starts while the last one is fading, so
   the two together stay level and neither ever reaches its end.
4. The next stretch is picked to match the end of the last in loudness and brightness, and not
   to be one that was heard lately (`pickStart` in `audio-core.js`).

If a new pass is late, the last one is carried on through the same crossfade. If the browser
refuses a file, it is asked again. Volumes, crossfades and the timer's fade are all in the
samples, because iOS ignores volume set by a page. Plain audio elements keep playing with the
screen locked; Web Audio does not, so it is only used to decode.

Changes while playing (a sound, a volume, a preset, the timer) come in by themselves.

## Timer, phones, offline

The sleep timer runs from 15 minutes to 8 hours and fades out slowly (3 minutes for the
shortest, 5 for the rest). It counts time listened, so pausing holds it.

Playing a sound for the first time downloads 13 to 21 MB. After that the files and the page
stay on the device (Cache Storage, `sw.js`) and work without a connection. Safari clears
them after about a week without a visit; the next visit downloads them again.

Keep the tab open. Calls, low-power mode and memory pressure can still stop playback.

## Breathing guide

**Calm me now**, at the top of the page, starts a guided calm session with one tap:
a short count-in, about two minutes of cyclic physiological sighs (in through the
nose, a short top-up, then a long slow breath out), then slow 4-in / 6-out breathing.
There are no breath holds. When it finishes (or anytime) you can choose a 5-4-3-2-1
grounding walkthrough or keep breathing. Soft rising and falling tones generated with
Web Audio mark each in- and out-breath so you can keep your eyes closed; they play on
their own audio context on top of your sounds and never pause or change them.
**Take a breath** offers practice rhythms: Gentle 4/6, the physiological sigh, and Box
and 4-7-8 (marked for practice when you're already calm). The screen stays awake during
a session where the browser supports Wake Lock. Cue on/off, cue volume and the last
pattern are remembered on this device. It is a calming aid, not medical care: if
something feels different from your usual panic, call 911. Code: `breathe.js`,
`breathe.css`; the timing model is covered by `tests/breathe.test.cjs`.

## Sleep screen

About 10 seconds after sound starts with no interaction, the page fades to near-black,
leaving only the sound name, the timer and a Stop button. Tap anywhere to wake it.
The starfield pauses while it's dark. Code: `sleep-screen.js`, `starfield.js`.

## Files

`index.html` markup, `styles.css` design, `app.js` controls, `player.js` playback,
`audio-core.js` audio maths without a browser, `sw.js` offline page, `breathe.js` and
`breathe.css` breathing guide, `sleep-screen.js`, `starfield.js`, `audio/v4/` recordings,
`tools/build_sounds.py` how they are made, `docs/design/` why things are the way they are.

## Run and check

```sh
python3 -m http.server 8000      # then open http://localhost:8000
node --test tests/*.test.cjs
```

GitHub Pages builds the live site from the branch `improve/night-sanctuary`, so a release is
`git push origin main main:improve/night-sanctuary`.

- `tests/audio-core.test.cjs`: chunks rejoin sample for sample, fades add up, events, timer.
- `tests/player.test.cjs`: whole nights in seconds with pretend audio elements, including late
  timers, refused files, failed renders, pauses in the middle of a join and phone calls.
- `tests/audio-assets.test.cjs`: files, levels and credits; eight-hour nights never settle into
  a pattern; real files joined by the app's own mixer (needs ffmpeg).

Checked in Chrome and WebKit on a computer by recording what comes out of the browser. How a
particular iPhone treats a locked screen for a whole night can only be checked on that phone.
