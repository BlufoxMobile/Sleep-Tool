# Real sounds, no loops (v4)

## What was asked
- The sounds should be more realistic, and the sound quality better. This is the main part.
- The loop is always audible: louder at its end, falling off back into its beginning. Make it seamless.
- Three new sounds: a gentle breeze, a walk on the beach, sitting on the dock of the bay.
- Improve at least five things, and publish.

## What was wrong
**The loop.** The v3 files were seamless: rebuilt and measured, the last 30 s and the first 30 s
differ by 0.2 dB (tent) and 0.4 dB (rain). The player was not. `<audio loop>` stops, seeks to zero
and starts again. Recorded from the browser's own output, v3 drops to digital silence at every loop
point: 20 ms in WebKit and 100 ms in Chrome, both on a computer. On an iPhone the restart is long enough
to be heard as the sound falling off and coming back, and WebKit has had reports of it for years (bugs
28748 and 257524).

**The realism.** v3 levelled every recording until each minute matched the next. That also removed what
makes rain sound like rain. Single drops in Summer Rain stood 12 dB above the background where the
original has 16 to 22, and the rain under the thunder was within 2 dB of plain noise.

## Decisions
1. **Do not loop at all.** Two audio elements take turns with an 8 second equal-power crossfade that is
   baked into the samples. One long pre-made file per sound was rejected (hours of audio to download);
   Web Audio looping was rejected (iPhones pause it when the screen locks).
2. **A bed plus events.** Beds of 8 to 11 minutes keep their natural swell because no loop point has to be
   hidden. Thunder, gusts, footsteps, creaks and gulls are single real recordings placed at random,
   and how often is up to the listener.
3. **Choose the next stretch, not just any.** Matched to the end of the last in loudness and brightness,
   held back if heard lately. In simulated nights the joins measure no bigger than ordinary moments.
4. **Public-domain recordings only**, all from radio aporee ::: maps, so the repo can carry them.
5. **Better encoding.** FDK AAC at 192 kbps instead of ffmpeg's AAC at 160: 7 to 12 dB less codec noise
   below 1.5 kHz. Price: about 100 MB in the repo, 13 to 21 MB per sound on first play.
6. **Nothing startling, nothing that ticks.** A cricket every two seconds, a katydid every five, an owl,
   small birds, far cars and thuds on the microphone were found on spectrograms and taken out.
7. Changes apply by themselves; the *Apply changes* button is gone. Timers up to eight hours.
8. The page and the sounds stay on the device after the first play.

## Not doing
- No synthesized sound, no pitch or speed changes, no reverb on beds.
- No accounts, analytics, or server.
- No native app, though that is the only way to guarantee a whole night on every phone.

## Left to check on a real phone
- A full night with the screen locked: joins, battery, calls coming in.
- Personal taste: levels between sounds, how often is "Some".
