---
title: "Meet OpenGGF, now on 0.7"
date: 2026-12-01
summary: "OpenGGF 0.7 is out now, with Sonic 1, Sonic 2 and Sonic 3 & Knuckles running from your own ROMs on one Java engine."
image: "/news-assets/2026-12-01-advent-what-is-openggf/hero.png"
---

OpenGGF 0.7 is out now. From today we're opening one door a day until 0.8 on 25 December. Door 1 is the fan-made engine we've been building since 2013.

If you've just watched the clip, you've seen all three games in under a minute. Sonic 1 has its spinning special stage and Marble Zone. Sonic 2 has Mystic Cave and the half-pipe special stage, with Tails tagging along. Sonic 3 & Knuckles has Hydrocity water slides and a round of Blue Spheres. The clip ends with a pack of Sonics attacking Robotnik's drill car in Emerald Hill.

OpenGGF runs its own game code in all of those scenes.

![Sonic 1, Sonic 2 and Sonic 3 & Knuckles running side by side in three panels, under the caption "Three games, one engine"](/news-assets/2026-12-01-advent-what-is-openggf/hero.png)

## Not an emulator

A Mega Drive cartridge holds two things: the game's data (levels, art, music) and the game's code, the instructions that make Sonic run, roll and lose all his rings on a spike. An emulator pretends to be the console and runs that code one instruction at a time.

OpenGGF doesn't run or recompile that code. We built a new engine in Java with OpenGL rendering, and recreated how the games behave. AI agents have helped write the engine, including its sound engine, under human supervision. We worked from the fan community's physics guides, from Lua scripts that watch the console's memory while the real game runs, and from the Sonic Retro disassemblies, which turn the original code back into something a person can read. The engine's comments point back to the matching routines, so the code doubles as a record of how these games work.

OpenGGF contains no Sega files. When you start it, it loads the levels, art and music from your own dumps of the cartridges, and recognises each one by its contents, so the file names don't matter.

There is one exception to "not an emulator", and it's sound. The Mega Drive has two sound chips, the YM2612 and the SN76489, and OpenGGF emulates both. Each game also had its own sound program for driving those chips. OpenGGF has its own version of all three, so Green Hill sounds like Green Hill and Hydrocity sounds like Hydrocity.

## Bugs included

OpenGGF should play exactly like the original games, bugs included. If the 1991 cartridge does something odd at a particular pixel on a particular frame, so should we.

To check, we record runs of the original game in the BizHawk emulator. The recording keeps the button presses. For every frame, it also records where Sonic is, how fast he's moving and what angle he's standing at. Our trace tests then feed the same button presses into OpenGGF and compare the two, frame by frame.

Our tests replay the recorded button presses from the same starting conditions. Sonic's position, the sidekick's AI and the random numbers then evolve in the engine. Some tests also use recorded timing to match pauses and schedule already-prepared ROM loading work; they never copy the recorded positions or speeds back into gameplay. The recorded gameplay is there to check against. When the two disagree, we go to the disassembly to find the routine responsible, and fix the engine to match it. We don't tune a number until a test goes green.

Where we change something on purpose, we write it down. The [known discrepancies](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/status/known-discrepancies.md) list is public.

## Why rebuild instead of emulate

Sega wrote each game for one console, one TV picture and one cartridge nobody else would ever touch. Because OpenGGF's code is ours, it can do things the original developers never had to plan for.

In 0.7, all three games run on one engine. Sonic 1, Sonic 2 and Sonic 3 & Knuckles share the same physics, collision, camera, water and sound, and each game adds its own rules on top. In 0.7, you can also use these:

- **Widescreen.** The originals are 320 pixels wide. OpenGGF loads the whole level, so it can show more of it on screen. OpenGGF supports 352 and 400 pixel modes; wider ones are experimental. The accuracy tests still run on the original 320 pixel picture.
- **Live rewind.** Hold a key and gameplay runs backwards, sound included. In 0.7, you have a rewind budget of 10 seconds by default.
- **Games lending each other features.** Cross-game borrowing is experimental. Sonic 2 can give Sonic 1 its spin dash, character art and sound effects. Sonic 3 & Knuckles can lend Sonic 1 and Sonic 2 its save screen. Knuckles in Sonic 2 is built in. It needs your Sonic 2 and Sonic 3 & Knuckles ROMs, and a dump of the lock-on cartridge adds the chip's own art.
- **Mods without ROM hacking.** Changing the original games means patching assembly inside the ROM. An OpenGGF mod is ordinary Java code. It carries only its own code and loads art and music from the player's ROM, so it can be shared without sharing Sega's files. The mod framework is a preview in 0.7, with an unpublished Mod API. 0.8 publishes the Mod API on 25 December.

The clip ends on one of these extras. Sonic 2 and Sonic 3 & Knuckles have one CPU sidekick. In 0.7, expanded teams are experimental. OpenGGF takes a comma-separated list, and each sidekick follows the one in front:

```yaml
characters:
  main: "sonic"
  sidekick: "tails,knuckles,sonic,sonic"
```

Put `sonic` in the list and you get a clone of the player. Put it in enough times and you get the scene at the end of the clip.

![A crowd of Sonics in Emerald Hill, crowding around Robotnik's drill car during the first Sonic 2 boss](/news-assets/2026-12-01-advent-what-is-openggf/sidekick-crowd.png)

It started as a daft idea in March: Sonic and Sonic in Sonic 2. The next day there were 21 Sonics and a Tails in Angel Island, and the performance monitor showed barely any hit. It's a novelty, not something any official game did, and it's listed as an intentional difference.

## Where each game stands in 0.7

**Sonic the Hedgehog** plays from start to finish: all the zones and bosses, the special stages, the ending and the credits.

**Sonic the Hedgehog 2** plays from start to finish too, from Emerald Hill to the Death Egg, with the special stages, Super Sonic, the ending and the credits. Two-player competition mode isn't in yet.

**Sonic 3 & Knuckles** is in beta. Most of it plays as Sonic, Tails and Knuckles through to the endings, with Blue Spheres, all three bonus stages and the save screen. We're still testing every route and fixing differences from the original. A complete, checked run for each character and the full-run trace checks are goals for 0.8.

Playable doesn't mean identical everywhere. The [game status guide](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/guide/playing/game-status.md) lists the gaps we know about, game by game.

## How the calendar works

Each day until 25 December has a short clip and a post about one part of OpenGGF. Some doors get a longer write-up like this one.

The features described here are in 0.7 now. OpenGGF is free and open source under GPL-3.0-only, for Windows, macOS and Linux. The current release has native packages for Windows and Linux; on Macs, use the JAR with Java 25. The code is on [GitHub](https://github.com/OpenGGF/OpenGGF). The [development timeline](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/project/development-timeline.md) records earlier builds and their bugs, and the longer advent posts go up on [openggf.com](https://openggf.com/).

GGF stands for Gotta Go Fast.

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
