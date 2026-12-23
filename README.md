# HOLE

An interactive black hole for the browser. Drag across the disk to see the light from its far side wrap around the shadow, or select **Flyby** for a moving view. The camera button exports a PNG without controls.

![A frame rendered in HOLE, with a luminous disk bending above and below the shadow](./horizon.webp)

## Run

Open `index.html` in a modern browser. The project has no build step, server dependency, external assets, or runtime downloads. For a local HTTP server, run `python3 -m http.server 8000` from the repository and open [localhost](http://localhost:8000).

For GitHub Pages, open [Settings → Pages](https://github.com/dovvnloading/Hole/settings/pages). Choose **Deploy from a branch**, select **main** and **/(root)**, then click **Save**. The expected project address after publication is [dovvnloading.github.io/Hole/](https://dovvnloading.github.io/Hole/). All paths are relative.

## Controls

| Action | Input |
| --- | --- |
| Orbit | Drag or use the arrow keys |
| Zoom | Scroll, pinch, or press + or − |
| Roll the camera | Shift-drag horizontally or use Settings → Camera |
| Play or pause | Space |
| Change speed | Select the speed next to the play button |
| Select a view | Free orbit, Auto orbit, Flyby, Edge-on, or Polar view |
| Reset camera | R |
| Open settings | S |
| Hide or restore controls | Tap the scene or press H |
| Fullscreen | F where supported |
| Ambient sound | M |
| Save a photograph | P |

Pause to inspect a frame at higher resolution. **Auto** adjusts the rendering resolution under sustained load. **Eco** limits pixel count, and **High** favors detail. The app starts paused when the browser requests reduced motion. Sound is synthesized locally with Web Audio and starts muted.

## How it works

- `field.js` integrates light paths in Schwarzschild geometry with fourth-order Runge–Kutta. For inverse radius u in Schwarzschild units, it solves u″ = 1.5u² − u as a function of swept angle. Sampling is densest near the photon capture threshold.
- `optics.js` uses the ray table to find up to three crossings of the disk plane per pixel. A turbulent gas texture rotates with a radius-dependent angular velocity. The shader adds color shifts, absorption, higher-order images, a lensed sky, and seven scales of bloom.
- `renderer.js` manages WebGL 2 resources. `software.js` uses the same ray table for a lower-detail Canvas 2D fallback.
- `main.js` controls the camera, gestures, and image capture. `sound.js` generates the ambient sound. The WebP is a frame from the renderer, shown while the first interactive frame loads.

This is a cinematic visualization of a non-spinning black hole. Gas dynamics, the near-edge-on plasma layer, sky layers, color, and lens effects are artistic approximations. The flyby moves the viewing angle and focal length while the observer stays at 48 Schwarzschild radii.

## Checks

Run `node --test test/*.test.cjs` with Node 20 or later. The tests check ray capture, escape angles, the turning point, resource paths, and script syntax. Node is optional for viewing the site.
