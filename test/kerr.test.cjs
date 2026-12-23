'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const {Kerr,Field,Sky}=new Function(['field.js','kerr.js','sky.js'].map(read).join('\n')+'\nreturn {Kerr,Field,Sky};')();
const near=(a,b,tolerance,label='')=>assert.ok(Math.abs(a-b)<=tolerance,`${label} ${a} vs ${b}`);
const spins=[-.95,-.5,0,.3,.7,.9,.998];
const view={elevation:.31,bearing:.4,roll:0,zoom:1,pan:[0,0],distance:96,spin:.7,temperature:4950};

test('horizon and innermost stable orbit match published values',()=>{
  // Bardeen, Press & Teukolsky (1972) and Thorne (1974)
  for (const [a,r] of [[0,6],[.5,4.2330],[.9,2.3209],[.998,1.2370],[-.9,8.7174]]) near(Kerr.isco(a),r,1e-3,'isco '+a);
  near(Kerr.horizon(.998),1.0632,1e-4);
  for (const a of spins) {
    const r=Kerr.isco(a), e=1e-4;
    // The energy of circular orbits is stationary at the marginal orbit.
    near((Kerr.circular(r+e,a).energy-Kerr.circular(r-e,a).energy)/(2*e),0,1e-4,'dE '+a);
  }
});

test('gas four-velocities are normalised outside and inside the last stable orbit',()=>{
  for (const a of spins) for (const f of [1.02,1.15,1.5,2.2,4,9,20]) {
    const r=Kerr.horizon(a)*f, v=Kerr.flow(r,a), D=r*r-2*r+a*a;
    const norm=-(1-2/r)*v.ut**2-4*a/r*v.ut*v.up+(r*r+a*a+2*a*a/r)*v.up**2+r*r/D*v.ur**2;
    near(norm,-1,1e-7*v.ut**2,'spin '+a+' r '+r);
    assert.ok(v.ur<=0 && v.ut>1);
  }
});

test('closed-form disk flux agrees with the conservation-law integral',()=>{
  for (const a of spins) {
    const edge=Kerr.isco(a);
    for (const r of [1.1,1.6,3,6].map(f=>f*edge)) {
      // Page & Thorne equation 15d: integrate (E - ΩL) dL outward.
      let sum=0; const N=4000;
      for (let i=0;i<N;i++) {
        const x=edge+(r-edge)*(i+.5)/N, e=1e-5, o=Kerr.circular(x,a);
        const dL=(Kerr.circular(x+e,a).momentum-Kerr.circular(x-e,a).momentum)/(2*e);
        sum+=(o.energy-o.omega*o.momentum)*dL*(r-edge)/N;
      }
      const o=Kerr.circular(r,a), slope=1.5*Math.sqrt(r)*o.omega**2;
      const F=slope*sum/(o.energy-o.omega*o.momentum)**2/r;
      near(Kerr.flux(r,a,0)/F,1,2e-3,'spin '+a+' r '+r);
    }
    assert.ok(Kerr.flux(edge*1.000001,a)>0,'a finite torque heats the edge');
  }
});

// Independent reference: Hamiltonian motion in Cartesian Kerr-Schild
// coordinates with numerical metric derivatives. It shares no equations,
// coordinates or constants of motion with the solver under test.
function reference(ray,step) {
  const {a}=ray, r=ray.r, D=r*r-2*r+a*a;
  const c=ray.n[2], s=Math.hypot(ray.n[0],ray.n[1]), p0=Math.atan2(ray.n[1],ray.n[0]);
  const shape=(x,y,z)=>{
    const d=x*x+y*y+z*z-a*a, r2=(d+Math.sqrt(d*d+4*a*a*z*z))/2, r=Math.sqrt(r2);
    return {r,f:2*r2*r/(r2*r2+a*a*z*z),l:[(r*x+a*y)/(r2+a*a),(r*y-a*x)/(r2+a*a),z/r]};
  };
  const [lag,star]=Kerr.singular(r,a);
  const phi=p0+lag, cp=Math.cos(phi), sp=Math.sin(phi);
  const x=[(r*cp-a*sp)*s,(r*sp+a*cp)*s,r*c];
  // Physical momentum with unit energy, from the backward ray.
  const mt=(ray.m[0]*Math.cos(p0)+ray.m[1]*Math.sin(p0))*c-ray.m[2]*s;
  const target=[ray.w*r*r/D+2*r/D-ray.lam*a/D,-mt,ray.lam];
  const J=[[cp*s,sp*s,c],[(r*cp-a*sp)*c,(r*sp+a*cp)*c,-r*s],[-x[1],x[0],0]];
  const det=(m)=>m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
  const whole=det(J);
  const p=[0,1,2].map(k=>det(J.map((row,i)=>row.map((v,j)=>j===k?target[i]:v)))/whole);
  const energy=(x,p)=>{const {f,l}=shape(...x),k=1+l[0]*p[0]+l[1]*p[1]+l[2]*p[2];return .5*(-1+p[0]**2+p[1]**2+p[2]**2-f*k*k);};
  near(energy(x,p),0,1e-9,'null condition');
  const slope=y=>{
    const x=y.slice(0,3), p=y.slice(3,6), {f,l}=shape(...x), k=1+l[0]*p[0]+l[1]*p[1]+l[2]*p[2];
    const out=[p[0]-f*k*l[0],p[1]-f*k*l[1],p[2]-f*k*l[2]];
    for (let i=0;i<3;i++) {
      const e=1e-5, u=[...x], v=[...x]; u[i]+=e; v[i]-=e;
      out.push(-(energy(u,p)-energy(v,p))/(2*e));
    }
    out.push(1+f*k);
    return out;
  };
  let y=[...x,...p,0];
  const hits=[];
  for (let i=0;i<60000 && hits.length<2;i++) {
    const {r}=shape(y[0],y[1],y[2]);
    if (r<Kerr.horizon(a)*1.05 || r>140) break;
    const h=-step*r;
    const add=(v,k,h)=>v.map((q,i)=>q+h*k[i]);
    const k1=slope(y),k2=slope(add(y,k1,h/2)),k3=slope(add(y,k2,h/2)),k4=slope(add(y,k3,h));
    const next=y.map((v,i)=>v+h/6*(k1[i]+2*k2[i]+2*k3[i]+k4[i]));
    if (next[2]*y[2]<0) {
      // Newton iteration on the step length lands exactly on the plane.
      let g=h*y[2]/(y[2]-next[2]), z;
      for (let j=0;j<5;j++) {
        const a2=slope(add(y,k1,g/2)),a3=slope(add(y,a2,g/2)),a4=slope(add(y,a3,g));
        z=y.map((v,i)=>v+g/6*(k1[i]+2*a2[i]+2*a3[i]+a4[i]));
        g-=z[2]/slope(z)[2];
      }
      const {r}=shape(z[0],z[1],z[2]), [d,q]=Kerr.singular(r,a);
      hits.push({r,phi:Math.atan2(z[1],z[0])-Math.atan2(a,r)-d,delay:-(z[6]-(q-r)+(star-ray.r))});
    }
    y=next;
  }
  return hits;
}
test('ray crossings match an independent Hamiltonian integration in Kerr-Schild coordinates',t=>{
  let count=0, worst={r:0,phi:0,delay:0};
  for (const spin of [-.9,.4,.7,.95]) for (const [x,y] of [[-.03,.045],[.05,.06],[.075,-.03],[-.07,.02],[.02,.085],[-.05,-.07]]) {
    const d=1/Math.hypot(1,x,y);
    const ray=Kerr.launch({...view,spin},[d,x*d,y*d]);
    const mine=Kerr.crossings(ray,{angle:.05}).hits;
    for (const [i,hit] of reference(ray,.004).entries()) {
      const h=mine.find(h=>h.order===i);
      if (!h) { assert.ok(hit.r>Kerr.RIM || hit.r<Kerr.horizon(spin)*1.06); continue; }
      const turn=(h.phi-hit.phi)/(2*Math.PI);
      worst.r=Math.max(worst.r,Math.abs(h.r/hit.r-1));
      worst.phi=Math.max(worst.phi,Math.abs(turn-Math.round(turn))*2*Math.PI);
      worst.delay=Math.max(worst.delay,Math.abs(h.delay-hit.delay));
      count++;
    }
  }
  t.diagnostic(JSON.stringify({count,worst}));
  assert.ok(count>=20,'crossings '+count);
  assert.ok(worst.r<2e-5 && worst.phi<1e-4 && worst.delay<2e-3,JSON.stringify(worst));
});

test('capture follows the roots of the radial potential, and the shadow is Bardeen\'s',()=>{
  let captured=0, escaped=0;
  for (const spin of spins) for (let i=0;i<60;i++) {
    const angle=i*2.399963, size=.04+.03*((i*.618034)%1);
    const x=size*Math.cos(angle), y=size*Math.sin(angle), d=1/Math.hypot(1,x,y);
    const ray=Kerr.launch({...view,spin},[d,x*d,y*d]), {a,lam,K,Kt,eta}=ray;
    let barrier=false;
    for (let k=1;k<20000 && !barrier;k++) {
      const u=1/96+(1/Kerr.horizon(a)-1/96)*k/20000;
      barrier=1+u*u*(a*a-K+u*(2*Kt-a*a*eta*u))<0;
    }
    const out=Kerr.trace(ray,null,{angle:.03});
    assert.equal(out.captured,!barrier,JSON.stringify({spin,x,y}));
    if (barrier) escaped++; else captured++;
  }
  assert.ok(captured>80 && escaped>80,[captured,escaped].join());
  // Critical impact parameters on the equator: 2.0 M to 7.0 M at a = M.
  const rim=(spin,side)=>{
    let lo=0,hi=.12;
    for (let i=0;i<30;i++) {
      const x=(lo+hi)/2, d=1/Math.hypot(1,x);
      const ray=Kerr.launch({...view,spin,elevation:0},[d,side*x*d,0]);
      if (Kerr.trace(ray,null,{angle:.03}).captured) lo=x; else hi=x;
    }
    const d=1/Math.hypot(1,lo);
    return -Kerr.launch({...view,spin,elevation:0},[d,side*lo*d,0]).lam*side;
  };
  for (const a of [.5,.9]) {
    for (const [side,s] of [[-1,1],[1,-1]]) {
      const r=2*(1+Math.cos(2/3*Math.acos(-s*a)));
      const b=3*Math.sqrt(r)*1-s*a;
      near(rim(a,side),b,.004,'critical curve '+a+' '+side);
    }
  }
});

test('zero spin reproduces the Schwarzschild ray atlas',()=>{
  const table=Field.trace();
  const s={elevation:.09,roll:.1,bearing:0,zoom:1,pan:[.02,.01],temperature:4800};
  let checked=0;
  for (const [x,y] of [[500,168],[300,430],[820,470],[610,600],[180,410],[420,250],[560,200],[380,300],[250,360],[640,280]]) {
    const old=Field.inspect(table,s,1000,800,x,y), now=Kerr.inspect({...s,spin:0,distance:96},1000,800,x,y);
    assert.equal(old.criticality,now.criticality);
    for (const hit of old.hits) {
      const twin=now.hits.find(h=>h.order===hit.image);
      near(twin.r/2,hit.r,2e-3*hit.r,'radius'); near(twin.g,hit.g,1e-3,'shift'); near(twin.delay/2,hit.delay,.02,'delay');
      checked++;
    }
  }
  assert.ok(checked>=6,String(checked));
});

test('the step used on the GPU has converged below a pixel',t=>{
  let worst=0;
  for (const spin of [.3,.7,.95]) for (let i=0;i<80;i++) {
    const angle=i*2.399963, size=.062+.08*((i*.618034)%1);
    const x=size*Math.cos(angle), y=size*Math.sin(angle), d=1/Math.hypot(1,x,y);
    const ray=Kerr.launch({...view,spin},[d,x*d,y*d]);
    const a=Kerr.trace(ray,null,{angle:.125}), b=Kerr.trace(ray,null,{angle:.02});
    assert.equal(a.captured,b.captured);
    if (!a.captured) worst=Math.max(worst,Math.hypot(...a.direction.map((v,k)=>v-b.direction[k])));
  }
  t.diagnostic('largest deflection error '+worst.toExponential(2)+' rad');
  assert.ok(worst<2.7e-4,String(worst));
});

test('disk structure and the black-body table are finite and ordered',()=>{
  for (const a of spins) {
    const {data,edge,start,range}=Kerr.structure(a);
    assert.ok(data.every(Number.isFinite));
    let top=0;
    for (let i=0;i<Kerr.SIZE;i++) top=Math.max(top,data[4*i]);
    near(top,1,2e-3,'peak');
    const i=Math.round(Math.log(edge/start)/range*(Kerr.SIZE-1));
    near(data[4*(i-1)],data[4*(i+1)],.06,'temperature is continuous at the edge');
  }
  near(Kerr.luminance(5000),1,1e-9);
  const map=Kerr.spectrum(), at=T=>{const i=4*Math.round(Math.log(T/Kerr.COLD)/Kerr.SPAN*1023);return map.subarray(i,i+4);};
  assert.ok(at(2500)[0]>at(2500)[1] && at(2500)[1]>at(2500)[2]);
  assert.ok(at(15000)[2]>at(15000)[0]);
  assert.ok(at(7000)[3]>at(5000)[3] && at(5000)[3]>at(2500)[3]*50);
});

test('the sky grid is complete and its frame is orthonormal',()=>{
  const m=Sky.tilt;
  for (let i=0;i<3;i++) for (let j=0;j<3;j++) near(m[i].reduce((s,v,k)=>s+v*m[j][k],0),i===j?1:0,1e-12);
  near(m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[1][0]*(m[0][1]*m[2][2]-m[0][2]*m[2][1])+m[2][0]*(m[0][1]*m[1][2]-m[0][2]*m[1][1]),1,1e-12,'handedness');
  const bytes=fs.readFileSync(path.join(__dirname,'..','stars.bin'));
  assert.equal(bytes.length%6,0);
  assert.ok(bytes.length/6>200000);
  const {levels}=Sky.build(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),new Uint8ClampedArray(256*128*4).fill(40));
  // Sirius: galactic l = 227.23, b = -8.89, V = -1.46.
  const l=227.23*Math.PI/180,b=-8.89*Math.PI/180;
  const d=[Math.cos(b)*Math.cos(l),Math.cos(b)*Math.sin(l),Math.sin(b)], k=Math.abs(d[0])+Math.abs(d[1])+Math.abs(d[2]);
  const x=(1-Math.abs(d[1]/k))*-1, y=(1-Math.abs(d[0]/k))*-1;
  // It must keep its place in every coarser grid that the lens may ask for.
  levels.forEach((map,level)=>{
    const size=Sky.SIZE>>level, px=(x*.5+.5)*size, py=(y*.5+.5)*size;
    assert.equal(map.length,4*size*size);
    let best=255,off=9;
    for (let j=-3;j<=3;j++) for (let i=-3;i<=3;i++) {
      const cx=Math.floor(px)+i, cy=Math.floor(py)+j, k=4*(cy*size+cx);
      if (cx<0||cy<0||cx>=size||cy>=size||!map[k+2]||map[k+2]>=best) continue;
      best=map[k+2];
      off=Math.hypot(cx+map[k]/256-px,cy+map[k+1]/256-py)/size;
    }
    assert.ok(best<=2,'Sirius is missing from grid '+size+', brightest '+best);
    assert.ok(off<.002,'Sirius moved by '+off+' in grid '+size);
  });
});

// The definitions of formal/Kerr.lean, with x = √r for circular orbits.
test('the solver evaluates the formulas proved in Lean',()=>{
  const {sqrt,cbrt,cos,sin}=Math;
  const norm2=(a,x)=>1-3/x**2+2*a/x**3;
  const orbitEnergy=(a,x)=>(1-2/x**2+a/x**3)/sqrt(norm2(a,x));
  const orbitMomentum=(a,x)=>x*(1-2*a/x**3+a*a/x**4)/sqrt(norm2(a,x));
  const W=(a,l,e,u)=>(1+(a*a-a*l)*u*u)**2-u*u*(1-2*u+a*a*u*u)*(e+(l-a)**2);
  const fall=(a,E,L,r)=>(E*(r*r+a*a)-a*L)**2-(r*r-2*r+a*a)*(r*r+(L-a*E)**2);
  for (const a of [-.998,-.5,-.1,.1,.5,.9,.998]) {
    const p=1+cbrt(1-a*a)*(cbrt(1+a)+cbrt(1-a)), q=sqrt(3*a*a+p*p);
    const edge=3+q-(a<0?-1:1)*sqrt((3-p)*(3+p+2*q)), x=sqrt(edge);
    near(Kerr.isco(a),edge,1e-12);
    near(x**4-6*x*x+8*a*x-3*a*a,0,1e-11);
    near(Kerr.inner(a),a*a/(1+sqrt(1-a*a)),1e-12);
    for (const r of [edge*1.01,12,30]) {
      const o=Kerr.circular(r,a), y=sqrt(r);
      near(o.energy,orbitEnergy(a,y),1e-12);
      near(o.momentum,orbitMomentum(a,y),1e-12);
      near(o.ut,(1+a/y**3)/sqrt(norm2(a,y)),1e-12);
      near(o.omega,1/(y**3+a),1e-12);
    }
    const E=orbitEnergy(a,x), L=orbitMomentum(a,x), h=Kerr.horizon(a);
    for (const f of [.95,.7]) {
      const r=h+(edge-h)*f, v=Kerr.flow(r,a);
      near(v.ur*v.ur*r**4,fall(a,E,L,r),1e-9);
    }
    for (let k=0;k<40;k++) {
      const t=k*.03, ray=Kerr.launch({spin:a,distance:96,elevation:.09+t,bearing:.3},
        [cos(t),sin(t)*cos(k),sin(t)*sin(k)]);
      near(ray.w**2,W(a,ray.lam,ray.eta,ray.u),1e-12);
    }
  }
});
