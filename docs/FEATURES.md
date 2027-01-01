# Feature tour

The [home page highlights](../src/components/SectionFeatures.astro) and
[feature tour](../src/pages/features.astro) share the same clips and posters.
The [film list](../src/lib/films.ts) also supplies the matching YouTube links
on the original news articles. The IDs come from the campaign's
`content/youtube.toml`. The links open the published films without loading
a third-party player on the site.

Play streams the original file. A jump to a later chapter can arrive before
the browser knows which parts of a film it can seek to. In that case the
[player](../src/scripts/feature-player.ts) requests the first byte. A 206
response lets it seek normally. If Pages returns the whole film with status
200, it uses that response as a seekable local copy. This first jump waits
for the file. Visitors can cancel or change chapters during the download.
The browser check exercises both responses.

## When the engine changes

Check the released build and the [player guide](../src/content/docs/guide/features.md)
before changing the claims. Update the [home page copy](../src/lib/features.ts),
the tour and [FAQ](../src/data/faq.yaml) together. The list of games comes
from the same release data as the title cards.

- Rewind works in normal play in all four games. Sonic 2 split-screen
  Competition disables it. The three scenes show the cartridge games. The
  separate Sonic CD reel shows time travel and a special stage.
- The [0.8 Boss Rush route table](https://github.com/OpenGGF/OpenGGF/blob/v0.8.20261231/bossrush/boss-rush/README.md)
  counts 7, 11 and 31 fights for Sonic. It covers the three cartridges.
  Keep Sonic CD marked unconfirmed until a released build supports it.

## Updating a clip

Put the MP4 and its matching WebP poster under
[`src/assets/media/features/`](../src/assets/media/features/). Use the
same basename for both. Set the title, short visual description, duration
and scene start times in [feature-clips.ts](../src/lib/feature-clips.ts).
Keep the poster and movie at the same aspect ratio. Imported assets get
a new URL when the file changes. Each file must stay under the Pages
limit of 25 MiB.

The web excerpts have no audio track. They run at 60 fps with H.264,
4:2:0 colour, BT.709, a two-second maximum keyframe interval and the MP4
index at the front. For a clean, native-resolution take, the starting point
for an export is

```sh
ffmpeg -i take.mkv -an -map_metadata -1 \
  -vf 'scale=iw*2:ih*2:flags=neighbor:out_color_matrix=bt709,setsar=1' \
  -c:v libx264 -preset slow -crf 23 -maxrate 2700k -bufsize 2500k \
  -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
  -g 120 -movflags +faststart clip.mp4
```

For chapter jumps, also pass `-force_key_frames` with the comma-separated
start times in seconds. Use lossless WebP for frames from pixel captures.
Keep the existing scale for the 640 × 448 split screen and downsample
the two 16:9 campaign edits to 960 × 540.

### Source takes

Frame ranges include the first frame and stop before the last. The campaign
and capture archives are only needed to replace footage. No build step reads them.

| Clip | Source from the project archives | Poster |
| --- | --- | --- |
| Rewind | Door 4, `fbz-cold-a` frames 15–285, `s2-htz2-take` 240–630, `s1-ghz3-take` 30–330. Jumps at 0, 4.5 and 11 seconds. | Flying Battery frame 112 |
| Boss Rush | Door 15 v2, `320x224-clean.mkv`, complete three-fight run. Jumps at 0, 18 and 48 seconds include the changes of game. | 5.1 s, with 50.3 s for the title banner |
| Borrowing | `don-s1-knuckles/clip.mkv`, first 5 s | 2.2 s |
| Sidekicks | Door 5, `antics-fbz-run` frames 20–290 | Frame 95 |
| Heroes | Door 12 16:9 master, frames 0–175 and 335–820 | 1.2 s into the excerpt |
| Competition | `s2-competition/highlights/v2/frames/open-loops`, all 300 frames | Frame 88 |
| Time Attack | `ta-level/clip-w400.mkv`, 4.2–13.2 s. The 26 other racers replay recorded inputs. | 8.85 s |
| Mica & Talon | `mt-carry-swoop/clip.mkv`, first 5.5 s | 2.8 s |
| Stageplay | `sp-promo-a/captures/v2/t10-preview.mkv`, 15.5–27.5 s | 16.36 s |
| Trace comparison | Door 2 16:9 master, 8.25–20.25 s | 1.2 s into the excerpt |

Sonic CD reuses the existing [title card reel](../src/lib/media.ts).
The four width comparisons use frame 66 from each `wide2-<width>/clip.mkv`
at native size. The control keeps the same scale when you switch views.

Mod covers are the campaign's 16:9 thumbnails resized to 576 × 324 WebP,
quality 84. The selected variants are 08a, 09a, 11b, 13a, 16a, 18a, 19a,
20b, 21b, 22a, 23b and 24b.

## Check the result

Run `npm test` and `npm run build` in that order. The tests build multiple
release previews into the same directory. The final build restores the
current release and the search index.

For a browser check, run `node scripts/check-feature-tour.mjs` on a built
0.8 or later site. Set `CHROMIUM` if your H.264-capable Chromium is somewhere
other than `/usr/bin/chromium`. The check starts a local Astro preview on a
free loopback port and closes it when finished. It checks playback, seeking,
keyboard focus, screen widths, narrow navigation and the no-JavaScript fallback.
