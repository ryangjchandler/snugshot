# Snugshot

Design a 3D printed frame that fits your photo. Enter the photo's size, choose a stand, and export the parts ready to slice.

![Snugshot showing a photo booth strip in a red frame that leans back](docs/screenshot.png)

The frame is designed to hold together without glue or screws. The sides have slanted tabs that slide into the top from behind, so it can't lift off, and the top slides forwards when you want to change the photo.

## Print a frame

1. Measure the photo and enter its width and height.
2. Click **Export fit test** and print it. Slide the tab into each slot, find the one that grips, and set **Gap per side** to match. One notch is 0.05 mm, five is 0.25 mm.
3. Choose a stand: block, feet, lean or pedestal.
4. Export a 3MF with every part laid out on the bed, or a zip of STL files.
5. Slice with a 3 mm brim. The parts are designed to print without supports.
6. Open the **Assembly guide** and follow the steps.

The default design also needs a 1 mm clear sheet, such as acrylic, cut to the size of the photo. Set **Clear front** to 0 to leave it out.

Everything runs in the browser. Images you add are only for the preview and are never uploaded.

## Development

You need Node.js 22 (22.12 or later), 24 or 26.

```sh
npm install
npm run dev
```

`npm test` checks the frame geometry, including that the parts fit together, print without supports and stand up. `npm run build` writes a static site to `dist`.

| File | What it does |
| --- | --- |
| `src/frame.ts` | Builds the parts with [Manifold](https://github.com/elalish/manifold) |
| `src/scene.ts` | Draws the 3D view with [three.js](https://threejs.org) |
| `src/export.ts` | Writes the 3MF and STL files |
| `src/main.ts` | Connects the controls, undo history and exports |

## Licence

[MIT](LICENSE)
