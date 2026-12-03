---
title: "One engine, three games: how OpenGGF shares one core between Sonic 1, 2 and 3&K"
date: 2026-12-03
summary: "Widescreen works because OpenGGF knows the whole level. Here is how one engine runs Sonic 1, Sonic 2 and Sonic 3 & Knuckles from the player's own ROMs."
image: "/news-assets/2026-12-03-one-engine-three-games/ehz-400.png"
---

Today's clip opens on Emerald Hill at 320 pixels across, with black bars either side. Then the bars slide away and the picture widens to 400 pixels. The pixels stay the same size. OpenGGF draws more of the level past the old edges without stretching the picture. Green Hill and Marble Garden do the same.

Widescreen shipped in OpenGGF 0.7. The work involved the camera and object loading as well as drawing more of the level. Those systems serve all three games, with rules for the differences between them.

![Emerald Hill in OpenGGF at 320 pixels wide, with black bars filling the sides of a 400-pixel frame.](/news-assets/2026-12-03-one-engine-three-games/ehz-320.png)

![Emerald Hill in OpenGGF at 400 pixels wide at the same pixel size. Dashed lines mark where the 320-pixel edges were, and more of the hill and sky shows on both sides.](/news-assets/2026-12-03-one-engine-three-games/ehz-400.png)

The 4:3 picture in the clip is OpenGGF running at 320 pixels too, not the original game.

## The level was always there

Normal gameplay in the Mega Drive Sonic games shows a picture 320 pixels wide, but the level in the ROM is much wider. The game never holds the whole act in video memory. It keeps the visible area plus scrolling margins there and, as the camera moves, writes in the strip that's about to scroll into view. In Sonic 2, `Draw_FG` redraws the column at `screen_width` when the level has scrolled right. That width is 40 tiles in the console's 320-pixel mode. The game updates strips around the visible area as the camera moves.

OpenGGF normally reads the act's layout from your ROM and builds the foreground for the whole act as one tilemap, then draws whatever part the camera is looking at. Some scrolling set-pieces use a wrapping tilemap instead. If the window is 320 pixels wide, you see 320 pixels of Emerald Hill. If it's 400, you see 400. The art was always in the ROM; widescreen draws more of it.

You choose the width in Settings, or per game in Game Setup. 352 and 400 pixels are supported. The 528-pixel mode is best-effort, and 800 pixels is exploratory. Height is always 224 pixels, and every width is a multiple of 16, because the games scroll some backgrounds in 16-pixel columns.

## What changes with the width

Game logic needs to account for the width too. Drawing a wider level is no use if objects disappear while you can still see them.

**The camera.** In the originals, Sonic can move inside a band from 144 to 160 pixels across the screen before the camera follows. OpenGGF keeps exactly that band at 320. On a wider screen the band's right edge sits at the new middle. By default, its width scales with the screen, so at 400 pixels it runs from 180 to 200. There's also a setting that keeps the original 16-pixel band.

**Objects.** Badniks, monitors and springs load when they come within a set distance of the camera and unload when they fall far enough behind. In Sonic 2, `MarkObjGone` deletes an object once its rounded position is more than `$280` (640) pixels past the coarse camera position. On a wide screen that would delete objects you can still see, so the unload distance grows by exactly the extra width. The load distance grows less. Each game has a fixed table of object slots. A load window that grew by the full width filled that table in busy areas. New objects then failed to appear. So the load window grows only enough to stay one 128-pixel chunk ahead of the visible edge. At 400 pixels the original window already reaches that far, so it doesn't change at all.

Objects that check whether they're on screen use the wider screen. Some badniks therefore wake earlier than they would in the original game.

**The level's right wall.** In the original, the right-hand limit is the camera's maximum position plus a fixed offset worked out for a 320-pixel screen. An early widescreen build used the wider screen width there. In camera-locked areas, that let the player walk past the end of the level and fall to their death. Now the wall stays exactly where the ROM puts it at every width. The renderer masks the picture beyond the native camera bounds, so widening the view doesn't expose that empty space.

Narrowing the camera instead doesn't work. Emerald Hill Act 2 triggers its boss when the camera's X position reaches `$28F0`. The camera's limit there is `$2940`. At 528 pixels, holding the camera back by the extra width stops it short of the trigger, so the boss never appears. Event triggers like this are tied to the original camera, so the camera keeps its original range.

**Boss arenas.** Some arenas use exactly one 320-pixel view. For arenas that use native framing, the engine preserves the gameplay bounds and centres that view in the wider picture. The movement limits stay the same, and the renderer masks the area outside the native camera bounds.

**Accuracy tests.** All of this is an extension, not part of the original games. OpenGGF's accuracy checks replay recorded runs and compare against the original game frame by frame. Those comparisons use 320 pixels. When the engine replays a run as a test, it forces the 4:3 setting, whatever your own config says.

## One core, three games

All three games share the camera, object manager, collision system, ring manager, renderer, water system and sound engine. Widescreen changes these shared systems, with per-game rules for behaviour such as object loading.

A game module supplies the differences between games. When you load a ROM, OpenGGF identifies it and picks `Sonic1GameModule`, `Sonic2GameModule` or `Sonic3kGameModule`. The module supplies the zone list, the object registry, the scroll handlers for each zone's parallax, the water data, the level events, the special stages, the physics, and a set of typed rules.

The project's rule is that shared code never asks "is this Sonic 1?". It asks a question about behaviour, and the answer comes from the game. The [placement guide](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/per-game-rule-placement.md) says where each kind of difference belongs. Art, palettes and animation scripts are data, so they come from the game's own loaders. Something that only happens in one zone goes to that zone's feature provider or event handler. Something one family of objects does goes to that object. Only rules that run across broad shared systems go into `GameRules`, a record grouped into movement, abilities, collision, camera, rings, object interaction, CPU sidekick behaviour, power-ups, drowning and a few more.

Two examples show how this works.

### The spin dash

Sonic 1 has no spin dash. Sonic 2 added it, and Sonic 3 & Knuckles kept it. In OpenGGF that's one field, `spindashEnabled`, in the abilities group of each game's rules. Sonic 1's is `false`. Sonic 2's and Sonic 3 & Knuckles' are `true`. Their rules also include the ROM's launch speed tables. Sonic 2's `SpindashSpeeds` has nine steps from `$800` to `$C00`, with a faster table for Super Sonic. Shared movement code checks the rule, not the game:

```java
/** Sonic_CheckSpindash: Check for spindash initiation (s2.asm:37555) */
private boolean doCheckSpindash() {
    // Feature gate: skip entirely if spindash is disabled (e.g., Sonic 1)
    PlayerCapabilityRules capabilityRules = playerCapabilityRulesOrNull();
    if (capabilityRules != null && !capabilityRules.spindashEnabled()) {
        return false;
    }
    ...
```

Cross-game character borrowing uses these rules too. It imports the donor's spin dash capability and launch speed table into the host game's rules. Cross-game donation is experimental in 0.7.

Collision works the same way. Sonic 1 uses one collision layout for each level. Sonic 2 and 3&K have two, and invisible switchers swap between them, changing which collision path Sonic follows. One rule, `CollisionModel.UNIFIED` against `DUAL_PATH`, tells the shared collision code which one it's running, and under Sonic 1's model the layer-switching calls do nothing.

### How far ahead objects load

The object windows from earlier are a per-game difference too. Sonic 2's object manager rounds the camera position to 128-pixel chunks and uses its own load and unload distances. `S2ObjectWindowing` implements that maths. Sonic 2's object registry supplies it to the shared object manager. Sonic 1 and 3&K use the default window. The object manager never asks which game it's running. It asks the registry for a windowing strategy and uses it.

The same strategy handles widescreen. `S2ObjectWindowing` takes the screen width and keeps the ROM's `$280` load window as its minimum. Widescreen didn't need a Sonic 2 special case in the shared code. It needed the Sonic 2 strategy to accept a width.

## Every asset comes from your ROM

OpenGGF ships no game files. OpenGGF reads level layouts, tiles, sprites, palettes, collision data and music from the ROM you supply. Its decoders handle the games' compression formats, including Kosinski, Nemesis, Enigma and Saxman. Each game module knows where things are in its ROM.

The community disassemblies of the three games are research references. OpenGGF's code cites their routine names and line numbers, like the `Sonic_CheckSpindash` comment above, so you can check any piece of logic against the original. They are never a source of game data.

## Reimplementation, not emulation

OpenGGF is not an emulator. It doesn't run the games' 68000 code, and it doesn't simulate the Mega Drive's video chip or bus. It reimplements the games' logic in Java, aiming to reproduce their algorithms, state, update order and results on screen. The [reimplementation boundary](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/engine-map.md#reimplementation-boundary) requires engine operations for hardware-facing routines. OpenGGF implements their effects on the game rather than executing each console instruction.

Sound is the exception. OpenGGF synthesises the Mega Drive's Yamaha YM2612 FM chip and PSG square-wave chip. Its Java version of the games' SMPS sound driver drives those synths without running the Z80 sound CPU. That exception covers the sound chips only, nothing around them.

The renderer can draw a wider view of the ROM level without simulating a console video chip. The camera and object-loading changes described above let the game use that wider view.

OpenGGF 0.7 includes widescreen and the shared engine described here. Sonic 3 & Knuckles support is in beta. The code is on [GitHub](https://github.com/OpenGGF/OpenGGF), and the widescreen presets start in [`WidescreenAspect.java`](https://github.com/OpenGGF/OpenGGF/blob/develop/src/main/java/com/openggf/configuration/WidescreenAspect.java). More at [openggf.com](https://openggf.com/).

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
