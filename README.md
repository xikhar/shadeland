# Shadeland

[Open it in your browser](https://xikhar.github.io/shadeland/)

![A painted tropical island with cliffs, beaches and palms, and the sculpting tools at the left](screenshot.jpg)

A hand-painted tropical island that you can reshape while you look at it. The land, the plants and the moving sea are generated in code and painted by WebGL 2 shaders. There is no framework, no library and no image or model file.

- **Sculpt:** raise, lower, push, smooth or flatten the land, lift cliffs, dig ponds. Waves, foam, shadows and plants follow the new shape.
- **Paint and place:** sand, meadow and bare rock, then stones, sea stacks, palms, trees, bushes and shells.
- **Look around:** drag to turn, Shift + right-drag to move, scroll to come closer, double-click to fly to a spot and back.
- **Keep it:** undo and redo, save in the browser, download as a file, or grow a new island from a seed.

Shadeland is made for desktop browsers with WebGL 2.

## Highlands

Open the studio panel (top right). **Highlands** replaces the island using the current seed, with a mountain chain, a lake, a river valley and a desert. Undo brings back the previous island. This uses the existing 256 m square, 1024 × 1024 heightfield.

- **Climate:** lower Snow line to reveal snow on gentler slopes (38 turns it off). Lake fill raises water towards the lowest outlet of each substantial hollow. Set it to zero for dry basins. Basins update after edits, not during a stroke.
- **Erode:** apply one pass of rainfall incision. Steeper slopes with more upstream cells lose more ground. Repeat to deepen gullies. This is not sediment transport or a live fluid simulation.
- **Sand:** broad patches on dry land raise ridges on release. Changing Wind angle turns the breeze and affects new dunes; old dunes are sculpted ground. Use Light → Wind to adjust strength. Slopes deflect grass and shelter the lake and sand.

Run the terrain and history checks with Node 22: `node --test test/*.mjs`.

## Run it locally

With [Node.js](https://nodejs.org) installed, run `node serve.mjs` and open the address it prints. There is nothing to install or build.

## License

[MIT](LICENSE)
