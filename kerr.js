'use strict';
/* A spinning black hole in Kerr spacetime. Lengths and times are in units
   of the gravitational radius M = GM/c². One Schwarzschild radius is 2 M.

   Light paths use Mino time τ, where dλ = (r² + a² cos²θ) dτ separates the
   motion. Two substitutions keep every equation polynomial and regular:

     u = 1/r           u'' = (a² - K) u + 3 K̃ u² - 2 a² η u³
     n on the sphere   n'' = -(K + 2 a² n_z²) n + a² n_z ẑ

   K = η + λ² and K̃ = η + (λ - a)² come from Carter's constant η and the
   axial angular momentum λ per unit energy. Nothing special happens at the
   poles, at turning points or at the horizon. Azimuth and coordinate time
   diverge at the horizon, so the solver integrates only their regular parts
   and adds the closed-form remainder. optics.js runs the same steps in GLSL. */
const Kerr = (() => {
  const {sqrt,cos,sin,acos,cbrt,log,exp,abs,min,max,sign,hypot,atan2,PI} = Math;
  const MAX_SPIN = .998, RIM = 38, SIZE = 1024;
  // Scale height of the gas in M. Radiation supports the inner disk at a
  // nearly constant height, so it looks thinner toward the rim.
  const HEIGHT = .42;
  // Torque at the inner edge as a fraction of the angular momentum there.
  // Magnetised disk simulations find a few percent. Zero is Page-Thorne.
  const STRESS = .012;
  // The zoom of 1 matches a 48 Rs view of the non-spinning shadow.
  const FRAME = 1.5*sqrt(3)/48;

  const horizon = a => 1+sqrt(1-a*a);
  const inner = a => a*a/(1+sqrt(1-a*a));
  function isco(a) {
    const p=1+cbrt(1-a*a)*(cbrt(1+a)+cbrt(1-a)), q=sqrt(3*a*a+p*p);
    return 3+q-(a<0?-1:1)*sqrt((3-p)*(3+p+2*q));
  }
  // Equatorial circular geodesic, prograde with the disk. Spin may be negative.
  function circular(r,a) {
    const s=r**-1.5, n=sqrt(1-3/r+2*a*s);
    return {omega:1/(r**1.5+a), ut:(1+a*s)/n, energy:(1-2/r+a*s)/n,
      momentum:sqrt(r)*(1-2*a*s+a*a/(r*r))/n};
  }
  // Four-velocity (u^t, u^φ, u^r). Inside the innermost stable orbit the gas
  // falls on the geodesic that conserves the energy and momentum it had there.
  function flow(r,a) {
    const edge=isco(a);
    if (r>=edge) {
      const {ut,omega}=circular(r,a);
      return {ut,up:ut*omega,ur:0};
    }
    const {energy:E,momentum:L}=circular(edge,a), D=r*r-2*r+a*a;
    return {ut:((r*r+a*a+2*a*a/r)*E-2*a*L/r)/D, up:(2*a*E/r+(1-2/r)*L)/D,
      ur:-sqrt(2/(3*edge))*(edge/r-1)**1.5};
  }

  // Radiated flux per unit mass inflow. Page & Thorne (1974), equation 15n,
  // plus the homogeneous solution for a finite torque at the inner edge.
  function flux(r,a,stress=STRESS) {
    const edge=isco(a);
    if (r<edge) return 0;
    if (abs(a)<1e-5) a=1e-5;
    const x=sqrt(r), x0=sqrt(edge), t=acos(a)/3;
    const roots=[2*cos(t-PI/3),2*cos(t+PI/3),-2*cos(t)];
    let sum=x-x0-1.5*a*log(x/x0);
    for (let i=0;i<3;i++) {
      const p=roots[i], q=roots[(i+1)%3], s=roots[(i+2)%3];
      sum-=3*(p-a)**2/(p*(p-q)*(p-s))*log((x-p)/(x0-p));
    }
    const f=1.5*sum/(x*x*(x**3-3*x+2*a));
    const o=circular(r,a), i=circular(edge,a);
    const gradient=1.5*sqrt(r)*o.omega**2;
    const push=stress*i.momentum*(i.energy-i.omega*i.momentum);
    return max(0,f+push*gradient/(o.energy-o.omega*o.momentum)**2)/r;
  }

  const smooth = (a,b,x) => {const t=min(1,max(0,(x-a)/(b-a)));return t*t*(3-2*t);};
  // Radial structure sampled uniformly in log r. Row 0: effective temperature
  // relative to its maximum, u^t, u^φ, u^r. Row 1: column density, angular
  // speed, fractional inflow rate, and scale height over radius.
  function structure(a) {
    const edge=isco(a), start=horizon(a)*1.004, range=log(RIM/start);
    const out=new Float32Array(SIZE*8);
    let peak=0;
    for (let i=0;i<2000;i++) peak=max(peak,flux(edge*(1+i*.004),a));
    const atEdge=(flux(edge*1.0000001,a)/peak)**.25;
    for (let i=0;i<SIZE;i++) {
      const r=start*exp(range*i/(SIZE-1)), v=flow(r,a);
      let T,column=1-smooth(.12,.95,log(r/6)/log(RIM/6));
      if (r>=edge) T=(flux(r,a)/peak)**.25;
      else {
        // Mass conservation thins the falling gas. It cools along a radiative
        // adiabat, for which the effective temperature varies as Σ^(1/12).
        // The drift at the edge is slow, of order the viscosity times (H/r)².
        const thin=1e-4/(1e-4-v.ur)*edge/r;
        column=min(1,thin);
        T=atEdge*column**(1/12);
      }
      out.set([T,v.ut,v.up,v.ur],4*i);
      const height=HEIGHT*(.2+.8*max(0,1-sqrt(edge/r)));
      out.set([column,v.up/v.ut,-v.ur/(v.ut*r),height/r],4*(SIZE+i));
    }
    // The camera meters the gas at one radius, so that a change of spin does
    // not re-expose the whole picture.
    const meter=(flux(max(8,1.6*edge),a)/peak)**.25;
    return {data:out,start,range,edge,peak,meter};
  }

  // Visible radiance of a black body, from the Planck law and the CIE 1931
  // observer fits of Wyman, Sloan & Shirley (JCGT 2013). Linear sRGB on a
  // log temperature axis from 500 K to 64000 K. Luminance is 1 at 5000 K.
  const COLD=500, SPAN=log(128);
  function blackbody(T) {
    let x=0,y=0,z=0;
    const lobe=(l,c,a,b)=>exp(-.5*((l-c)*(l<c?a:b))**2);
    for (let l=380;l<=780;l+=5) {
      const f=1/(l**5*Math.expm1(14387769/(T*l)));
      x+=f*(.362*lobe(l,442,.0624,.0374)+1.056*lobe(l,599.8,.0264,.0323)-.065*lobe(l,501.1,.049,.0382));
      y+=f*(.821*lobe(l,568.8,.0213,.0247)+.286*lobe(l,530.9,.0613,.0322));
      z+=f*(1.217*lobe(l,437,.0845,.0278)+.681*lobe(l,459,.0385,.0725));
    }
    return [3.2406*x-1.5372*y-.4986*z,-.9689*x+1.8758*y+.0415*z,.0557*x-.204*y+1.057*z,y];
  }
  const unit = blackbody(5000)[3];
  const luminance = T => blackbody(T)[3]/unit;
  function spectrum() {
    const out=new Float32Array(SIZE*4);
    for (let i=0;i<SIZE;i++) {
      const c=blackbody(COLD*exp(SPAN*i/(SIZE-1)));
      for (let k=0;k<4;k++) out[4*i+k]=min(60000,max(0,c[k]/unit));
    }
    return out;
  }

  // Tangent of the view angle covered by one pixel.
  const pixel = (w,h,zoom) => FRAME/(.186*min(h,w*.82)*zoom);
  // Regular orthonormal frame of a zero-angular-momentum observer.
  // dir = (toward the hole, right, up), a unit vector.
  function launch(s,dir) {
    const a=s.spin, r=s.distance, c=sin(s.elevation), q=cos(s.elevation);
    const S=r*r+a*a*c*c, D=r*r-2*r+a*a, A=(r*r+a*a)**2-a*a*D*q*q;
    const radius=sqrt(A/S), E=sqrt(S*D/A)-2*a*r/A*radius*q*dir[1];
    const mp=radius*dir[1]/E, mt=-sqrt(S)*dir[2]/E;
    const cb=cos(s.bearing), sb=sin(s.bearing);
    const n=[q*cb,q*sb,c], m=[mt*c*cb-mp*sb,mt*c*sb+mp*cb,-mt*q];
    const lam=-q*mp, K=mt*mt+mp*mp-a*a*c*c;
    return {a,r,E,lam,K,eta:K-lam*lam,Kt:K-2*a*lam+a*a,n,m,u:1/r,w:sqrt(S*D)*dir[0]/(E*r*r)};
  }
  function aim(s,w,h,x,y) {
    const k=pixel(w,h,s.zoom), c=cos(s.roll), t=sin(s.roll);
    const dx=(x-w*(.5+s.pan[0]))*k, dy=(h*(.5-s.pan[1])-y)*k;
    const right=dx*c+dy*t, up=dy*c-dx*t, d=1/hypot(1,right,up);
    return [d,right*d,up*d];
  }

  // Divergent parts of azimuth and time: ∫ a/Δ dr and ∫ (r²+a²)/Δ dr.
  function singular(r,a) {
    const p=horizon(a), m=inner(a), k=1/(p-m);
    return [a*k*log((r-p)/(r-m)), r+2*k*(p*log((r-p)/2)-(m>0?m*log((r-m)/2):0))];
  }
  /* Follow a light path backwards from the camera. The visitor receives each
     step. Runge-Kutta-Nyström needs three polynomial evaluations per step. */
  function trace(ray,visit,{angle=.1,limit=2000}={}) {
    const {a,lam,K,Kt,eta}=ray, a2=a*a, p=horizon(a);
    const pull=u=>u*(a2-K+u*(3*Kt-2*a2*eta*u));
    const swing=n=>{const k=-(K+2*a2*n[2]*n[2]);return [k*n[0],k*n[1],k*n[2]+a2*n[2]];};
    const rates=(u,w,z)=>{
      const q=1+a2*u*u, d=Kt/max(1e-9,q-a*lam*u*u+abs(w));
      return [a*(d*u*u-1),q*d+a*(lam-a*(1-z*z))];
    };
    const h=angle/sqrt(K+9), origin=singular(ray.r,a);
    let {u,w}=ray, n=[...ray.n], m=[...ray.m], q=[0,0], f=rates(u,w,n[2]);
    let turn=w<0?origin:null;
    for (let i=0;i<limit;i++) {
      const k1=pull(u), k2=pull(u+h/2*w+h*h/8*k1), k3=pull(u+h*w+h*h/2*k2);
      const u1=u+h*w+h*h/6*(k1+2*k2), w1=w+h/6*(k1+4*k2+k3);
      const j1=swing(n), j2=swing(n.map((v,k)=>v+h/2*m[k]+h*h/8*j1[k]));
      const j3=swing(n.map((v,k)=>v+h*m[k]+h*h/2*j2[k]));
      const n1=n.map((v,k)=>v+h*m[k]+h*h/6*(j1[k]+2*j2[k]));
      const m1=m.map((v,k)=>v+h/6*(j1[k]+4*j2[k]+j3[k]));
      const um=.5*(u+u1)+h/8*(w-w1), wm=1.5*(u1-u)/h-.25*(w+w1);
      const zm=.5*(n[2]+n1[2])+h/8*(m[2]-m1[2]);
      const fm=rates(um,wm,zm), f1=rates(u1,w1,n1[2]);
      const q1=[0,1].map(k=>q[k]+h/6*(f[k]+4*fm[k]+f1[k]));
      if (w>=0 && w1<0) {
        const s=w/(w-w1), top=hermite(u,w,u1,w1,h,s);
        turn=singular(1/top,a);
      }
      const step={u,w,n,m,q,u1,w1,n1,m1,q1,h,turn,origin};
      if (visit?.(step)===false) return {stopped:true};
      if (u1<=0) {
        let s=u/(u-u1);
        for (let k=0;k<4;k++) s-=hermite(u,w,u1,w1,h,s)/(h*(w+(w1-w)*s));
        const e=n.map((v,k)=>hermite(v,m[k],n1[k],m1[k],h,s)), l=hypot(...e);
        const psi=q[0]+(q1[0]-q[0])*s+origin[0]-2*turn[0];
        const c=cos(psi), t=-sin(psi);
        return {captured:false,steps:i+1,direction:[(e[0]*c-e[1]*t)/l,(e[0]*t+e[1]*c)/l,e[2]/l]};
      }
      if (u1*p>=.9995) return {captured:true,steps:i+1};
      u=u1;w=w1;n=n1;m=m1;q=q1;f=f1;
    }
    return {captured:true,steps:limit};
  }
  function hermite(a,da,b,db,h,s) {
    const t=1-s;
    return t*t*(1+2*s)*a+s*s*(3-2*s)*b+h*s*t*(t*da-s*db);
  }
  // Boyer-Lindquist azimuth lag and light travel time at a point of a step.
  function clocks(step,u,w,s,a) {
    const x=singular(1/u,a), o=step.origin, q=step.q, p=step.q1;
    return [0,1].map(k=>q[k]+(p[k]-q[k])*s+(w>=0 ? o[k]-x[k] : o[k]+x[k]-2*step.turn[k]));
  }
  // Observed over emitted frequency for gas with the four-velocity flow(r).
  function shift(ray,u,w,v) {
    const D=1-2*u+ray.a*ray.a*u*u;
    return 1/(ray.E*(v.ut-ray.lam*v.up-w/D*v.ur));
  }
  // Every crossing of the equatorial plane between the horizon and the rim.
  function crossings(ray,options) {
    const hits=[], a=ray.a, p=horizon(a);
    let order=0;
    const end=trace(ray,step=>{
      const {u,w,n,m,u1,w1,n1,m1,h}=step;
      if (n[2]*n1[2]>0 || n[2]===0) return;
      let lo=0,hi=1;
      for (let i=0;i<48;i++) {
        const s=(lo+hi)/2;
        if (hermite(n[2],m[2],n1[2],m1[2],h,s)*n[2]>0) lo=s; else hi=s;
      }
      const s=(lo+hi)/2, x=hermite(u,w,u1,w1,h,s), r=1/x;
      const k=order++;
      if (!(x>1/RIM && r>p*1.004)) return;
      const y=w+(w1-w)*s, [psi,delay]=clocks(step,x,y,s,a);
      const phi=atan2(hermite(n[1],m[1],n1[1],m1[1],h,s),hermite(n[0],m[0],n1[0],m1[0],h,s))-psi;
      hits.push({r,phi,delay,order:k,g:shift(ray,x,y,flow(r,a))});
    },options);
    return {...end,hits};
  }

  // Ideal midplane measurement for the inspector.
  function inspect(s,w,h,x,y) {
    const ray=launch(s,aim(s,w,h,x,y)), out=crossings(ray,{angle:.05});
    const peak=inspect.spin===s.spin ? inspect.peak : structure(s.spin).peak;
    inspect.spin=s.spin;
    inspect.peak=peak;
    const edge=isco(s.spin), rim=flux(edge*1.0000001,s.spin);
    return {b:hypot(...ray.m),criticality:out.captured?'Captured':'Escaping',
      hits:out.hits.map(hit=>({...hit,image:min(hit.order,2),
        temperature:s.temperature*hit.g*((hit.r<edge?rim:flux(hit.r,s.spin))/peak)**.25}))};
  }

  return {MAX_SPIN,RIM,SIZE,HEIGHT,STRESS,FRAME,COLD,SPAN,horizon,inner,isco,circular,flow,flux,structure,
    blackbody,luminance,spectrum,pixel,launch,aim,singular,trace,crossings,shift,inspect,hermite};
})();
