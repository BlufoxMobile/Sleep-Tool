# Audio credits

Every sound in `audio/v4/` is made from real field recordings in the **public
domain** (Public Domain Mark 1.0). No credit is legally required. It is given
here because these people went out to listen and shared what they heard,
through the [radio aporee ::: maps](https://aporee.org/maps/) project on the
Internet Archive.

## Rain on Tent

| Recording | By | Used for |
|---|---|---|
| [Rain on the tent, Ackerman Campground, California, USA](https://archive.org/details/aporee_70996_82798) (Zoom H1, 2017) | Virgile Loiseau | recording |
| [Nighttime rain and thunder inside a tent, Buis-les-Baronnies, France](https://archive.org/details/aporee_70516_82220) (Sennheiser AMBEO, 2023) | Jillis Molenaar | recording |

## Summer Rain

| Recording | By | Used for |
|---|---|---|
| [Rain in the forest, Pačkėnai, Lithuania](https://archive.org/details/aporee_47589_54069) (2020) | alas23/sala | recording |
| [Rain on leaves, Sirutėnai, Lithuania](https://archive.org/details/aporee_66409_76780) (2025) | alas23/sala | recording |

## Distant Thunder

| Recording | By | Used for |
|---|---|---|
| [Light rain at night, Serrinha do Alambari, Brazil](https://archive.org/details/aporee_54335_62155) (Schoeps, 2021) | Félix Blume | the rain |
| [Rain and thunder during the night, Rio Acima, Brazil](https://archive.org/details/aporee_42979_49032) (Schoeps, 2018) | Félix Blume | 17 thunder rolls |

## Gentle Breeze

| Recording | By | Used for |
|---|---|---|
| [Wind amongst trees, Utena County, Lithuania](https://archive.org/details/aporee_69912_81409) (2025) | alas23/sala | recording, gusts |
| [Wind noise in the trees, Sergiev Posad, Russia](https://archive.org/details/aporee_53576_61231) (Zoom H2n, 2021) | Alex K | recording, gusts |
| [Gushing in the trees, Kawcze, Poland](https://archive.org/details/aporee_66227_76571) (Roland R-07, 2024) | maciej janasik | recording |
| [Wind in trees, Derwentwater, UK](https://archive.org/details/aporee_64964_75029) (DPA 4060, 2024) | Justin Bennett | recording, gusts |
| [Wind in Trnovo forest, Slovenia](https://archive.org/details/aporee_59135_67863) (LOM Uši Pro, 2023) | Bojan Marusic | the forest behind it |
| [Wind in the leaves, Traouïero valley, Trégastel, France](https://archive.org/details/aporee_45007_51137) (Sennheiser MKH 8040, 2019) | Yponomeutaneko ! | gusts |

## Beach Walk

| Recording | By | Used for |
|---|---|---|
| [Diani Beach at sunrise, Kenya](https://archive.org/details/aporee_63610_73220) (Zoom H4n Pro, 2024) | Michał Dymny | recording |
| [Waves at evening, empty beach, Antalya, Turkey](https://archive.org/details/aporee_70563_82274) (binaural, DPA 4560, 2025) | Piotrek Zyla | recording |
| [Sea waves from a distance, Dąbki, Poland](https://archive.org/details/aporee_64627_74584) (Sennheiser MKH 8020, 2024) | Piotrek Zyla | the far surf behind it |
| [Neiva River: crossing at low tide, Portugal](https://archive.org/details/aporee_69458_80861) (Tascam DR-05, 2025) | Tiago CarvE | footsteps |

## Dock of the Bay

| Recording | By | Used for |
|---|---|---|
| [Waves under the jetty, Oceanhamnen, Helsingborg, Sweden](https://archive.org/details/aporee_63004_72471) (Zoom H6, 2024) | nielsen.jesp | recording |
| [Ressac de l'eau, Sète, France](https://archive.org/details/aporee_65316_75435) (2023) | xenoportique | recording |
| [Waves on the Tagus, Sacavém, Portugal](https://archive.org/details/aporee_49381_56285) (Zoom H5, 2020) | Carlos Santos | recording |
| [Troulos Bay, Skiathos, Greece](https://archive.org/details/aporee_57171_65436) (Tascam DR-40X, 2022) | johnmagner | recording |
| [Central Beach, Varna, Bulgaria](https://archive.org/details/aporee_57127_65374) (Zoom H6, 2021) | Militsa Tekelieva | recording |
| [Calm waves, Gdańsk, Poland](https://archive.org/details/aporee_54710_62568) (Sennheiser MKH 8020, 2021) | Piotrek Zyla | the bay behind it |
| [Boats creaking, Alicante marina, Spain](https://archive.org/details/aporee_53018_60587) (binaural, 2016) | Piotrek Zyla | creaks |
| [Creaking jetty, Tromsø, Norway](https://archive.org/details/aporee_64136_73985) (2024) | anguscarlyle | creaks |
| [Plage de Cap Blanc-Nez, France](https://archive.org/details/aporee_60138_69074) (Schoeps CCM4, 2023) | Jean-François Cavro | gulls |
| [Calm water and boat masts, Larmor-Baden, France](https://archive.org/details/aporee_54165_61920) (2021) | Aurélien Lebourg | gulls |

## What was done to them

All of it is in `tools/build_sounds.py`, with the exact seconds used and every
setting; the measured results are in `audio/v4/processing-report.json`.

- Pitch and speed are never changed. Footsteps are set a little further apart
  than they were walked, in the order they were walked.
- Taken out or held down: cars, a boat engine, mains hum, a cricket every two
  seconds, a katydid every five, an owl, small birds, thuds on the microphone.
- Slow drift in level is held within a few dB and pieces of one sound are matched
  in tone. The rise and fall of wind and waves, and the single drops, are kept.
- Only the few loudest peaks are softened, so nothing startles.
- 32 kHz stereo, AAC-LC at 192 kbps (events 80 to 128 kbps).

## Why not Splice, Pixabay or stock libraries?

Most license samples for use *inside* a production and prohibit handing out the
audio files themselves, which is what a public repo does. Public-domain
recordings carry no such restriction.
