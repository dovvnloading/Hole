# HOLE

**[Launch the interactive simulation](https://dovvnloading.github.io/Hole/)**

Drag upward to look down on the disk. Then move just below its plane and watch the image of the far side switch from above the shadow to below it. Press **I** and sample the two sides of the disk to see how strongly their observed frequencies differ.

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

**Auto** adjusts resolution under load. On slower devices, dragging temporarily reduces the number of stars and lighting samples. These return as the camera settles. Pause for a sharper still, select **High** for more detail, or switch to **Eco** on a slower device. The first frame shown during startup is an image captured from the renderer. The running scene is generated locally.

## The model

The simulation uses a non-spinning Schwarzschild black hole of 100 million solar masses. A static observer sits at 48 Schwarzschild radii. Changing the camera angle moves between static viewpoints, and zoom changes focal length. Panning shifts the principal point of the camera. Flyby animates these camera settings.

- [Light paths](./field.js) use a fourth-order Runge–Kutta integrator, with dense sampling near the photon sphere. The solver tabulates inverse radius and the residual travel time for both legs of a turning ray.
- [WebGL optics](./optics.js) trace up to three disk crossings. Each crossing sees the rotating gas at its emission time. The renderer uses a relativistic thin-disk flux profile, blackbody spectra, Doppler and gravitational frequency shifts, and two images of point stars. It samples the narrow higher-order band across a pixel before adding lens scatter and tone mapping.
- [The browser renderer](./renderer.js) uses WebGL 2. Where supported, a [worker](./worker.js) renders off the input thread with a single frame in flight. The [Canvas fallback](./software.js) shares the orbit and spectrum tables and simplifies filtering, gas structure, stars and glow.
- [The camera and inspector](./main.js) use the same projection. The inspector reports the first emitting midplane intersection. Its measurements exclude texture, transparency, finite disk thickness and post-processing.

The [mathematical notes and Lean project](./formal/) cover 25 theorems about the real-valued equations and their assumptions. The JavaScript integrator, floating-point GPU operations and resulting images are outside the formal proof. Rotation of the spacetime, magnetohydrodynamics and a full radiative transfer calculation are outside this model.

## Run and verify

Open `index.html` directly, or run `python3 -m http.server 8000` in this directory and open [localhost](http://localhost:8000). All runtime assets use relative paths. No build step, API key or package install is required to run the app.

Run the [numerical and packaging tests](./test/field.test.cjs) with Node.js 20 or newer.

```sh
node --test test/*.test.cjs
```

The independent radial quadrature comparison uses 280 sample points. The largest observed relative differences were **0.00723% in radius** and **0.00155% in flight time**. These measurements describe the sampled CPU table. They give no worst-case guarantee between samples or for a rendered pixel. See [the proof instructions](./formal/#reproduce-the-checks) to build the mathematical model separately.

GitHub Pages serves the root of `gh-pages`. The release commit is shared with `main`. To publish a future tested commit from a local `main` branch, fast-forward the publishing branch with `git push origin main:gh-pages`.
