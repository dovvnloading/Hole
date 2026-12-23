# HOLE

**[Launch the interactive simulation](https://dovvnloading.github.io/Hole/)**

Drag down to raise the camera over the disk. Then move just below its plane and watch the image of the far side switch from above the shadow to below it. Press **I** and sample the two sides of the disk to see how strongly their observed frequencies differ.

[![A rendered frame of the accretion disk and its higher-order images](./horizon.webp)](https://dovvnloading.github.io/Hole/)

## Explore

| Action | Input |
| --- | --- |
| Orbit | Drag with a mouse or one finger, or use the arrow keys |
| Pan | Shift-drag, right-drag, middle-drag, Shift + arrows, or two fingers on a touch screen |
| Pan with one finger | Select **Free orbit → Pan**, then drag |
| Zoom about a point | Scroll there or pinch there. The + and − keys zoom about the frame center |
| Roll | Alt-drag horizontally or use **Settings → Camera** |
| Inspect a light ray | Press **I** or select the crosshair, then click or tap a point in the scene |
| Let the camera move | Select **Auto orbit** or **Flyby** from the camera menu |
| See a fixed angle | Select **Edge-on** or **Polar view** |
| Play or pause | Space or the playback button |
| Reset the camera | R |
| Light and camera settings | S |
| Hide or restore controls | H or tap the scene with the inspector closed |
| Fullscreen | F in supported browsers |
| Ambient audio | M |
| Save a PNG without controls | P or the camera button |

The default **1×** speed advances one simulated hour per second. Choose **Real time** for one second of Schwarzschild coordinate time per second of playback. Playback suspends while the tab is hidden. The simulation starts paused for browsers that request reduced motion. Sound is optional, synthesized locally, and initially muted.

Press **S** to see the active renderer, drawing-buffer resolution and recent frame rate. Dragging, panning and playback preserve the same resolution. **Auto** follows the display up to 2× pixel density and 8.29 megapixels on the GPU. **High** enables supersampling where the area limit permits. **Eco** uses 1× pixel density and fewer vertical samples on the GPU. The first image during startup is a frame captured from the renderer. The app builds its ray and gas tables in a background worker. On hardware WebGL, it starts a gentle camera orbit until you take control.

The app times a small render after shader warmup to detect slow WebGL drivers. Machines using software graphics can use a [WebAssembly renderer](./portable.js) that divides scan lines between workers. It keeps the camera stationary on startup so the workers can reuse the light paths while the gas moves. It limits the drawing buffer to 2.36 megapixels at up to 1.5× pixel density in Auto, and 4.19 megapixels in High or for a photo. Auto and High trace every pixel. Eco uses a staggered grid outside the critical annulus. At low frame rates, the compositor interpolates complete time samples when the camera is fixed or moving slowly in Auto orbit. It corrects for focal length and roll before blending and disables this interpolation during manual orbit changes. Settings reports the rate of newly computed frames, excluding interpolation. You can explicitly try [WebGL 2](https://dovvnloading.github.io/Hole/?renderer=webgl) or [WebAssembly](https://dovvnloading.github.io/Hole/?renderer=cpu). Performance depends on the device, viewport size and camera motion. The [Canvas compatibility mode](./software.js) is available when neither backend can start.

## The model

The simulation uses a non-spinning Schwarzschild black hole of 100 million solar masses. A static observer sits at 48 Schwarzschild radii. Changing the camera angle moves between static viewpoints, and zoom changes focal length. Panning shifts the principal point of the camera. Flyby animates these camera settings.

- [Light paths](./field.js) use a fourth-order Runge–Kutta integrator, with dense sampling near the photon sphere. The solver tabulates inverse radius and the residual travel time for both legs of a turning ray.
- [WebGL optics](./optics.js) trace up to three disk crossings. Each crossing sees the rotating gas at its emission time. The renderer uses a relativistic thin-disk flux profile, blackbody spectra, Doppler and gravitational frequency shifts, and two images of point stars. It samples the narrow higher-order band across a pixel before adding lens scatter and tone mapping.
- [Gas motion](./flow.js) starts with periodic fields distorted by a stream function. Three scales of structure advect at the circular orbital rate evaluated at each radius. Overlapping time windows preserve contrast as the shear builds up. The gas on each light path is sampled at its own emission time.
- [Image formation](./optics.js) uses atmosphere samples above and below the direct disk image, a finite exposure and a pixel footprint that includes differential rotation. The narrowest lensing bands are integrated in three annuli using projected boundaries from the orbit table. The [GPU pipeline](./renderer.js) applies a multiscale scattering filter to the scene light before tone mapping.
- [The portable kernel](./tools/transfer.c) uses a compressed version of the same light paths and a simpler gas field, sky, near-plane integral, opacity and lens model. Its [worker pool](./worker.js) caches emission times, radii and spectral shifts per intersection. With the camera fixed it only needs to evaluate the evolving source and form the image again.
- [The camera and inspector](./main.js) use the same projection. The inspector reports the first emitting midplane intersection. Its measurements exclude texture, transparency, finite disk thickness and post-processing.

The [mathematical notes and Lean project](./formal/) cover 25 theorems about the real-valued equations and their assumptions. The JavaScript integrator, floating-point GPU operations and resulting images are outside the formal proof. Rotation of the spacetime, magnetohydrodynamics and a full radiative transfer calculation are outside this model.

## Run and verify

Open `index.html` directly, or run `python3 -m http.server 8000` in this directory and open [localhost](http://localhost:8000). All runtime assets use relative paths. No build step, API key or package install is required to run the app.

Run the [numerical and packaging tests](./test/field.test.cjs) and the [motion and renderer tests](./test/motion.test.cjs) with Node.js 20 or newer.

```sh
node --test test/*.test.cjs
```

The independent radial quadrature comparison uses 280 sample points. The largest observed relative differences were **0.00723% in radius** and **0.00155% in flight time**. These measurements describe the sampled CPU table. They give no worst-case guarantee between samples or for a rendered pixel. See [the proof instructions](./formal/#reproduce-the-checks) to build the mathematical model separately.

The portable WebAssembly module is included. To rebuild it from the C source, run `tools/build.sh` with Zig 0.13.0 on the path. Serving over HTTP enables workers and WebAssembly.

GitHub Pages serves the root of `gh-pages`. The release commit is shared with `main`. To publish a future tested commit from a local `main` branch, fast-forward the publishing branch with `git push origin main:gh-pages`.
