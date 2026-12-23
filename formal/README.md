# Optics in HOLE

[Open the simulation](https://dovvnloading.github.io/Hole/) · [Kerr theorems](./Kerr.lean) · [Schwarzschild theorems](./Schwarzschild.lean) · [Numerical tests](../test/kerr.test.cjs)

The simulator traces light around a spinning black hole. [Kerr.lean](./Kerr.lean) covers those equations with 53 theorems. [Schwarzschild.lean](./Schwarzschild.lean) covers the non-spinning model of the fallback renderers with 25 more. Lean checks all 78.

## The spinning black hole

Lengths and times are in units of $GM/c^2$ and $GM/c^3$. A ray has unit energy, axial angular momentum $\lambda$ and Carter constant $\eta$. Let $K=\eta+\lambda^2$, $\tilde K=\eta+(\lambda-a)^2$ and $u=1/r$. In Mino time $\tau$, with $d\lambda_{\rm affine}=(r^2+a^2\cos^2\theta)\,d\tau$, the solver integrates

$$
u''=(a^2-K)u+3\tilde K u^2-2a^2\eta u^3,\qquad
\mathbf n''=-(K+2a^2n_z^2)\mathbf n+a^2n_z\hat{\mathbf z}.
$$

The proofs start from the Kerr metric in Boyer–Lindquist coordinates and Hamilton's equations for $\Sigma$ times the null Hamiltonian. The names below link them to [kerr.js](../kerr.js) and [optics.js](../optics.js), which run the same formulas.

| Result | Theorems | Use in the simulation |
| --- | --- | --- |
| Conserved energy and axial momentum fix the rates of time and azimuth, and the null condition separates | `metric_det`, `conserved_rates`, `null_separates`, `carter_form` | Meaning of $\lambda$ and $\eta$ |
| Carter's constant is conserved along the polar motion | `polar_force`, `carter` | One set of constants per ray |
| The radial equation, with no square root and no special case at a turning point | `delta_slope`, `radial_force`, `radial_equation`, `potential_in_r`, `pull_in_r`, `potential_slope`, `null_first_integral`, `first_integral` | `pull` |
| The polar equation, with no division by $\sin\theta$ | `sphere_velocity`, `sphere_equation` | `swing` |
| The equation keeps $\mathbf n$ on the unit sphere and preserves $K$ and $\lambda$ | `constraint_vanishes`, `sphere_invariant`, `axial_invariant` | No renormalization during the trace |
| The state assigned to each pixel is a light ray | `camera_null` | `launch` |
| Position of the horizon, the closed forms of the divergent azimuth and time, and the regular remainder | `inner_root`, `horizon_factor`, `exterior`, `azimuth_primitive`, `time_primitive`, `regular_rate`, `clock_rates` | `horizon`, `singular`, `rates` |
| A positive `margin` means capture. A ray that turns around outside the horizon has a nonpositive one. A negative one gives a turning point before the critical radius | `margin_is_potential`, `fold_critical`, `mean_slope`, `turning_point`, `capture`, `turns` | `margin`, which finds the photon ring |
| Bardeen's constants of the spherical photon orbits are double roots | `spherical_orbit` | The critical curve |
| Zero spin gives the equations and the shadow of the other file | `spinless_energy`, `spinless_accel`, `spinless_critical` | Consistency of the two renderers |
| Four-velocity, energy and momentum of circular orbits, which are geodesics, and the frequency measured by moving gas | `equatorial_metric`, `circular_orbit`, `circular_geodesic`, `gas_frequency` | `circular`, `shift` |
| Stability of the orbits, the closed form of the innermost stable one and the fall inside it | `fall_slope`, `fall_curve`, `stability`, `cbrt_cube`, `isco_formula`, `plunge`, `plunge_norm` | `isco`, `flow` |
| The Page–Thorne flux: roots, weights, antiderivative, integrand and prefactor | `flux_roots`, `flux_weight`, `flux_derivative`, `flux_integrand`, `flux_factor` | `flux` |

The capture theorem holds for every spin up to the extremal one and every ray with $\tilde K>0$. Rays with $\tilde K=0$ follow the principal null directions.

### Outside the proof

These results concern real numbers. They do not cover rounding, the finite steps of the integrator, the GPU or the final image. The [numerical tests](../test/kerr.test.cjs) address those by comparison with an independent solver. A [test](../test/kerr.test.cjs) compares the definitions for the camera, the orbits and the fall with the JavaScript. The others, including `margin` in the shader, were matched by hand. The link between Hamilton's equations in Mino time and affinely parametrized geodesics is taken from the literature. The torque at the inner edge, the thickness of the gas, its turbulence, the grey atmosphere and the film response are modeling choices.

## The non-spinning black hole

This model drives the WebAssembly and Canvas fallbacks.

### Units and assumptions

Lengths are measured in Schwarzschild radii $R_s=2GM/c^2$ and times in $R_s/c$. The model fixes $M$ at 100 million solar masses, giving a time unit of about 985.1 seconds. The observer is static at $R=48$. The starting assumptions are the Schwarzschild exterior, conserved energy and angular momentum, null motion in an orbital plane and a disk of circular equatorial emitters. The file states the hypotheses of each result explicitly.

Let $u=1/r$, $v=du/d\phi$ and $b=L/E$ for a nonradial photon. The reduced equations are

$$
u'=v,\qquad v'=\tfrac32u^2-u,\qquad v^2+u^2(1-u)=1/b^2.
$$

The last expression is the invariant. Its potential reaches its unique maximum for $u\ge 0$ at $u=2/3$. This gives the photon sphere at $r=3/2$ and critical impact parameter $b_c=3\sqrt{3}/2$. The unstable orbit makes interpolation close to the shadow especially sensitive.

### What Lean checks

The names below link the assumptions in [Schwarzschild.lean](./Schwarzschild.lean) to [field.js](../field.js) and [optics.js](../optics.js).

| Result | Theorems | Use in the simulation |
| --- | --- | --- |
| Null constraint and conservation along differentiable solutions on an open connected interval, including at a turning point | `energy_from_null`, `first_integral` | `trace` integrates the second-order equation without dividing by radial velocity |
| Potential bound, unique maximum and critical impact | `peak_factor`, `peak`, `photon_sphere`, `unique_peak` | `critical`, `coordinate` and the division between capture and escape |
| Absence of a subcritical turn and existence and uniqueness of the outer supercritical root | `capture`, `outer_turn`, `unique_outer_turn` | Tables of escape angles and turning distances |
| Projection at a finite observer radius and initial energy | `off_axis`, `camera_energy` | `impact` and the initial state of `trace` |
| Disk-plane height vanishes at the chosen root and at each following half-turn | `disk_plane` | `inspect` and the fragment shader's crossing loop |
| Regular part of travel time on both legs and derivative of the radial distance term | `delay_rate`, `delay_outward`, `tortoise_derivative` | `trace`, `flight` and the shader function `orbit` |
| Massive-particle effective potential, radial stability boundary and angular velocity | `potential_slope`, `potential_curvature`, `isco`, `kepler` | Inner edge at $r=3$ and angular velocity $\Omega=1/\sqrt{2r^3}$ |
| Circular emitter normalization, axial bound, bounded Doppler denominator and algebra of bolometric transfer | `emitter_norm`, `axial_bound`, `doppler_bound`, `transfer` | `transfer` and the shader function `sheet` |
| Derivative of the Page–Thorne flux primitive and nonnegative integrated numerator outside the inner edge | `flux_derivative`, `flux_nonneg` | The analytic radial part of `flux` |

### Interpreting the inspector

Press **I** and click a point in the image. The crosshair stays on the selected screen position while the camera moves. An emission radius, frequency ratio, travel time and temperature appear when the ray meets the emitting midplane. The reported image order counts disk-plane crossings, including crossings inside the central gap. At exact edge-on alignment there is no unique first intersection for rays lying in the plane. Tilt the camera to measure a crossing.

For the photon travelling from gas to camera let $j=L_z/E$. The frequency ratio is

$$
g=\frac{\nu_{\rm obs}}{\nu_{\rm em}}=
\frac{\sqrt{(1-3/(2r))/(1-1/R)}}{1-\Omega j}.
$$

Values above one indicate a blueshift. The shader multiplies bolometric intensity by $g^4$ and evaluates the color at $gT_{\rm em}$. It integrates Planck spectra between 380 and 780 nm in 5 nm steps using analytic approximations to the CIE color matching functions. Intensity and temperature controls set an illustrative exposure and peak temperature.

The clock shows **Schwarzschild coordinate travel time**. With $r_* = r+\ln(r-1)$ the integrator stores the regular rate $b/(1+b|v|)$. The radial contribution is $r_*(R)-r_*(r)$ on the inbound leg of the backward trace. After turning at $r_p$ the code adds $2(r_*(r)-r_*(r_p))$. The gas texture is evaluated at the corresponding earlier emission time.

### What remains approximate

The formal results concern real numbers under the stated assumptions. They do not verify the numerical solver, the finite interpolation table, either rendering backend, or the final image. The renderer limits angular sweeps to $3\pi$ and samples the disk at up to three midplane crossings. The 4,096 by 768 table uses fourth-order integration and floating-point storage. The inner edge uses a zero-torque thin-disk profile. The taper from 13 to 19 radii, finite-height layer near edge-on, turbulent structure, opacity, stellar sky and camera effects are modeling choices. This model has no black hole spin or magnetic fluid simulation.

The time-dependent material model uses the circular angular frequency in the formal model. Orbital shear, blended emission fields, azimuthal variations in temperature, the disk atmosphere, finite exposure and pixel integration are numerical approximations. The portable kernel also quantizes the tabulated inverse radius and time residual. The inspector always reports the ideal midplane crossing from the original floating-point tables.

The independent test integrates in inverse radius using composite Simpson quadrature with 2,048 panels per segment. It bisects the outer turning root and uses $u=u_p-z^2$ to remove the square-root singularity there. Comparing those results with interpolated angular trajectories exercises different numerical methods. The [test output](../test/field.test.cjs) includes the largest differences and the inputs producing them.

## Reproduce the checks

Use Lean and Lake through [elan](https://github.com/leanprover/elan). The toolchain file selects Lean 4.19.0 and the manifest pins mathlib and its dependencies. From this directory on a machine with network access for initial dependency downloads, run

```sh
lake exe cache get
lake build Schwarzschild Kerr
lake env lean Audit.lean
```

[Audit.lean](./Audit.lean) prints the axiom dependencies of every theorem. In the checked build all 78 use only `propext`, `Classical.choice` and `Quot.sound`. The Node tests also check that the audit covers each theorem. Run `node --test test/*.test.cjs` at the repository root for those and the numerical comparisons.

## References

- [Eric Bruneton, A Real-time High-quality Rendering Algorithm for Black Holes](https://ebruneton.github.io/black_hole_shader/paper.pdf). Schwarzschild ray geometry and precomputed beam tracing.
- [Don N. Page and Kip S. Thorne, Disk-Accretion onto a Black Hole I](https://ui.adsabs.harvard.edu/abs/1974ApJ...191..499P/abstract). Relativistic thin-disk flux.
- [Chris Wyman, Peter-Pike Sloan and Peter Shirley, Simple Analytic Approximations to the CIE XYZ Color Matching Functions](https://jcgt.org/published/0002/02/01/). Visible-band color matching.
