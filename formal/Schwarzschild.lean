import Mathlib.Analysis.Calculus.Deriv.Inv
import Mathlib.Analysis.SpecialFunctions.Log.Deriv
import Mathlib.Analysis.Calculus.MeanValue
import Mathlib.Analysis.Calculus.Deriv.MeanValue
import Mathlib.Analysis.Calculus.Deriv.Pow
import Mathlib.Analysis.SpecialFunctions.Trigonometric.Basic
import Mathlib.Data.Real.Sqrt
import Mathlib.Tactic.Linarith
import Mathlib.Tactic.FieldSimp
import Mathlib.Tactic.Ring
import Mathlib.Tactic.Positivity

/-!
# Schwarzschild optics in units with 2GM = c = 1

The assumptions are the reduced equations of a null ray in its orbital plane,
and equatorial circular emitters in the exterior Schwarzschild metric.
Results below are about the real-valued model. They do not assume that
floating point operations or the finite sampling of the renderer are exact.
-/

namespace Hole
noncomputable section

def V (u : ℝ) : ℝ := u^2 * (1-u)
def accel (u : ℝ) : ℝ := (3/2)*u^2 - u
def energy (u v : ℝ) : ℝ := v^2 + V u
def critical : ℝ := 3 * Real.sqrt 3 / 2

/-- Real solutions of the orbit ODE conserve the first integral, even at
the turning point v = 0. No division by v is required. -/
theorem first_integral {U : Set ℝ} (ho : IsOpen U) (hc : IsPreconnected U)
    {u v : ℝ → ℝ}
    (hu : ∀ x ∈ U, HasDerivAt u (v x) x)
    (hv : ∀ x ∈ U, HasDerivAt v (accel (u x)) x)
    {x y : ℝ} (hx : x ∈ U) (hy : y ∈ U) :
    energy (u x) (v x) = energy (u y) (v y) := by
  let E := fun t => energy (u t) (v t)
  have d : ∀ t ∈ U, HasDerivAt E 0 t := by
    intro t ht
    have d1 := hu t ht
    have d2 := hv t ht
    have h := (d2.pow 2).add ((d1.pow 2).mul (d1.const_sub 1))
    unfold accel at h
    convert h using 1
    norm_num
    ring
  exact ho.is_const_of_deriv_eq_zero hc
    (fun t ht => (d t ht).differentiableAt.differentiableWithinAt)
    (fun t ht => (d t ht).deriv) hx hy

theorem peak_factor (u : ℝ) : 4/27 - V u = (u-2/3)^2 * (u+1/3) := by
  unfold V
  ring

theorem peak (u : ℝ) (hu : 0 ≤ u) : V u ≤ 4/27 := by
  rw [← sub_nonneg, peak_factor]
  positivity

theorem photon_sphere : V (2/3) = 4/27 ∧ accel (2/3) = 0 ∧
    (1 / (2/3) : ℝ) = 3/2 ∧ critical^2 = 27/4 := by
  unfold V accel critical
  rw [div_pow (3 * Real.sqrt 3), mul_pow, Real.sq_sqrt (by norm_num : (0 : ℝ) ≤ 3)]
  norm_num

theorem unique_peak (u : ℝ) (hu : 0 ≤ u) (h : V u = 4/27) : u = 2/3 := by
  have h0 := peak_factor u
  rw [h, sub_self, eq_comm, mul_eq_zero] at h0
  rcases h0 with h0 | h0
  · nlinarith [sq_nonneg (u-2/3)]
  · linarith

/-- A ray with squared impact below the critical value cannot turn around. -/
theorem capture {u v b : ℝ} (hu : 0 ≤ u) (hb : 0 < b)
    (hc : b^2 < 27/4) (he : energy u v = 1 / b^2) : 0 < v^2 := by
  have bound : 4/27 < 1 / b^2 := (lt_div_iff₀ (by positivity)).mpr (by linarith)
  unfold energy at he
  linarith [peak u hu]

/-- A supercritical ray from infinity has an outer turning root. -/
theorem outer_turn {b : ℝ} (hc : 27/4 < b^2) :
    ∃ u ∈ Set.Ioo (0 : ℝ) (2/3), energy u 0 = 1/b^2 := by
  have hb : 0 < b^2 := by linarith
  have ha : V 0 < 1/b^2 := by
    simp only [V, zero_pow (by decide : 2 ≠ 0), zero_mul]
    positivity
  have hd : 1/b^2 < V (2/3) := by
    rw [photon_sphere.1]
    exact (div_lt_iff₀ hb).mpr (by linarith)
  have cont : Continuous V := (continuous_id.pow 2).mul (continuous_const.sub continuous_id)
  obtain ⟨x, hx, eq⟩ := intermediate_value_Icc (by norm_num : (0:ℝ) ≤ 2/3)
    cont.continuousOn (Set.mem_Icc.mpr ⟨ha.le,hd.le⟩)
  refine ⟨x, ⟨lt_of_le_of_ne hx.1 ?_, lt_of_le_of_ne hx.2 ?_⟩, ?_⟩
  · intro he
    rw [he, eq] at ha
    exact lt_irrefl _ ha
  · intro he
    rw [← he,eq] at hd
    exact lt_irrefl _ hd
  · simpa [energy] using eq

/-- Initial state for a static observer at R, where s is the sine of
the angle to the inward radial direction and b is the impact parameter. -/
theorem camera_energy {s b R : ℝ} (hR : 1 < R) (hs : 0 < s) (hs' : s ≤ 1)
    (h : b^2 * (1-1/R) = R^2*s^2) :
    energy (1/R) (Real.sqrt (1/b^2 - V (1/R))) = 1/b^2 := by
  have hr : 0 < R := by linarith
  have hb : 0 < b^2 := by
    by_contra! hn
    have h0 : b^2 = 0 := le_antisymm hn (sq_nonneg b)
    rw [h0,zero_mul] at h
    exact (ne_of_gt (by positivity : 0 < R^2*s^2)) h.symm
  have he : b^2 * V (1/R) = s^2 := by
    unfold V
    rw [← mul_left_comm, h]
    field_simp
  unfold energy
  rw [Real.sq_sqrt]
  · ring
  · rw [sub_nonneg, le_div_iff₀ hb, mul_comm, he]
    nlinarith

/-- Rationalization used when integrating the residual light-travel time.
Subtracting the radial flight time removes the near-axis singularity. -/
theorem delay_rate {b u v : ℝ} (hb : b ≠ 0) (hu : V u ≠ 0)
    (hv : 1+b*v ≠ 0) (he : energy u v = 1/b^2) :
    (1/b-v) / V u = b / (1+b*v) := by
  unfold energy at he
  rw [eq_div_iff (by positivity)] at he
  field_simp
  linarith

/-- Marginal stability at r = 3 for the time-like effective potential.
These are its first and second radial derivative expressions at fixed L². -/
def slope (r l2 : ℝ) := 1/r^2 - 2*l2/r^3 + 3*l2/r^4
def curvature (r l2 : ℝ) := -2/r^3 + 6*l2/r^4 - 12*l2/r^5

theorem isco (r : ℝ) (hr : 3/2 < r) :
    slope r (r^2/(2*r-3)) = 0 ∧
    (0 ≤ curvature r (r^2/(2*r-3)) ↔ 3 ≤ r) := by
  have hp : 0 < r := by linarith
  have hd : 0 < 2*r-3 := by linarith
  constructor
  · unfold slope
    field_simp
    ring
  · have h : curvature r (r^2/(2*r-3)) = 2*(r-3)/(r^3*(2*r-3)) := by
      unfold curvature
      field_simp
      ring
    rw [h, le_div_iff₀ (by positivity)]
    constructor <;> intro <;> linarith

/-- Normalizing a circular Keplerian four-velocity gives the inverse
squared time component, used in the frequency shift. -/
theorem emitter_norm (r w : ℝ) (hr : 0 < r) (hw : w^2 = 1/(2*r^3)) :
    (1-1/r)-r^2*w^2 = 1-3/(2*r) := by
  rw [hw]
  field_simp
  ring

/-- Bound the longitudinal shift by using the total-angular-momentum
constraint at a ray hit. Here j is the signed axial angular momentum / E. -/
theorem doppler_bound (r w j : ℝ) (hr : 3 ≤ r)
    (hw : w^2 = 1/(2*r^3)) (hj : j^2*(r-1) ≤ r^3) :
    1/2 ≤ 1-w*j ∧ 1-w*j ≤ 3/2 := by
  have hp : 0 < r := by linarith
  have hs : (w*j)^2 ≤ 1/4 := by
    rw [mul_pow, hw, div_mul_eq_mul_div, div_le_iff₀ (by positivity)]
    nlinarith [mul_nonneg (sq_nonneg j) (sub_nonneg.mpr hr)]
  constructor <;> nlinarith [sq_nonneg (w*j-1/2),sq_nonneg (w*j+1/2)]

/-- Substitute the conserved quantities of a null ray in its orbital
plane. Radial velocity dr/dλ = -L du/dφ and impact b = L/E. -/
theorem energy_from_null {u v E L : ℝ} (_hE : E ≠ 0) (hL : L ≠ 0)
    (hnull : (-L*v)^2 + (1-u)*L^2*u^2 = E^2) :
    energy u v = 1/(L/E)^2 := by
  unfold energy V
  field_simp
  linarith

/-- The off-axis image-plane projection has the same impact parameter
as a local static observer measuring sin² α = p²/(R²+p²). -/
theorem off_axis {R p : ℝ} (hr : 1 < R) :
    (p^2 / ((1-1/R)*(1+(p/R)^2))) * (1-1/R) =
    R^2 * (p^2/(R^2+p^2)) := by
  have hr0 : 0 < R := by linarith
  have f : 0 < 1-1/R := by rw [sub_pos, div_lt_iff₀ hr0]; linarith
  rw [mul_comm (1-1/R) (1+(p/R)^2), ← div_div, div_mul_cancel₀ _ f.ne']
  field_simp
  ring

/-- The camera's disk intersection root and every subsequent half-turn
have exactly zero height. The oriented pair is normalized by its norm g. -/
theorem disk_plane (s q phi g : ℝ) (hc : Real.cos phi = -q/g)
    (hs : Real.sin phi = s/g) (n : ℕ) :
    s*Real.cos (phi+n*Real.pi) + q*Real.sin (phi+n*Real.pi) = 0 := by
  induction n with
  | zero =>
    simp only [Nat.cast_zero,zero_mul,add_zero,hc,hs]
    ring
  | succ n ih =>
    rw [Nat.cast_succ, add_mul, one_mul, ← add_assoc, Real.cos_add_pi, Real.sin_add_pi]
    linarith

/-- The velocity factor and g^4 bolometric transfer combine to the same
energy ratio as measuring the local emission and observation frequencies. -/
theorem transfer {g E f a d : ℝ} (ha : 0 < a) (hf : 0 < f) (hd : 0 < d)
    (obs : g = (E / Real.sqrt f) / (E*d / Real.sqrt a)) (hE : 0 < E) :
    g^4 = a^2/(f^2*d^4) := by
  have h1 := Real.sqrt_pos.mpr ha
  have h2 := Real.sqrt_pos.mpr hf
  have h : g^2 = a/(f*d^2) := by
    rw [obs, div_pow, div_pow, div_pow, mul_pow, Real.sq_sqrt ha.le, Real.sq_sqrt hf.le]
    field_simp
    ring
  rw [show (4:ℕ) = 2*2 by decide, pow_mul, h, div_pow, mul_pow, ← pow_mul]

/-- On the outward leg v ≤ 0. Subtract the outward radial flight
instead of the inward one, so both legs use b / (1 + b |v|). -/
theorem delay_outward {b u v : ℝ} (hb : 0 < b) (hu : V u ≠ 0)
    (hv : v ≤ 0) (he : energy u v = 1/b^2) :
    (1/b+v) / V u = b / (1+b*|v|) := by
  have hpos : 0 < 1+b*|v| := by positivity
  rw [abs_of_nonpos hv] at hpos ⊢
  rw [show 1/b+v = 1/b - -v by ring]
  apply delay_rate hb.ne' hu hpos.ne'
  simpa [energy] using he

/-- The radial light-travel term uses the exact tortoise distance. -/
theorem tortoise_derivative {r : ℝ} (hr : 1 < r) :
    HasDerivAt (fun x : ℝ => x + Real.log (x-1)) (r/(r-1)) r := by
  have h : 0 < r-1 := by linarith
  have d := hasDerivAt_id' r
  have dl := (d.sub_const 1).log h.ne'
  convert d.add dl using 1
  field_simp

/-- First derivative of the massive-particle effective potential at
fixed squared angular momentum. -/
theorem potential_slope {r : ℝ} (l2 : ℝ) (hr : 0 < r) :
    HasDerivAt (fun x : ℝ => (1-1/x)*(1+l2/x^2)) (slope r l2) r := by
  have dx := hasDerivAt_id' r
  have d := (hasDerivAt_const r (1:ℝ)).div dx hr.ne'
  have de := (hasDerivAt_const r l2).div (dx.pow 2) (by positivity)
  convert (d.const_sub 1).mul (de.const_add 1) using 1
  unfold slope
  norm_num
  field_simp
  ring

/-- Second derivative used by the ISCO stability test. -/
theorem potential_curvature {r : ℝ} (l2 : ℝ) (hr : 0 < r) :
    HasDerivAt (fun x : ℝ => slope x l2) (curvature r l2) r := by
  have dx := hasDerivAt_id' r
  have d1 := (hasDerivAt_const r (1:ℝ)).div (dx.pow 2) (by positivity)
  have d2 := (hasDerivAt_const r (2*l2)).div (dx.pow 3) (by positivity)
  have d3 := (hasDerivAt_const r (3*l2)).div (dx.pow 4) (by positivity)
  convert (d1.sub d2).add d3 using 1
  unfold curvature
  norm_num
  field_simp
  ring

/-- The zero-torque flux numerator is an antiderivative of the reduced
Page–Thorne integrand. The lower integration limit is sqrt(6). -/
def primitive (x : ℝ) :=
  x - (Real.sqrt 3)/2 * Real.log ((x-Real.sqrt 3)/(x+Real.sqrt 3))

theorem flux_derivative {x : ℝ} (hx : Real.sqrt 3 < x) :
    HasDerivAt primitive ((x^2-6)/(x^2-3)) x := by
  have h3 : 0 < Real.sqrt 3 := by positivity
  have hsq := Real.sq_sqrt (by norm_num : (0:ℝ) ≤ 3)
  have hp : 0 < x+Real.sqrt 3 := by linarith
  have hm : 0 < x-Real.sqrt 3 := by linarith
  have he : 0 < x^2-3 := by nlinarith [mul_pos hp hm]
  have dx := hasDerivAt_id' x
  have q := (dx.sub_const (Real.sqrt 3)).div (dx.add_const (Real.sqrt 3)) hp.ne'
  have l := q.log (div_ne_zero hm.ne' hp.ne')
  convert dx.sub (l.const_mul (Real.sqrt 3 / 2)) using 1
  field_simp
  ring_nf
  nlinarith [congrArg (fun z : ℝ => x^2*z) hsq]

/-- On the outer branch the turning root from outer_turn is unique. -/
theorem unique_outer_turn {x y : ℝ} (hx : x ∈ Set.Ioo (0 : ℝ) (2/3))
    (hy : y ∈ Set.Ioo (0 : ℝ) (2/3)) (h : V x = V y) : x = y := by
  have xpos := hx.1
  have ypos := hy.1
  have pos : 0 < x+y-x^2-x*y-y^2 := by
    nlinarith [mul_pos xpos (sub_pos.mpr hx.2), mul_pos ypos (sub_pos.mpr hy.2),
      sq_nonneg (x-y)]
  apply sub_eq_zero.mp
  apply (mul_eq_zero.mp (show (x-y)*(x+y-x^2-x*y-y^2) = 0 by
    unfold V at h
    linarith)).resolve_right pos.ne'

/-- The angular momentum hypothesis of doppler_bound follows from the
null first integral and the axial projection j² ≤ b². -/
theorem axial_bound {r v b j : ℝ} (hr : 1 < r) (hb : 0 < b)
    (he : energy (1/r) v = 1/b^2) (hj : j^2 ≤ b^2) :
    j^2*(r-1) ≤ r^3 := by
  have hp : 0 < r := by linarith
  have hv : V (1/r) ≤ 1/b^2 := by
    unfold energy at he
    linarith [sq_nonneg v]
  have eq : V (1/r) = (r-1)/r^3 := by
    unfold V
    field_simp
    left
    ring
  rw [eq, div_le_div_iff₀ (by positivity) (by positivity), one_mul, mul_comm] at hv
  exact (mul_le_mul_of_nonneg_right hj (by linarith : 0 ≤ r-1)).trans hv

/-- Circular angular momentum from isco, with E² equal to the massive
effective potential, yields the angular velocity used to advect gas. -/
theorem kepler {r L E : ℝ} (hr : 3 ≤ r) (hl : L^2 = r^2/(2*r-3))
    (he : E^2 = (1-1/r)*(1+L^2/r^2)) :
    (L*(1-1/r)/(r^2*E))^2 = 1/(2*r^3) := by
  have hp : 0 < r := by linarith
  have hd : 0 < 2*r-3 := by linarith
  have hf : 0 < 1-1/r := by rw [sub_pos, div_lt_iff₀ hp]; linarith
  have he' : 0 < E^2 := by
    rw [he]
    exact mul_pos hf (by positivity)
  rw [div_pow, mul_pow, mul_pow, div_eq_div_iff (by positivity) (by positivity), he, hl]
  field_simp
  ring

/-- On the emitting side of the ISCO the untruncated Page–Thorne
numerator is nonnegative. The equality at the inner edge is exact. -/
theorem flux_nonneg {x : ℝ} (hx : Real.sqrt 6 ≤ x) :
    0 ≤ primitive x - primitive (Real.sqrt 6) := by
  have h36 : Real.sqrt 3 < Real.sqrt 6 :=
    Real.sqrt_lt_sqrt (by norm_num) (by norm_num)
  have hd : ∀ z ∈ Set.Ici (Real.sqrt 6),
      HasDerivAt primitive ((z^2-6)/(z^2-3)) z :=
    fun _ hz => flux_derivative (h36.trans_le hz)
  have hm : MonotoneOn primitive (Set.Ici (Real.sqrt 6)) := by
    apply monotoneOn_of_deriv_nonneg (convex_Ici _)
    · exact fun z hz => (hd z hz).continuousAt.continuousWithinAt
    · exact fun z hz => (hd z (interior_subset hz)).differentiableAt.differentiableWithinAt
    · intro z hz
      have hz' : Real.sqrt 6 ≤ z := interior_subset hz
      rw [(hd z hz').deriv]
      have h6 : 6 ≤ z^2 := by
        nlinarith [Real.sq_sqrt (by norm_num : (0:ℝ) ≤ 6), Real.sqrt_nonneg (6:ℝ)]
      exact div_nonneg (by linarith) (by linarith)
  exact sub_nonneg.mpr (hm (Set.left_mem_Ici) hx hx)

end
end Hole
