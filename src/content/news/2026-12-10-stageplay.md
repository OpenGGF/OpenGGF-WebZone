---
title: "Stageplay: making short films with the games' own physics"
date: 2026-12-10
summary: "Stageplay, new and experimental in OpenGGF 0.7, directs short films with Sonic's cast on the games' own physics, as the Motobug film Day Off shows."
image: "/news-assets/2026-12-10-stageplay/hero.png"
---

Today's clip directs Sonic through four takes in Green Hill: the game's own physics, a planned route, a Motobug with lines, and Knuckles cast in from Sonic 3 & Knuckles. The rest of this post follows *Day Off*, a 75-second film about the first badnik Sonic ever met. A Sonic 1 Motobug has patrolled the same Green Hill ledge for thirty-five years, and it takes a day off in Sonic 2's Emerald Hill. Tails looks at it and asks: "Wait... aren't you from Sonic 1?" The Motobug says: "Long drive."

Both films use Stageplay, OpenGGF's tool for directing short films and cutscenes with the games' characters. Stageplay shipped in 0.7 and is experimental.

![The Sonic 1 Motobug on its Green Hill ledge, its line "Thirty-five years" typing out in a grey-framed speech panel.](/news-assets/2026-12-10-stageplay/hero.png)

## Directing the cast

You cast Sonic, Tails, Knuckles and the games' own objects, put them in a level and give them directions. Stageplay runs their actions under the game's physics.

A player character is usually a **Puppet**. Its actions use button presses: *move to* a point, *jump* with a 14-frame hold, *wait* until grounded, *look up*, *crouch*, *glide to*. The actions never set the character's position directly. Ask Sonic to run to a point past a loop, and he runs round it under Sonic 1's physics. If a wall or a gap is in the way, he stops or falls, as he would with a controller. For exact placement, you can make a character a **Poser** and set its position and pose by hand at chosen frames.

**Plan route** tries button presses under the game's real physics until the player reaches a destination. It checks the result by playing it back from the start of the shot.

Objects get three modes. **Free** runs the object's own game behaviour: a Free Motobug patrols the way it does in Sonic 1. **Puppet** freezes it so you can slide it around. **Pose** places it, and its sprite frame, exactly at each key. An object can switch modes during a shot. In *Day Off*, the Motobug switches from its own patrol behaviour to directed movement.

A film has shots, and each shot takes place in one level from Sonic 1, Sonic 2 or Sonic 3 & Knuckles. Stageplay starts a fresh copy of the level for each shot. Changes in one shot do not affect the next. *Day Off* uses Green Hill, Emerald Hill and Angel Island as its sets.

You can direct in the editor built into the engine, in the desktop [OpenGGF Editor](https://github.com/OpenGGF/OpenGGF-Editor), or as a text screenplay. All three read and write the same scene file.

## What a scene looks like

A screenplay is JSON, written shot by shot. Here is a shortened version of *Day Off*'s Emerald Hill shot from [the screenplay in the repository](https://github.com/OpenGGF/OpenGGF/blob/develop/examples/stageplay-demo/day-off/day-off.screenplay.json). It omits the camera, captions, world commands, panel positions and the Motobug's 54 driving keys:

```json
{
  "id": "ehz",
  "durationFrames": 700,
  "set": {"gameId": "s2", "zone": 0, "act": 0},
  "transition": {"kind": "WIPE_RIGHT", "durationFrames": 24},
  "actors": {
    "tails": [{"frame": 0, "x": 290, "y": 650, "facing": "LEFT"}]
  },
  "actions": {
    "tails": [
      {"frame": 548, "kind": "JUMP", "holdFrames": 14},
      {"frame": 549, "kind": "WAIT", "condition": "GROUNDED", "timeoutFrames": 90},
      {"frame": 550, "kind": "FACE_RIGHT"}
    ]
  },
  "dialogue": [
    {"startFrame": 215, "endFrame": 345, "speakerActor": "tails",
     "text": "Wait... aren't you from Sonic 1?", "skinId": "tails", "typerId": "tails"},
    {"startFrame": 355, "endFrame": 460, "speakerActor": "moto",
     "text": "Long drive.", "skinId": "moto", "typerId": "moto"}
  ],
  "audio": [{"frame": 8, "kind": "ROM_MUSIC", "gameId": "s2", "soundId": 130}]
}
```

Frames run at 60 per second. The set is Sonic 2, zone 0, act 0, which is Emerald Hill Act 1. Tails starts facing left toward the arriving Motobug. After it answers him, he jumps, waits until he lands, then taps right to watch it go. The `WAIT` holds back the turn until Tails lands or its 90-frame timeout expires.

The scene file contains no ROM data. The games' levels, art and music come from the ROMs you supply. Scenes can also refer to custom panel images and recordings. Stageplay synthesises speaker blips.

![In Sonic 2's Emerald Hill, the Sonic 1 Motobug faces Tails, its panel typing "Long dri" with a pointer aimed at it.](/news-assets/2026-12-10-stageplay/long-drive.png)

## Dialogue, voices, camera and music

Dialogue lines name a speaker. The panel shows the speaker's name, points at them and types the text out. A typer controls how fast the letters appear. The Motobug's typer uses 3 frames a letter with a 14-frame pause after punctuation, which suits a tired badnik. Sonic's typer uses one frame a letter. For lines that need performance, `revealFrames` times every letter by hand. *Day Off* uses those timings for "Patrol... turn. Patrol..." to match the Motobug's patrol.

Every speaker also has a voice made of short blips as the text appears. Stageplay generates each blip with a few register writes to a synthesised SN76489, the PSG sound chip in the Mega Drive. A blip has a tone, a pitch and a length rather than a recorded sample. Sonic speaks in *Soft Cool*, Tails in *Workshop*, Knuckles in *Red Rattle* and the Motobug in *Patrol Buzz*. There are fifteen presets, and you can change every setting.

The camera has its own keys, with holds, linear or smooth moves, zoom and following. In the first shot its smooth move reaches 2× zoom at frame 439, just before the Motobug's "...".

Audio cues play ROM music and sound effects using each game's own sound numbers. They can also play your own recordings. In the excerpt above, `130` is `$82`, Sonic 2's number for the Emerald Hill theme. A `MUSIC_STOP` cue can silence the level, as the first shot does when the Motobug stops.

## From scene to film

Export renders the film in a separate process, so you can keep working. The exporter writes lossless MKV files with FFV1 video at 60 frames per second and FLAC audio. Route lines, editor panels and gameplay overlays never appear in them. *Day Off* is 480×270 and was rendered at `--scale 4`, giving 1920×1080.

The terminal tools can compile a screenplay and simulate or render the scene. To render the saved *Day Off* scene:

```bash
python3 tools/stageplay/stageplay.py render \
  --scene examples/stageplay-demo/day-off/day-off.stageplay \
  --out /your/films/day-off.mkv --scale 4 \
  --s1-rom /path/to/sonic1.gen --s2-rom /path/to/sonic2.gen --s3k-rom /path/to/s3k.gen
```

`simulate` plays the scene under the game's physics and writes one line of state per frame, so you can check that Sonic arrived before rendering. A mod can also play a scene as an in-game cutscene through the mod framework preview. Its Mod API is unpublished.

## Making the film

*Day Off* is six shots and 4,498 frames, across Sonic 1's Green Hill, Sonic 2's Emerald Hill and Sonic 3 & Knuckles' Angel Island. Its screenplay and the four small PNG frames for its speech panels are in [`examples/stageplay-demo/day-off/`](https://github.com/OpenGGF/OpenGGF/tree/develop/examples/stageplay-demo/day-off), and the guide walks through it [shot by shot](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/guide/creating/stageplay-day-off.md).

**The patrol.** The Motobug is Sonic 1's object 64 (`$40`). It starts the first shot Free, so its patrol back and forth is the game's own. At frame 327, while it pauses at the edge of its patrol, a single key switches it to Puppet. From then on it never turns back. The author chose a frame during the pause because freezing the Motobug mid-drive would also freeze its exhaust puff in the air.

**The loop.** Sonic's run round the Green Hill loop is a planned route. The author used the editor's position picker to choose a destination past the loop. A walk failed with *needs Run*, so the author planned the route again with Run speed, a hard stop and Left facing. The committed film keeps that route as `MOVE_TO`, `STOP` and `FACE_LEFT` actions; newly applied routes now save the checked button presses as input rows. The skid and the turn are Sonic 1's own. The Motobug follows in Pose, with driving stretches keyed every 8 frames, cycling its sprite frames 0, 1, 0, 2. It passes behind the loop's front pillar, because directed objects keep the level's own drawing order.

![Sonic stands in front of the Green Hill loop, facing the Motobug, which is half-hidden by a bush and says "Day off."](/news-assets/2026-12-10-stageplay/loop.png)

**Emerald Hill and Angel Island.** A 24-frame wipe changes the set to Sonic 2. The Motobug's Pose keys follow the slope, with heights from Stageplay's `ground` command, which finds floors. In Angel Island, Knuckles arrives with his real glide. His actions are a 16-frame jump, `GLIDE_TO` a point beside the Motobug, then a release, a wait until grounded and a stop.

**Checked three ways.** The making-of guide records three comparisons. The film exported from the editor matched the terminal's render frame for frame. The screenplay round trip was byte-identical. Both editors produced the identical scene from the same route request.

## Experimental, and what that means

Stageplay is experimental in 0.7 and still changing. Its screenplay and scene formats are not frozen or published. The loader accepts only the current version and does not convert older files. Sonic 3 & Knuckles support is in beta. Today, players can be Sonic from all three games, Tails from Sonic 2 and Sonic 3 & Knuckles, and Knuckles from Sonic 3 & Knuckles. The route planner plans one destination at a time from the start of a shot, and can run out of search time without proving a place unreachable. Branching dialogue, lip sync and shared editing are not supported.

In *Day Off*, every player move is a Puppet action or a planned route. Those actions and routes control the players' motion. The author poses the Motobug's driving by hand.

The guide starts at [docs/guide/creating/stageplay.md](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/guide/creating/stageplay.md), with a ten-second first film in Green Hill if you want to try one. More at [openggf.com](https://openggf.com/).

Join the [OpenGGF Discord](https://openggf.com/discord) for help and project news.

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
