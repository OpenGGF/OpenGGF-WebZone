---
title: "Mods without ROM hacking: how an OpenGGF mod works"
date: 2026-12-07
summary: "An OpenGGF mod is plain Java code with no Sega files inside. Here's the two-class starter example, line by line, and the rules the framework holds every mod to."
image: "/news-assets/2026-12-07-mods-without-rom-hacking/hero.png"
---

If you've ever hacked a Sonic game, you know the routine. Open a hex editor, find the right bytes, write an assembly patch, and hope you counted every byte right. Then ship a patch that only works on one exact revision of the ROM.

OpenGGF mods don't work like that. OpenGGF already runs Sonic 1, Sonic 2 and Sonic 3 & Knuckles (still in beta) as Java code, loading their levels, art and music from your own ROM dumps. So a mod is more Java code, which talks to the engine through its mod framework. There's no hex editor and no assembly patch, and the mod contains no Sega files.

The mod framework is a preview in 0.7. The Mod API is an unpublished candidate and can change without a compatibility promise. 0.8 publishes the Mod API on 25 December.

![Sonic running over Angel Island's sky in the Hello Scene example mod, with a ring counter at the top left and a best count at the top right](/news-assets/2026-12-07-mods-without-rom-hacking/hero.png)

## The starter example

The first example in today's clip is [Hello Scene](https://github.com/OpenGGF/OpenGGF/tree/develop/examples/hello-scene). Pick Sonic 3 & Knuckles on the OpenGGF title screen and, instead of the stock title, you get a little screen of the mod's own. Sonic runs and jumps over Angel Island's parallax sky and collects a row of six rings. The mod saves your best count between sessions. Press Start and you're back at the real S3K title.

It's two Java classes and a short manifest. The two classes come to 290 lines, comments and blank lines included, and most of that is one class.

These manifest fields identify the mod and its game (other fields omitted):

```yaml
id: hello-scene
name: Hello Scene
type: patch
baseGame: s3k
entrypoint: hello.HelloSceneMod
```

The entry point is the first class (package, imports and Javadoc omitted):

```java
public final class HelloSceneMod implements GgfMod {
    @Override
    public void register(ModContext context) {
        context.registerStartupScene(HelloScene::new);
    }
}
```

The engine calls `register` once when the mod loads. This mod registers a *startup scene*. The mod draws that screen itself, and it opens in place of the game's title.

## How the scene runs

The second class, `HelloScene`, is the scene. `enter` runs once when the scene opens. After that, `update` runs 60 times a second; `draw` runs per presented frame. State changes only in `update`; `draw` just reads it, because the engine may skip or repeat a draw.

![A looping clip of Hello Scene. Sonic runs and jumps along Angel Island's grass collecting a row of rings while the ring counter climbs.](/news-assets/2026-12-07-mods-without-rom-hacking/hello-scene.gif)

`update` is plain game code you could write in any engine. Left and right on the d-pad move Sonic, as does a mouse click. A, B or C makes him jump. Gravity pulls him back down. The gravity constant will look familiar to anyone who's read the disassembly:

```java
private static final float GRAVITY = 0.21875f; // Sonic's own gravity, $38 / 256
```

That's the scene's own physics, not the engine's real Sonic. The example demonstrates ROM art, controller and mouse input, music and sound effects, saved data and text. It also shows how to hand control back to the stock game.

## Art and sound from your ROM, not from the mod

In `enter`, the mod loads Angel Island's art from your ROM. The mod ships no pictures and no music.

```java
SceneRomArt rom = ctx.art().rom(); // null only when the ROM's art could not be prepared
if (rom != null) {
    background = rom.zoneBackdrop(0, 0); // zone 0 act 1: Angel Island (null if unsupported)
    sonic = rom.character("sonic");
    // ...
    int[] palette = new PaletteAssembly().rom(rom, 0x0A8A3C, 0, 16)
            .rom(rom, 0x0A8B7C, 16, 48).build(); // Pal_SonicTails + Pal_AIZ
    spriteCache = new SceneArtCache(rom, 4);
    ring = spriteCache.sprites(StockSceneArt.S3K_RING, palette);
}
...
ctx.audio().playMusic(MUSIC_AIZ1);
```

`ctx.art().rom()` hands the scene the art of the game it's running on, read at run time from the player's own ROM. The mod asks for things by name or by address. `zoneBackdrop(0, 0)` returns Angel Island act 1's background. `character("sonic")` returns Sonic's sprites and animations. The two palette reads use `Pal_SonicTails` and `Pal_AIZ`, at the addresses used in the example. The ring is a stock entry that points at the ROM's Nemesis-compressed ring art and its mappings. The engine decompresses all of it, then hands the scene ready-made sprites.

Sound works the same way. Song `$01` is Angel Island act 1's music in S3K's sound driver, and `$33` and `$62` are the ring and jump sounds. The scene passes those IDs, and the engine plays them with the same sound driver and synthesised Mega Drive sound chips it uses for the game itself.

So the mod's jar holds code and a manifest, nothing else. If the ROM art can't be prepared, `rom()` returns null, and the scene falls back to a plain blue sky and a blue rectangle where Sonic should be.

The best ring count goes through `ctx.storage()`, which keeps small text files under the mod's own save folder. Hello Scene writes one file, `best.txt`. If a save fails it keeps the best in memory, shows a notice and tries again.

## Building and loading it

From an OpenGGF checkout, one command builds the engine and the mod and starts playing:

```bash
python3 examples/build_example.py hello-scene --run
```

The script compiles the two classes against the engine and copies the manifest in beside them. It then packages a jar with `ggfmod package`, which runs the mod validator on it. `--run` then starts the engine with the mod loaded as a development mod. Authors outside the repository get the same build from a creator kit.

For players, a mod is a jar you import from the title screen or drop into the `mods/` folder, then enable in the Mod Manager. The 0.7 Linux x64 and Windows x64 native packages load code mods through an experimental runtime class-loading facility.

## Trust and framework rules

OpenGGF checks a mod's structure and handles registration and callback failures. Trusted code still runs with full permissions.

- You trust the exact file. A player-installed code mod needs your trust for its exact jar hash. Change one byte and it asks again. Validation checks the mod's structure, not its intentions. Trusted code runs with full permissions, the same as any Java program you run, so only trust mods from people you'd trust.
- Registration is all or nothing. Everything a mod registers goes through its `ModContext`, which works as a transaction. The engine freezes the whole set before publishing any entries. It rejects the whole set if a mod submits an invalid or duplicate entry. A broken mod can't leave half a character or half a zone behind.
- The engine handles callback failures. It runs mod callbacks inside a fault boundary. If a callback throws, the engine disables that mod and every mod that depends on it. It also records an error against the mod. Every call into Hello Scene's scene goes through that boundary.
- The asset API limits file sizes and counts. By default a single asset file can be no larger than 64 MiB.
- The validator rejects unsupported static state, so a mod keeps its state on objects the engine can track.

## Act Practice

Hello Scene is a demonstration. [Act Practice](https://github.com/OpenGGF/OpenGGF/tree/develop/examples/act-practice), the second example in the clip, is a practice tool. It registers an entry on the OpenGGF title menu instead of a startup scene:

```java
context.registerTitleEntry("Act Practice", PracticeScene::new);
```

Choose it, pick a game, and you play that game's first act exactly as it shipped. Green Hill in the clip is stock Sonic 1, with no mod content inside the run. The mod only watches the run and draws over it. A timer starts on your first input and stops at the signpost or capsule. The mod saves your best time per game. R on the keyboard retries the act, and every retry races a grey ghost of your previous attempt, marked LAST. The run in the clip plays from recorded inputs and finishes in 0:53.66.

![Act Practice in Green Hill Zone: Sonic runs beside a grey ghost Sonic labelled LAST, with the timer and a best of 0:53.66 at the top right](/news-assets/2026-12-07-mods-without-rom-hacking/act-practice-ghost.png)

Act Practice has four classes. They handle its menu and run host, including the ghost. Like Hello Scene, it contains only code.

## More behind the doors

Over the coming days the calendar shows bigger example mods built with Java code against the same framework. They use ROM assets, sometimes alongside original creator audio. Like these two, they're examples of what the framework can do. These example mods are available now, and we'll ship a build with them compiled. They're pinned to specific OpenGGF API versions, so we can't promise updates for future API versions.

Join the [OpenGGF Discord](https://openggf.com/discord) for help and project news.

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
