---
title: "How rewind works in OpenGGF"
date: 2026-12-04
summary: "Hold rewind and the game and its sound run backwards. Let go and play on. Here's how OpenGGF does it, with pieces you can play with."
image: "/news-assets/2026-12-04-how-rewind-works/rewinding.png"
---

<noscript>
<style>iframe[src^="/news-assets/2026-12-04-how-rewind-works/"]{display:none}</style>
</noscript>

Hold the rewind button and the game runs backwards. Sonic retraces his steps, scattered rings fly back into him, and the music plays in reverse. Let go, and you're playing again from that moment. What happens next is up to you.

Rewind is part of the engine, so it works the same way in Sonic 1, Sonic 2 and Sonic 3 & Knuckles. It shipped in OpenGGF 0.6 and has been on by default since 0.7. This post covers how it behaves now, how it works underneath, and where it stops. The panels below are live. Press their buttons.

![The Emerald Hill bridge during rewind, with VHS tracking noise across the picture, rings flying back towards Sonic and a REW meter reading 9.5 seconds](/news-assets/2026-12-04-how-rewind-works/rewinding.png)

## What you can do with it

Hold R on a keyboard, or the left bumper (L1 or LB) on a gamepad. Add Ctrl for half speed or Shift for double speed. Hold both and they cancel out to normal speed. The picture gets a VHS-style picture search while you rewind, and you can switch that off.

A small REW plate above the lives counter shows while you rewind. It shows the seconds you have left and a bar that drains with them. The plate turns amber at a quarter. At zero, rewind stops on the spot and the empty bar's outline pulses red. Press again with nothing left and it pulses for a second.

That allowance is separate from the history the engine keeps. By default the engine keeps 60 seconds of history, and you can spend 10 seconds of it. The allowance can be 5, 10, 15, 20, 30 or 60 seconds, or Unlimited. You also choose when it refills: at each checkpoint, each act (the default), each zone, or never. Off turns rewind off. Losing a life refills it too, once you respawn, unless you switch that off or chose never. Unlimited still can't reach further back than the history.

The engine keeps the allowance outside the rewind history. Rewinding can't restore time you've spent, and playing forward never refunds it. Reaching the same refill point twice only refills once.

Special and bonus stages have their own rewind, on by default. Each visit gets a fresh allowance of the same size, and your level balance waits for you until you come back. That covers Sonic 1's rotating maze, Sonic 2's half-pipe, Sonic 3 & Knuckles' Blue Spheres, and its gumball machine, glowing spheres and slot machine bonus stages.

When your allowance refills, the REW plate counts back up to full, holds for a moment, then hides. With Unlimited, the plate shows an infinity meter whose border pulses softly while you hold rewind.

<iframe src="/news-assets/2026-12-04-how-rewind-works/allowance.html" title="Interactive: rewind history and allowance through a scripted run" loading="lazy" style="width:100%;border:0;display:block;aspect-ratio:640/500;min-height:clamp(500px,calc(1100px - 100vw),780px)"></iframe>

*Try refills per zone, then per checkpoint, then never, and watch what Act 2 and the second star post do.*

<noscript>
<img src="/news-assets/2026-12-04-how-rewind-works/allowance.png" alt="The history and allowance panel at the end of the run: the allowance has run out at 0.0 seconds, the empty bar on the REW plate has a red outline, and 10 seconds of history remain.">
</noscript>

## Why rewind is hard for an engine

OpenGGF is one engine, built since 2013, that plays Sonic 1, 2 and 3&K from your own copies of the games. Its game state doesn't sit in one block of memory. It's spread across the camera, the ring manager, the level's tiles, the water, the random number generator, the palette cycles, and a live object for every badnik, platform and spring on screen.

Each of those parts needs code to capture its state and code to put it back. Rewind must remember more than where Sonic stood. It needs which boss parts existed, who stood on which platform, and where each palette cycle had got to.

## Inputs, checkpoints, and replaying forward

Rewind keeps two kinds of history. Every frame, it records your controller input. Every 10 frames, it takes a checkpoint of the game's state. To reach an earlier frame, it loads the nearest checkpoint at or before that frame and runs the game forward with the inputs you pressed:

```text
Load checkpoint 120, then replay inputs 121 to 126 to restore frame 126.
```

The replay runs through the ordinary game loop, reading recorded inputs instead of the controller. While it rebuilds a stretch, it keeps a copy of every frame. The next steps back through that stretch are lookups, so a cold step never replays more than nine frames. At normal speed rewind takes one step per frame. Double speed takes two, and half speed takes one every other frame.

<iframe src="/news-assets/2026-12-04-how-rewind-works/timeline.html" title="Interactive: rewind loading checkpoints and replaying inputs, frame by frame" loading="lazy" style="width:100%;border:0;display:block;aspect-ratio:640/480;min-height:clamp(480px,calc(905px - 70.8vw),690px)"></iframe>

*Hold Rewind and watch the bars below the strip: one replay of up to nine frames, then lookups until the next checkpoint.*

<noscript>
<img src="/news-assets/2026-12-04-how-rewind-works/timeline.png" alt="A strip of frames with checkpoints every 10 frames and inputs on every frame. Rewind has loaded checkpoint 110 and replayed 9 frames to reach frame 119.">
</noscript>

When you let go, play carries on from the restored frame. The frames that were ahead of you are thrown away, and your new inputs write a new history.

## What goes into a checkpoint

Each part of the engine that holds state across frames registers an adapter with the rewind registry:

```java
public interface RewindSnapshottable<S> {
    String key();
    S capture();
    void restore(S snapshot);
}
```

A checkpoint calls `capture()` on every adapter, and restoring one calls `restore()` on each. Between them, the adapters cover the camera, timers, score, rings and lives, the random number generator, fades, water, parallax, the players and the sidekick's follow history, every object, the scattered rings, level events, changes to the terrain, and the counters behind palette cycles and animated tiles.

Some managers outlive any single object. The oscillation manager keeps swinging platforms and bobbing scenery in time across a whole zone. Without its adapter, a platform would come back at the wrong point in its swing. A guard test, `TestStaticStateRewindCoverageGuard`, rejects any new manager like it that has no adapter.

The engine leaves out what it can rebuild. A checkpoint has no graphics-card state and no animated tile art. It keeps the animation counters, and the next frame redraws the art from the game data.

The level's tiles would be the biggest thing to copy, so checkpoints share them. The level is made of blocks, chunks and a map, and each keeps its own array. A checkpoint holds references to those arrays, not copies. The first time gameplay writes to an array after a checkpoint, that one array is copied before the write. Later writes before the next checkpoint go straight in. Most frames change no tiles at all.

<iframe src="/news-assets/2026-12-04-how-rewind-works/copy-on-write.html" title="Interactive: checkpoints sharing level arrays until a write copies one" loading="lazy" style="width:100%;border:0;display:block;aspect-ratio:640/570;min-height:clamp(570px,calc(820px - 41.7vw),700px)"></iframe>

*Break the same wall twice: the first write copies the block, the second doesn't.*

<noscript>
<img src="/news-assets/2026-12-04-how-rewind-works/copy-on-write.png" alt="Six level blocks and a table of which array each one uses, now and in two checkpoints. Only block B3 has been copied; every other block shares one array across all of them.">
</noscript>

## Bringing back what's gone

Scattered rings and a boss's flying debris aren't in the level layout. The game creates them while it runs and may delete them before you rewind. So restoring a checkpoint means recreating objects, not just resetting their fields.

Objects also point at each other. A boss holds its parts, each part knows its boss, and a platform tracks who stands on it. A checkpoint saves those links as stable IDs, not as pointers to live objects. Restore rebuilds every object first, then looks each link up by ID. A boss can point to parts that are rebuilt after it.

<iframe src="/news-assets/2026-12-04-how-rewind-works/object-links.html" title="Interactive: restoring a boss, its parts and a platform, then resolving their links by ID" loading="lazy" style="width:100%;border:0;display:block;aspect-ratio:640/600;min-height:clamp(600px,calc(900px - 50vw),750px)"></iframe>

*Switch to One pass to see why the links wait until every object exists.*

<noscript>
<img src="/news-assets/2026-12-04-how-rewind-works/object-links.png" alt="A boss with two arms and a cannon, and a platform carrying Sonic. Every saved link, stored as an ID, has resolved after all the objects were rebuilt.">
</noscript>

Early on, all of this was opt-in, and gaps failed silently. Angel Island's battleship would vanish on rewind, or a swing vine would snap back to its start. Now `TestRewindCoverageGuard` rejects new gaps: objects with no way to be recreated, final fields that aren't captured, and links without ID capture. A field can opt out with a `@RewindTransient` annotation, which needs a written reason.

## How the sound runs backwards

The engine doesn't run the sound chips backwards. It records the finished, mixed audio it plays into a history ring. When you hold rewind, it plays that ring in reverse, at the rewind speed. Double speed is an octave higher, half speed an octave lower.

While rewind replays frames to rebuild one, the engine mutes their sound commands, so you don't hear the ring chime again on every replay. When you let go, it puts the sound driver back to match that frame. That includes the song, how far into it you were, and any temporary music such as invincibility. Forward sound takes over through a 45-millisecond crossfade.

<iframe src="/news-assets/2026-12-04-how-rewind-works/reverse-audio.html" title="Interactive: the sound history ring playing backwards at half, normal and double speed" loading="lazy" style="width:100%;border:0;display:block;aspect-ratio:640/480;min-height:clamp(480px,calc(805px - 54.2vw),640px)"></iframe>

*Turn the sound on to hear it. The tune is made in your browser, not taken from a game.*

<noscript>
<img src="/news-assets/2026-12-04-how-rewind-works/reverse-audio.png" alt="A waveform of the recorded sound with a red playhead reading it backwards at double speed, an octave higher, above a strip showing the 60-second sound history.">
</noscript>

The ring keeps 60 seconds by default. Rewind past the oldest sound in it and you hear silence.

## Where rewind stops

Rewind works within one stretch of play. Some events replace too much state for rewind to cross safely. At each of them, the engine drops the old history and starts a fresh one:

- **Act changes and level loads.** Once Emerald Hill Act 2 has loaded, you can't rewind into Act 1.
- **Act changes without a load screen.** Sonic 3 & Knuckles moves between acts without one, and history restarts at the frame the move completes.
- **Special and bonus stages.** History is cleared on the way in and on the way out. You can never rewind from a special stage into the level that sent you there.
- **Menus.** The title screen, data select, level select, credits and endings are outside rewind.

You can rewind out of a death until the level reloads at the end of the death sequence. Rewind also won't land on a frame where a fade is about to finish an action, such as entering a special stage. It stops at the last safe frame instead. Creator levels built with their own geometry run without rewind for now.

## A hard case: Sonic 2's special stage

The half-pipe runs on its own code, so none of the level adapters apply. Its [rewind design](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-07-09-sonic2-special-stage-rewind-design.md) uses explicit snapshot records for the stage manager, the track, Sonic and Tails, the intro banner, the rings, bombs and emerald, and the checkpoint. Generic capture could have swept up graphics or game data caches by accident. A few details needed care:

- **Invulnerability after a bomb.** The blink after a hit ran on the engine's shared timers. The stage's replay doesn't tick those, and restoring them lost their link to the player. The player now owns the countdown and saves it with the rest of its state.
- **The palette.** At the start, the stage writes the emerald's colours into three palette entries. The checkpoint rainbow then cycles those same three. The snapshot copies the live palette rather than working it out from flags.
- **Who's playing.** The stage can have Sonic, Tails, or both. A snapshot taken with a different line-up fails at once rather than quietly rebuilding players.
- **Order.** The stage checks collisions and draws rings and bombs in list order, and restore keeps that order.

## What it costs

The engine takes a checkpoint every 10 frames, six a second, so a minute of history holds 360. Data that hasn't changed is shared between checkpoints, not copied. Today a full minute of history holds about 4.5 MB in Sonic 1's Green Hill, 3 MB in Sonic 2's Emerald Hill and 8 MB in Sonic 3 & Knuckles' Angel Island. That's roughly 13 KB, 9 KB and 22 KB per checkpoint.

The sound driver's own state is saved once a second rather than every 10 frames, because those snapshots cost more. The sound history is 16-bit stereo, 192,000 bytes a second at 48 kHz, so the default 60 seconds is about 11 MiB. You can cap it by size instead: the default 10 MiB cap holds about 54 seconds.

## Try it

Rewind is on by default. You'll find it under Settings → Gameplay, and Game Setup can turn it on or off for each game. For the full design, read the [rewind framework](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-05-04-rewind-framework-design.md) and [boundary policy](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-06-26-rewind-boundary-policy-design.md) on GitHub, along with the [contributor guide](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/guide/contributing/rewind-system.md).

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
