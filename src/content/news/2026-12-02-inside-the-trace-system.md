---
title: "Inside the trace system: checking OpenGGF against the original game, frame by frame"
date: 2026-12-02
summary: "How we record the original game in an emulator, feed OpenGGF the same controller input, and compare the two every frame, with Doomsday Zone's 10,058 frames as the worked example."
image: "/news-assets/2026-12-02-inside-the-trace-system/hero.png"
---

Today's clip is Doomsday Zone, played twice. On the left is the original Sonic 3 & Knuckles running in the BizHawk emulator. On the right is OpenGGF. Both get exactly the same controller input. Over the 10,058 frames of that run, Sonic's position and the camera match exactly, through the asteroid field and both phases of the final boss, up to the ending request.

![Two side-by-side panels of Hyper Sonic flying beside the Doomsday Zone final boss. The left panel is the original game in BizHawk, the right is OpenGGF. Rings and time match; score and lives differ.](/news-assets/2026-12-02-inside-the-trace-system/hero.png)

[Watch the 33-second Door 2 clip on YouTube](https://youtu.be/RJNYfgkgjxQ). The check behind it runs for the whole fight. Once gameplay is running, the physics and object-state recordings are used only to compare the two games frame by frame, never to feed values into OpenGGF. The trace system is in use in 0.7, released on 5 November 2026.

## Not an emulator, so we test against one

OpenGGF doesn't run the game's 68000 code. It rebuilds the games' logic from the ground up and reads levels, art and music from your own ROM. It emulates sound by synthesising the Mega Drive's sound chips.

![Three Sonic cartridges send art, sound, music and level data into OpenGGF.](/news-assets/2026-12-02-inside-the-trace-system/cartridge-pipeline.webp)

*The cartridges provide the data. OpenGGF supplies the engine that runs it.*

How do you check that the Java code makes Sonic jump exactly as high and the boss fire on the same frame? Watching a run isn't enough. A one-frame error can decide whether a badnik bounce lands or a missile hits.

So we run the original game in an emulator, record what it does, and compare. The reference is the original ROM in BizHawk, not real hardware. In the clip, BizHawk's colours come out slightly darker than OpenGGF's.

## Step one: a movie of the original game

BizHawk can record a play session as a movie file, a BK2, which is essentially the controller input for every frame. Play it back and the emulator reproduces the session exactly.

The repository holds long BK2 playthroughs for each game: Sonic 1 with Sonic, Sonic 2 with Sonic and Tails, and Sonic 3 & Knuckles with Sonic and Tails, Knuckles alone and Tails alone. The Doomsday run comes from the Sonic and Tails movie, which goes from Angel Island all the way to the end. Doomsday doesn't start until movie frame 514,214, well over two hours in. The save in that movie holds all seven Super Emeralds, which is why the clip shows Hyper Sonic.

## Step two: the recorder

A movie only holds input. To compare, we also need the game's state on every frame. That's the job of [TraceChaser](https://github.com/OpenGGF/TraceChaser), our recording toolkit, which OpenGGF pins as a submodule.

Its main recorder drives BizHawk 2.11's Genesis Plus GX core directly, without a window. It plays the BK2 and, after each frame, reads the original game's RAM and writes a row. For Sonic 3 & Knuckles a level trace row has 42 columns. Here are the first two rows of the Doomsday trace, trimmed to the first eleven columns:

```
frame,input,camera_x,camera_y,rings,gameplay_frame_counter,vblank_counter,lag_counter,player_present,player_x,player_y,...
0000,0000,0002,00A0,0000,0001,D1EA,0000,1,FFE6,00C0,...
0001,0000,0003,00A0,0000,0002,D1EB,0000,1,FFEB,00C0,...
```

Everything is hex, as in the disassemblies. The rest of the row holds speeds, sub-pixel position, angle, airborne and rolling flags, Sonic's routine and status byte, his animation and sprite frame, and the same again for the sidekick. A second file logs events: objects appearing in slots, object state, Tails' CPU state and more. For Doomsday that file holds 380,040 events.

Every trace uses one format, trace schema 5. A small metadata file records which ROM, which BK2, which emulator core and where in the movie the trace starts.

## Step three: replay and compare

Then OpenGGF runs headless, with no window and no emulator. It loads the same level and reads the same BK2, one frame of input at a time. After each frame the test compares OpenGGF's state with the recorded row.

The default is exact. Any numeric mismatch counts as an error, whether in position, speed, camera or rings. A test can opt into tolerances, but it has to do so explicitly and justify it.

![The original game and OpenGGF show the same ring count in enlarged counters above the two Doomsday runs.](/news-assets/2026-12-02-inside-the-trace-system/synced-ring-loss.webp)

*One example you can see: the ring counters drop together on the same frame.*

When a trace fails, the report names the first frame and field that disagree. Here is a real one, from a Launch Base Zone trace in August:

```
Totals: 4592 errors, 0 warnings.
First error: frame 411 -- y_speed mismatch (expected=0x0000, actual=-0100)
```

"Expected" is the original game; "actual" is OpenGGF. Only the first error matters at first. Later mismatches can follow from that first error. The report can also show a window around the divergence, ROM and engine side by side.

## Why the engine doesn't get the answers

Once gameplay is running, the tests use per-frame physics and object-state rows only for comparison. They never give the engine recorded positions, speeds, rings or object states to "catch up". If the tests supplied those values mid-run, they could pass while the gameplay code was wrong.

There is one named exception, at the start of a standalone segment. A long recorded run is split into segments, and a segment tested on its own has to start with the state the original game carried in from the previous one, such as the ring count, the emeralds and a shield. OpenGGF imports that carried state once, at segment entry, through a single mechanism, much as the game restores its own state from a checkpoint. Nothing is written into gameplay after that. When the segments play as one connected chain, the import isn't used: each segment continues from the engine's own state at the end of the last. The [carried-state design](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-11-03-segment-carried-run-state.md) lists what may be imported and where each value comes from.

The same rule applies to fixes. A fix has to model what the ROM actually does, and we explain it with the disassembly. We can't make a fix depend on a particular trace, route or frame number, or tune a number just to make a test pass.

Dedicated timing streams have narrow scheduling authority. On a Mega Drive, decompressing art takes real CPU time, and OpenGGF deliberately doesn't simulate CPU cycles. So a trace can carry a separate timing stream that says, in effect, "the piece of loading work you already queued finished on this frame". The timing checks require a match on work kind, order, fingerprint and service boundary against ROM work the engine has prepared independently. Timing may also select an existing lag loop. For a prepared initialization phase, it may hold or resume the phase and select matched interrupt service. It cannot create work or supply gameplay values. The [hardware-timing contract](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-07-27-cross-game-hardware-timing-trace-contract.md) sets out exactly what it may and may not do.

## What Doomsday took

Doomsday went from an empty level to an exact route match in one day. On 17 September, before the work began, Sonic and Tails loaded into an empty sky in OpenGGF, stood on nothing, fell and died at frame 196. By the end of that day, the [Doomsday route test](https://github.com/OpenGGF/OpenGGF/blob/develop/src/test/java/com/openggf/tests/TestS3kDdzColdRoutes.java) matched the original on every frame.

The work included these fixes:

- OpenGGF released Sonic from his transformation after a fixed 30 frames. The ROM releases him when the Super palette cycle finishes. In Doomsday that is 26 frames after the transformation starts. Fixing it changed transformations for every S3K character ([6145ccce3](https://github.com/OpenGGF/OpenGGF/commit/6145ccce3)).
- When an asteroid split, its children ran a frame too soon. In the original game, a deleted object keeps its slot for one more frame.
- At frame 4,179 the boss's turrets fired in the wrong directions. Their aim reads the low bits of the game's interrupt counter. The native counter reads 512,489 at Doomsday entry. A test that starts at Doomsday has a different value. The route test declares the inherited counter value and camera X fraction `$2700` in its setup. Both come from observations of the original game at Doomsday entry. Neither comes from the per-frame rows.
- The boss fight wraps the level around. The ROM moves its object-loading cursors without loading anything, then loads right to left. Modelling that load order and reading the camera position at the same point in the frame as the ROM resolved the remaining mismatches ([42653d028](https://github.com/OpenGGF/OpenGGF/commit/42653d028)).

Sonic's position, the camera and the ring count match exactly on all 10,058 gameplay frames. The boss's exit happens on the same frames as the original.

![Green bars for position, speed, rings and camera finish at 10,058 frames. The overlay reads: 8 values matched on all 10,058 frames.](/news-assets/2026-12-02-inside-the-trace-system/trace-results.webp)

*Those matches are for this one Doomsday run, not a claim that the whole game matches.*

Since then, the strict replay has passed using recorded entry metadata, including the camera fraction, without manual seeds. The 4 November record reports 10,059 compared frames out of 10,126 planned rows, with lag admission and zero errors. It checks speeds, sub-pixels, flags and animation too.

Those checks don't cover every visible difference in the clip. The score and lives differ because OpenGGF starts this run at Doomsday while the recording is a full playthrough. The sparkles around Hyper Sonic land in different places, and sprite flicker differs.

## Two bugs the traces caught

In Launch Base, the alarms call in Flybot767s. The trace above failed at frame 411. Sonic destroyed a Flybot and bounced off it one frame before the original game did. The first theory blamed the order in which OpenGGF checks Sonic's touches against badniks. It was wrong, and we withdrew it in writing. The real cause was the Flybot itself. In the ROM, a freshly spawned Flybot waits for a flag set by the previous frame's sprite drawing, so it always spends its first frame just being drawn. OpenGGF's version for alarm-spawned Flybots checked the screen bounds live and skipped that wait. With the fix ([fd7739bdf](https://github.com/OpenGGF/OpenGGF/commit/fd7739bdf)), frames 411 and 412 both match, and the trace's first error moved from frame 411 to frame 23,533.

In Sonic 2's Casino Night Zone, OpenGGF only let Crawl, the badnik with the bumper shield, touch a player while it was on screen. The original game's touch loop checks only the object's collision flags, not whether it's visible. So CPU Tails, trailing behind off camera, can be hurt by a Crawl you can't see. The fix ([3647ca553](https://github.com/OpenGGF/OpenGGF/commit/3647ca553)) moved the first error in the Sonic 2 Casino Night Act 2 trace from frame 2,390 to frame 7,849.

The Flybot error changed Sonic's bounce. The Crawl error changed when Tails took damage.

## How much is covered today

The traces run in three sweeps. These counts were measured on 5 November 2026 at `a89b85806`. The [0.7 release summary](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/changelog/v0.7-release-summary.md#validation-status) records the same failures at release:

| Sweep | What it holds | Tests | Failing |
| --- | --- | ---: | ---: |
| Main | All Sonic 1 and Sonic 2 traces, plus Sonic 3's zones for Sonic and Tails | 898 | 9 |
| Sonic & Knuckles half and solo routes | Later zones, Knuckles routes and the solo Tails chain | 121 | 66 |
| Per-zone segments | Zone, bonus and special-stage slices of the Sonic-and-Tails playthrough | 70 | 40 |

The main sweep also has seven allowed skips. These overlapping sweeps aren't a completion percentage. A failing trace isn't a broken zone. It means that somewhere in a long recording the two games part ways, and the report says where. Each is tracked in the [trace frontier log](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/status/trace-frontier-log.md), with the commit it was measured on and its first error. A passing trace covers one recorded route with one character setup. The Doomsday pass doesn't establish parity for other team setups, wider screens or the ending that follows.

Sonic 3 & Knuckles, including Doomsday, is in 0.7 as a beta. The later zones and solo routes still have substantial trace gaps. Complete, checked runs for each character and full-run S3K trace chains are [0.8 goals](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/project/v0.8-roadmap.md).

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
