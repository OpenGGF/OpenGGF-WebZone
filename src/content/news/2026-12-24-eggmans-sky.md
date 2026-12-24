---
title: "Mod Showcase: Eggman's Sky"
date: 2026-12-24
summary: "Sonic has chased Eggman off Mobius, so he's off to claim a galaxy instead. This OpenGGF example mod builds its planets from up to 55 real Sonic acts."
image: "/news-assets/2026-12-24-eggmans-sky/hero.png"
---

![Eggman in the Egg Mobile in orbit beside a blue planet. His log reads: "That blasted hedgehog chased me off Mobius entirely. No matter. Out here, a genius can claim a whole galaxy. ...What's that noise? Not the Tornado again!"](/news-assets/2026-12-24-eggmans-sky/hero.png)

We saved our favourite example mod for Christmas Eve, and for once it's Eggman who gets shot down.

*Eggman's Sky* turns your Sonic ROMs into a space exploration game. You fly the Egg Mobile around planets built from real Sonic acts, mine them, scan whatever lives there, upgrade your ship and fight off pirates on the way to the centre of the galaxy. It's a whole different game, and it runs as an OpenGGF mod.

If that sounds familiar, it should. Today's clip is an affectionate parody of a certain space game's 2013 reveal trailer. The music is an original piece written for Sonic 3 & Knuckles' own sound driver.

## Crash landing

It opens in orbit with Dr. Eggman's log. Sonic has chased him off Mobius, and he reckons a genius can claim a whole galaxy out here. Then the Tornado turns up, shoots down the Egg Mobile and leaves him on an uncharted planet.

Your first job is getting off it. Mine Ferrite from the rocks with the laser, collect the blue Di-hydrogen crystals, refine both and craft some Egg Fuel. Fuel the launch thrusters, hold Up and boost, and you're back in orbit.

After that, where you go is up to you:

- **Scanning:** Tap scan to tag deposits and points of interest nearby. Hold it for the analysis visor and catalogue every species you find. Each new one pays rings and Chaos Shards, with a bonus for finishing a planet.
- **Survival:** Life support always drains, and scorched, frozen, toxic and irradiated worlds eat your hazard protection too. Storms make it worse. If the hull goes, you're rebuilt at your last Starpost and your cargo waits in the wreck.
- **The wanted level:** Mine too greedily or hurt the wildlife and it climbs, up to five stars. First you get Flicky drones, then Tails with ring bombs, then Sonic, then Knuckles and finally Super Sonic. Laser a hero until they run out of rings and they'll back off. Leave the planet while you're wanted and the Tornado follows you into orbit.
- **Oceans and deserts:** Hydrocity and Labyrinth planets are proper oceans, with waves to break through and a seabed to explore. Desert planets hide a Sandworm the size of a hill. It doesn't come up often, but you'll know when it does.
- **Space:** Fly from the cockpit past ray-traced planets, mine the asteroid fields and take on Balkiry, Nebula and Turtloid pirates.
- **The Egg Station:** It's a Death Egg with a moustache. Inside, an Egg Robo trades, repairs, hands out missions and installs 23 upgrades, from hull plating to a longer hyperdrive range.

Further out there are coloured stars that need better drives, black holes, echidna ruins and seven Chaos Emeralds. Find all seven and you can warp to the galactic core.

![A pirate dogfight in space from the Egg Mobile's cockpit: a green Turtloid raider overhead, a red Balkiry jet below, and markers for the Egg Station and nearby planets.](/news-assets/2026-12-24-eggmans-sky/space.png)

## Planets made from real acts

The planets are the part we're proudest of. There isn't a single newly drawn zone in the galaxy. The mod takes one act from your ROMs, cuts it up, puts it back together as a planet and recolours it, all while you play.

You need Sonic 3 & Knuckles, which gives you 23 acts to start with. Add Sonic 2 and Sonic 1 and their zones join the same galaxy, with another 15 and 17. That's 55 acts, and each one can make any number of planets. The full list is in [`Biomes.java`](https://github.com/OpenGGF/OpenGGF/blob/develop/examples/eggmans-sky/src/main/java/eggsky/world/Biomes.java).

Each act comes with a climate, weather, plants and a music track. The music is always from Sonic 3 & Knuckles, so Green Hill planets borrow Azure Lake and Emerald Hill planets borrow Balloon Park.

![Three planets side by side, all named Aekrehel XI: one remixed from Sonic 1's Green Hill with orange and purple terrain, one from Sonic 2's Emerald Hill, and one from Sonic 3 & Knuckles' Angel Island in purple and blue.](/news-assets/2026-12-24-eggmans-sky/three-remixes.png)

## How a planet is built

The mod framework can hand a mod a **level kit** for any of these acts: the layout as a grid of blocks, each block's picture and collision, the background with its parallax bands, and the palette. It reads all of that from the ROM without starting the level.

Turning the kit into ground takes two lines in [`Planet.java`](https://github.com/OpenGGF/OpenGGF/blob/develop/examples/eggmans-sky/src/main/java/eggsky/world/Planet.java):

```java
TerrainGen.Layout layout = TerrainGen.generate(kit, Rng.hash(spec.seed, 0x5445525AL), columns);
this.terrain = new Terrain(kit, layout, spec.ground);
```

The hard part is in [`TerrainGen`](https://github.com/OpenGGF/OpenGGF/blob/develop/examples/eggmans-sky/src/main/java/eggsky/world/TerrainGen.java). Shuffle an act's blocks at random and you get a mess of cut-off hills and floating floors. So it copies the act in short runs, two to six columns of blocks at a time, and looks for places to jump where the two sides already sit next to each other somewhere in the original level. Edges that match in both art and collision count too, and it tries to swap out single blocks that still don't fit. It closes the loop the same way, so if you keep flying in one direction you come back to where you landed.

Then the colours change. About three planets in ten keep the ground's original colours, give or take some brightness. The rest get a new hue from anywhere on the colour wheel, and half the time the sky goes its own way. Everything is snapped back to the Mega Drive's 9-bit palette, so even a magenta Green Hill only uses colours the console could show.

A few backgrounds don't survive outside their level, because the game loads part of the art while you play. Twelve acts, including Mushroom Hill and Metropolis, get a generated sky instead. Ocean planets get one above the waves and keep the zone's own background for the deep.

The badniks and animals come from your ROMs too. The plants, crystals and boulders are generated by the mod. From orbit, each planet is wrapped in a mosaic of its own zone's blocks, so you can get an idea of what's down there before you land.

## Try it

Eggman's Sky is an example mod. It's available now, and we'll ship a build with it compiled. If you'd like to see how it works or build something of your own on top of it, the [source is on GitHub](https://github.com/OpenGGF/OpenGGF/tree/develop/examples/eggmans-sky).

Note: We used an AI voice for the ship's computer, which was made with ElevenLabs' Eleven v4. It's on by default, and it can be switched off with **Voice** in the pause menu's System tab.

The mod framework has been a preview so far. OpenGGF 0.8 is due tomorrow and publishes its API, so there's one door left. See you there!

Join the [OpenGGF Discord](https://openggf.com/discord) for help and project news.

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
