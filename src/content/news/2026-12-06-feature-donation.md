---
title: "Feature donation: how the three games borrow from each other"
date: 2026-12-06
summary: "Tails in Green Hill, Knuckles on its walls and the Sonic 3 & Knuckles save screen running Sonic 2: how OpenGGF lets one game's ROM lend characters, moves, sounds and screens to another."
image: "/news-assets/2026-12-06-feature-donation/hero.png"
---

![Tails follows Sonic along the grass in Sonic 1's Green Hill Zone, with Sonic 1's HUD in the corner.](/news-assets/2026-12-06-feature-donation/hero.png)

Sonic & Knuckles had a slot on top. Plug Sonic 2 into it and Knuckles ran through Emerald Hill; plug in Sonic 3 and you got the whole adventure as one game. The cartridge supplied data to the game plugged into it.

OpenGGF runs all three games on one engine. In 0.7, you choose a donor game in Game Setup under **Borrow from**. Cross-game borrowing is experimental and off by default. Today's clip shows three results: Tails following Sonic through Green Hill, Knuckles gliding into the same zone and climbing its walls, and the Sonic 3 & Knuckles save screen running Sonic 2.

## What donation means

The game you're playing is the **host**. The game that lends is the **donor**. The donor's ROM supplies character art, animations and palettes. It also supplies the moves it declares and the sound effects the host lacks. Sonic 3 & Knuckles can lend its save screen too.

Everything else stays with the host. Green Hill's layout, collision, camera, rings and badniks all come from Sonic 1 when Sonic 1 is the host. The engine keeps the host's movement, collision, camera, ring and object rules. The donor adds only the abilities it declares it has.

Each game describes what it can lend:

| Donor | Characters | What it declares it can lend |
|---|---|---|
| Sonic 1 | Sonic | none of the later moves |
| Sonic 2 | Sonic, Tails | spin dash, Super Sonic, a sidekick |
| Sonic 3 & Knuckles | Sonic, Tails, Knuckles | spin dash, Super Sonic, insta-shield, elemental shields, Tails' flight, Knuckles' glide, a sidekick |

So Sonic 1 borrowing from Sonic 2 gets Tails as a follower, the spin dash and Sonic 2's character sprites. Sonic 1 borrowing from Sonic 3 & Knuckles can play as Knuckles. Lending works in every direction, so Sonic 1 can lend to the later games too. That combination needs a fallback for a Marble Garden mechanism.

## Setting it up

Open a game's **Game Setup** from the hub and change **Borrow from**. It offers Off and the other two games. A game can't borrow from itself. Choose Sonic 3 & Knuckles and the Character and Sidekick rows give way to a single **Team** row, because 3&K's save screen picks your team.

For launches that skip the hub, `config.yaml` accepts Sonic 2 (`s2`) or Sonic 3 & Knuckles (`s3k`) as the donor. Sonic 1 lending is offered in Game Setup, but this direct-launch key does not accept `s1`:

```yaml
crossGame:
  enabled: true
  source: "s2"
```

You need dumps of both games you own, the one you're playing and the one lending. Tails in Green Hill takes a Sonic 1 ROM and a Sonic 2 ROM. Knuckles in Green Hill takes Sonic 1 and Sonic 3 & Knuckles. The save screen in Sonic 2 takes Sonic 2 and Sonic 3 & Knuckles. The engine identifies each image by its contents, so filenames don't matter. A Sonic 3 & Knuckles lock-on dump works, and so do separate Sonic 3 and Sonic & Knuckles images. The engine opens the donor ROM alongside the host's. The host still decides which game runs.

## Moving a character between games

Using Sonic 2's Tails in Sonic 1 takes more than copying sprites. The games use different animation numbers, palettes and sound drivers.

![The first donation demo: Sonic and Tails, both drawn with Sonic 2 sprites, run through Sonic 1's Labyrinth Zone.](/news-assets/2026-12-06-feature-donation/first-demo-labyrinth.gif)

**Animation numbers don't line up.** Each game gives each animation a number. In Sonic 2 and 3&K, animation 9 is the spin dash. In Sonic 1, animation 9 is the first of four "warp" animations that the finished game never uses. Slot `$0D` is Sonic 1's "stop" when Sonic brakes; Sonic 2 calls the same slot "skid". 3&K adds animations neither older game has: the blink, getting up, the victory pose and Knuckles' glide states.

The first version of donation only supported Sonic 2 and 3&K lending to Sonic 1. Reversing it crashed. When 3&K asked a Sonic 1 donor for its blink, the lookup came back empty. The fix was a shared vocabulary of every animation in all three games. Each game maps its own numbers onto it, and each donor lists a stand-in for anything it lacks. Sonic 1 offers its duck for the spin dash, its stop for the skid and its idle pose for the blink. Sonic 2 offers a roll for those unused warp animations. The translation runs once, when the character's art loads. The per-frame animation code uses the translated animations.

The engine checks for missing flight animations before it loads Tails. Tails' flight needs nine animations: flying, rising, carrying, carrying while rising and tiring, plus four swimming versions. If a donor claims flight but its art is missing one of them, the engine refuses to load the character and says which animation is missing.

**Palettes would collide.** A Mega Drive scene has four 16-colour palette lines, and the host's level uses all four. Donor characters get a block of four lines of their own, starting at line 4, so Tails' orange can't overwrite Green Hill's flowers.

The first demo, on 22 February 2026, put Sonic 2's Sonic and Tails in Labyrinth Zone, and Tails' colours went wrong underwater. The water effect swaps in an underwater palette. The engine left the donor's lines in that palette uninitialised. The fix works out how the host's own palette changes underwater and applies the same average shift to the donor's colours. It averages over the whole line rather than going colour by colour, because colour slots mean different things in each game. One game's Sonic blue sits where another game keeps Tails' orange. Today a donor can also supply its own underwater character palette where it has one.

**Sound drivers differ.** Sonic 1, Sonic 2 and 3&K each run their own version of the sound driver, with different tempo handling, volume handling and pointer formats. Donor sound effects first played through the host's driver settings and came out wrong. Now each donor sound plays with its own game's settings. The host's sounds still come first. Green Hill's jump and ring sounds stay Sonic 1's. Only sounds the host doesn't have, like the spin dash charge and release, come from the donor.

## The save screen

![The Sonic 3 & Knuckles Data Select screen running Sonic 2: the selected save shows a picture of a Sonic 2 zone, the other saves show static.](/news-assets/2026-12-06-feature-donation/save-screen-zones.png)

Sonic 3 & Knuckles is the only donor that lends a screen, its Data Select. It supplies the cards, cursor, delete flow and transitions. The host still records your zone progress and emeralds, chooses where you restart and writes the save to disk.

3&K shows a picture of the zone a save has reached. Sonic 2 and Sonic 1 have no such pictures, so the engine makes them. The first time a game uses the borrowed save screen, the engine loads each zone out of sight, captures the screen and scales it to the card's picture size. For Sonic 2 that's all 11 zones, from Emerald Hill to Death Egg. The engine saves the pictures under `saves/image-cache/` and makes them again if your ROM or the image format changes. They come from your ROM at run time; none ship with OpenGGF. As on 3&K, only the selected card shows its picture and the others show static.

The emeralds took two attempts. The first approach copied the host's emerald colours straight into the save card's palette, and the emeralds came out muddy or nearly black. The card's emerald art expects 3&K's own highlight and shadow pattern, and raw colours from another game don't fit it. The fix keeps 3&K's shading and changes the emerald colours to match the host game. Sonic 2 gets its purple emerald by hue-shifting the colours of one of 3&K's emerald frames. Sonic 1 has only six emeralds, so it gets a six-emerald ring instead of a seven-emerald ring with a gap.

A finished save lets you pick any zone. In the clip, that's Oil Ocean. The saves in the clip are test saves made for it.

## When a level expects a move you don't have

Lending Sonic 1's Sonic to Sonic 3 & Knuckles removes the spin dash. Marble Garden has a mechanism that expects it.

Marble Garden has dash triggers: blocks that set the platforms paired with them moving when you spin dash against them. The ROM checks for it directly. The trigger only arms when the touching player's animation is number 9, the spin dash. A test put a Sonic 1 Sonic at one of the triggers in Act 1 and had him run right and keep pushing. He stopped just short of the trigger, and none of the platforms behind it moved. That mechanism blocked forward progress.

The design required a test to prove the blockage before any change. Once that test showed it, the implementation kept the ROM's animation-9 check. A second path applies only to players who have no spin dash. Twelve frames of grounded pushing toward the trigger (a fifth of a second) open the same mechanism. That's long enough that brushing past doesn't count. The fallback doesn't check the zone, the donor's name or the route. It checks only for the missing ability, and native 3&K play is unchanged.

## Where it stops

Sonic 3 & Knuckles itself is in beta in 0.7.

![Knuckles, borrowed from Sonic 3 & Knuckles, clings to a wall in Sonic 1's Green Hill Zone next to a Crabmeat.](/news-assets/2026-12-06-feature-donation/knuckles-climb.png)

- 3&K characters in the older games are experimental. That includes Knuckles in Green Hill. The game-status guide marks Sonic 2's art and spin dash in Sonic 1, and the 3&K save screen in Sonic 1 and Sonic 2, as working.
- The available games, characters and sidekicks make for many routes. Being able to choose a combination doesn't mean anyone has tested it from start to finish.
- The donor sets the limits. Borrowing from Sonic 1 gives you Sonic alone, with no spin dash and no Super Sonic. Borrowing from Sonic 2 gives no insta-shield or elemental shields.
- Only 3&K lends a screen, and only its save screen.
- Donation mixes parts of two games. Knuckles in Sonic 2 has its own implementation, separate from donation. That built-in patch runs on Sonic 2 and Sonic 3 & Knuckles dumps, and a Sonic & Knuckles + Sonic 2 lock-on dump adds the extra Knuckles data on its chip.

Donation first ran on 22 February 2026, two Sonic 2 characters in Labyrinth Zone with the wrong colours underwater. Donation shipped in 0.4 in March; the borrowed save screen followed in April, after 0.5. Since then it has grown to cover all three games in every direction. The design notes on GitHub cover [the first fixes](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-02-22-cross-game-donation-fixes-design.md), [animation translation](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-03-19-cross-game-animation-donation-design.md), [the save screen previews](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-04-15-s1-s2-donated-data-select-preview-presentation-design.md) and [the Marble Garden fix](https://github.com/OpenGGF/OpenGGF/blob/develop/docs/architecture/designs/2026-07-12-mgz-no-spindash-donation-design.md). The code starts at [`CrossGameFeatureProvider`](https://github.com/OpenGGF/OpenGGF/blob/develop/src/main/java/com/openggf/game/CrossGameFeatureProvider.java).

Borrow from is in 0.7 now. You can find OpenGGF at [openggf.com](https://openggf.com/).

Join the [OpenGGF Discord](https://openggf.com/discord) for help and project news.

*OpenGGF is a fan project with no connection to Sega, and it contains no game files. You'll need dumps of games you own.*
