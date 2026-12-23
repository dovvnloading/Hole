# HOLE

**[Launch the interactive simulation](https://dovvnloading.github.io/Hole/)**

Drag down to raise the camera over the disk. Then move just below its plane and watch the image of the far side switch from above the shadow to below it. Press **I** and sample the two sides of the disk to see how strongly their observed frequencies differ. Open **Settings → Hole** and change the spin to watch the inner edge of the disk follow the last stable orbit.

[![Gas orbiting the black hole while the camera rises over the disk. The far side of the disk appears bent above and below the shadow](./hole.gif)](https://dovvnloading.github.io/Hole/)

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

Press **S** to see the active renderer, drawing-buffer resolution and recent frame rate. **Auto** follows the display up to 2× pixel density and 8.29 megapixels. The output resolution stays fixed during playback and gestures. When the GPU cannot keep up, Auto traces fewer rays per frame, down to half in each direction, and rebuilds the full resolution from successive frames. Settings then shows the percentage of rays. **High** always traces every pixel and supersamples where the area limit permits. **Eco** traces fewer rays with fewer gas samples. A paused view keeps accumulating samples until it converges. The first image during startup is a frame captured from the renderer.

The app times a small render after shader warmup to detect slow WebGL drivers. Machines using software graphics get a [WebAssembly renderer](./portable.js) that divides scan lines between workers. It uses a lookup table for a **non-spinning** hole seen from 48 Schwarzschild radii, with simpler gas and sky, so the spin and distance controls are disabled there. You can explicitly try [WebGL 2](https://dovvnloading.github.io/Hole/?renderer=webgl) or [WebAssembly](https://dovvnloading.github.io/Hole/?renderer=cpu). The [Canvas compatibility mode](./software.js) is available when neither backend can start. Performance depends on the device, viewport size and camera motion.

## The model

The simulation shows a black hole of 100 million solar masses in Kerr spacetime. The spin runs from −0.998 (the disk orbits against the hole) through 0 to 0.998, the limit reached by a hole fed from a radiating disk. The default is 0.5. The camera belongs to an observer with zero angular momentum, 48 Schwarzschild radii away by default.

- [Light paths](./kerr.js) are integrated for every pixel of every frame. Mino time separates the motion, and two substitutions (inverse radius, and a unit vector on the sphere) leave polynomial equations that stay regular at the poles, turning points and horizon. The fourth-order integrator carries azimuth, frame dragging and light travel time.
- [The gas](./optics.js) is a volume. Each ray integrates emission and absorption through it. The solver uses the invariance of I/ν³, so Doppler shift, gravitational redshift, beaming and the change of optical depth with viewing direction all come from one frequency ratio. The vertical temperature profile is a grey atmosphere in radiative equilibrium, which darkens the limb.
- [The disk](./kerr.js) follows the Page–Thorne solution for its temperature, with a small torque at the inner edge as found in magnetised simulations. Inside the last stable orbit the gas falls along its exact geodesic, thins and fades.
- [Turbulence](./optics.js) moves with the gas. Overlapping generations of eddies follow the orbital motion at each radius, which winds them into trailing filaments. Small eddies turn over faster than large ones. Every sample is evaluated at the time its light was emitted. The eddies are procedural noise, not a magnetohydrodynamic simulation.
- [The sky](./tools/sky.py) is measured. The Milky Way comes from Gaia, and 238,881 stars with their positions, magnitudes and colors come from Hipparcos and Tycho-2, calibrated to one brightness scale. Fainter stars are statistical. Lensed stars brighten or fade with the area of their image, and the grid of stars gets coarser where the lens shrinks the sky. The sky is exposed much longer than the disk, which would hide it in a real photograph, and stars get 24 times the exposure of the clouds between them.
- [Higher-order images](./optics.js) of the disk crowd toward the critical curve and become thinner than a pixel. That curve stands still while the gas moves, so the pixels along it are averaged over more frames.
- [Colors](./kerr.js) are integrated from Planck spectra with the CIE 1931 observer. The peak temperature of the disk is a control, set to 4,100 K for its color. The real disk around a hole of this mass would peak in the ultraviolet and look blue-white.
- [The camera](./renderer.js) accumulates jittered samples along the motion of the gas, scatters a small part of the light across the lens and develops the result on a warm film response.
- [The inspector](./main.js) reports the first midplane crossing from the double-precision solver. Its measurements exclude texture, transparency, thickness and post-processing.

Radiation that the disk bends back onto itself, magnetic fields, scattering in the gas and polarisation are outside this model.

The [mathematical notes and Lean project](./formal/) cover 78 theorems about the real-valued equations and their assumptions. Of these, 53 derive the Kerr light paths, the critical curve, the orbits of the gas and its heating from the metric. The other 25 describe the non-spinning model of the fallbacks. The integrators, floating-point GPU operations and resulting images are outside the formal proof.

## Run and verify

Open `index.html` directly, or run `python3 -m http.server 8000` in this directory and open [localhost](http://localhost:8000). All runtime assets use relative paths. No build step, API key or package install is required to run the app.

Run the [Kerr tests](./test/kerr.test.cjs), the [fallback and packaging tests](./test/field.test.cjs) and the [motion and renderer tests](./test/motion.test.cjs) with Node.js 20 or newer.

```sh
node --test test/*.test.cjs
```

The Kerr solver is compared with a second integrator that shares none of its equations: the Hamiltonian in Cartesian Kerr–Schild coordinates. Over 29 disk crossings at four spins, the largest differences were **4.3 × 10⁻⁷** in relative radius, **2.7 × 10⁻⁵ rad** in azimuth and **8.6 × 10⁻⁴ GM/c³** in delay. The larger steps used on the GPU change the deflection by at most **2.4 × 10⁻⁴ rad** over 240 sampled rays, which is less than a pixel at 1920 × 1080.

For the fallback table, the independent radial quadrature comparison uses 280 sample points. The largest observed relative differences were **0.00723% in radius** and **0.00155% in flight time**. These measurements describe the sampled CPU table. They give no worst-case guarantee between samples or for a rendered pixel. See [the proof instructions](./formal/#reproduce-the-checks) to build the mathematical model separately.

The portable WebAssembly module is included. To rebuild it from the C source, run `tools/build.sh` with Zig 0.13.0 on the path. Serving over HTTP enables workers and WebAssembly.

### Continuous verification

[Verify optics](https://github.com/dovvnloading/Hole/actions/workflows/verify.yml) runs the numerical and animation tests and compiles the Lean project in a separate job. The audit matches the compiled theorems against the source and checks their axiom dependencies. It fails for a missing audit entry or any dependency outside `propext`, `Classical.choice` and `Quot.sound`.

[Render](https://github.com/dovvnloading/Hole/actions/workflows/render.yml) draws stills on Metal and Direct3D 11 and keeps them as artifacts for 14 days. It also runs the geodesic part of the shader for 23,040 pixels at four spins and compares every pixel with the double-precision solver. On Direct3D 11 no pixel disagreed about capture, and 99% of the radii agreed within 5 × 10⁻⁶.

[Browser measurements](https://github.com/dovvnloading/Hole/actions/workflows/browser.yml) runs Chrome on macOS and Linux for app changes on `main`. Each workflow can also be run from the Actions tab. All of them check out the repository at the run's commit. The browser job serves those files on the runner's loopback interface, so its results exclude GitHub Pages network latency.

The [browser test](./test/browser.cjs) measures a fixed camera and Auto orbit separately at 1920 × 1080 with default settings. It exercises drag takeover, pan, zoom, pause and resume. When the app picks the software path, a second test exercises the shaders at 640 × 360. The small test establishes shader compatibility only.

- On WebGL 2, the test polls a GPU fence once per browser animation tick. It counts at most one completed image per tick. On WebAssembly it counts new pixel buffers written to the connected canvases. Interpolated frames are excluded. Neither path measures physical screen scan-out.
- Each 1080p window lasts 60 seconds after warmup. The summary includes the average rate, the lowest one-second count and the 95th percentile interval between observed frames. Long gaps cause visible stutter even when the average rate looks good.
- Each run retains adapter details, screenshots and raw timing samples in the Actions artifacts for 14 days. Check the actual renderer before interpreting the numbers. A green check means the tests ran successfully. It does not certify a target frame rate or predict the performance of another machine.

### Publishing

GitHub Pages serves the root of `gh-pages`. Verification runs on `main` independently of the live site. To publish a future tested release, fast-forward `gh-pages` to the verified commit.
