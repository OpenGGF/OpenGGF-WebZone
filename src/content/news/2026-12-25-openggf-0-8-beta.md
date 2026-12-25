---
title: "OpenGGF 0.8 is out"
date: 2026-12-25
summary: "Sonic CD joins Sonic 1, 2 and 3 & Knuckles, Boss Rush and Competition racing arrive, and the Mod API is published for the first time. Merry Christmas!"
image: "/news-assets/2026-12-25-openggf-0-8-beta/hero.png"
---

![Four strips of gameplay stacked on top of each other and labelled 1991, 1992, 1993 and 1994: Sonic in Sonic 1's Spring Yard, Sonic 2's Chemical Plant, Sonic CD's Stardust Speedway and Sonic 3's IceCap.](/news-assets/2026-12-25-openggf-0-8-beta/hero.png)

That's the last door! OpenGGF 0.8 is out, it's free, and you can [download it now](https://github.com/OpenGGF/OpenGGF/releases/tag/v0.8.20261225).

*Note: our online race rooms aren't open yet. We'll take this note down when they are. Solo Time Attack and LAN races on desktop work now.*

If you're new here: OpenGGF is one engine that plays the classic Sonic games, rebuilt in Java. You bring your own copies of the games, and it loads the levels, art and music from them. It isn't an emulator, which is why it can do things like widescreen, rewind and putting Knuckles in Sonic 1.

## Sonic CD

This is the big one. Give OpenGGF your USA Sonic CD disc image and it turns up on the shelf next to the others, time travel and all.

It's an early version, so expect rough edges. You'll need the USA release as a CUE sheet with all its tracks, or as a lossless CHD. The [setup guide](https://github.com/OpenGGF/OpenGGF/blob/v0.8.20261225/docs/guide/playing/game-status.md#disc-setup) covers where to put it and what isn't finished yet.

![Sonic racing Metal Sonic through a dark, neon-lit Stardust Speedway in Sonic CD.](/news-assets/2026-12-25-openggf-0-8-beta/sonic-cd.png)

## What else is new

- **Boss Rush:** Fight the bosses back to back, in one game or across all three cartridges. Sonic's full run is 49 fights on a single clock. You can also build your own route.
- **Sonic 2's two-player mode:** Choose 2 PLAYER on the title screen and it's the original split-screen Competition, special stage included.
- **Competition races:** Online Time Attack rooms can now race for real. Everyone starts together, there are no restarts and the first past the post wins. Sonic 3 & Knuckles' five Competition arenas are in too.
- **Heroes mode:** Turn it on in Settings, pick a team, and the triggers (or A and S) swap between your characters in the middle of a level.
- **Blue Spheres:** Own Sonic & Knuckles and Sonic 1? The lock-on game is under Extras.
- **Sonic 3's soundtrack:** Pick the Sonic 3 versions of the title, miniboss and Knuckles themes in Game Setup.
- **Older graphics cards:** Windows and Linux now only need OpenGL 3.3.
- **Languages:** The menus and the mods come in 20 languages. They're machine translated, so if yours reads oddly, please tell us!

Rewind got a lot of attention as well. There were too many cases where rewinding changed what happened next, like a shield disappearing or a platform dropping you, and we fixed a long list of them.

## Mods

0.8 publishes the Mod API for the first time. Until now it was a preview that could change under you. Version 0.8.0 is the first one you can build against and know it'll run for everyone on 0.8.

The Creator Kit has the engine, the API documentation, the handbook and all of our examples in one download. If you made something with the 0.7 preview, [rebuild it with the new kit](https://github.com/OpenGGF/OpenGGF/blob/v0.8.20261225/docs/modding/getting-started.md#updating-an-older-project) first.

Just want to play the mods from this month's doors? Get `OpenGGF-universal-all-mods.jar`, then switch on the ones you want in the Mod Manager. Mica & Talon, our own two characters, come with every build. Switch them on and you can play them in all four games.

## Everything else behind the doors

If you missed a door or two, this is all in there as well:

- **Widescreen**, showing more of the level with nothing stretched.
- **Live rewind**, sound included.
- **Borrowing between games**, like Tails in Sonic 1 or Sonic 3's save screen in Sonic 2.
- **Custom sidekick teams**, in just about any combination.
- **Time Attack**, solo against your ghosts or online with up to 256 racers in a room.
- **Stageplay**, for making short films and cutscenes with the games' characters.

Online racing, Stageplay and the level editor are still experimental.

![A Time Attack race in Sonic 1's Green Hill Zone. Rivals' ghosts in different colours, with their names above them, spread over a ledge beside the player.](/news-assets/2026-12-25-openggf-0-8-beta/time-attack-ghosts.png)

## Which download?

| Download | For |
|---|---|
| `OpenGGF-windows.zip` | Windows |
| `OpenGGF-linux.tar.gz` | Linux |
| `OpenGGF-macos.zip` | Macs with Apple Silicon |
| `OpenGGF-universal.jar` | Intel Macs, and anything else with Java 25 |
| `OpenGGF-universal-all-mods.jar` | The same, with all our mods included |
| `OpenGGF-creator-kit.zip` | Making mods |
| `OpenGGF-android-beta.apk` | Android 10 or later (experimental) |

The Android version is new and experimental. It has all four games, touch controls and our mods (switch them on in Mods), but online racing is desktop only.

Extract it, put your ROMs in the same folder and start it up. If you're coming from 0.7, back up your settings and saves first. [Getting started](https://github.com/OpenGGF/OpenGGF/blob/v0.8.20261225/docs/guide/playing/getting-started.md) walks through the rest.

## Where the games stand

Sonic 1 and Sonic 2 play from start to finish, endings and credits included. Sonic 3 & Knuckles is in beta: most of it plays through to the endings as Sonic, Tails and Knuckles, and we're still testing routes and fixing differences. Sonic CD is new and has the furthest to go.

We aim to match the original games, bugs included, by playing recorded button presses in OpenGGF and comparing it with the real thing frame by frame. Found something that isn't right? Tell us on [Discord](https://openggf.com/discord) or [GitHub](https://github.com/OpenGGF/OpenGGF/issues). The [release notes](https://github.com/OpenGGF/OpenGGF/blob/v0.8.20261225/docs/changelog/v0.8-release-summary.md) and [full changelog](https://github.com/OpenGGF/OpenGGF/blob/v0.8.20261225/CHANGELOG.0.8.md) have the details.

## Thanks

OpenGGF was created by jamesj999 and Raiscan, and it stands on a lot of other people's work: the disassembly maintainers, the authors of Sonic Retro's Physics Guide and wiki, the SMPS and sound-chip researchers, and the BizHawk and Genesis Plus GX developers. [CREDITS.md](https://github.com/OpenGGF/OpenGGF/blob/v0.8.20261225/CREDITS.md) has the full list.

And thank you for opening the doors with us. Merry Christmas!

Join the [OpenGGF Discord](https://openggf.com/discord) for help and project news.

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
