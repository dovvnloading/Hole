'use strict';

// A periodic shearing sheet. These fields are initial data for the
// continuous advection in optics.js and the portable rasterizer.
const Flow = (() => {
  const W=2048,H=1024;
  function make() {
    const rng=Field.random(3617701), out=new Uint8Array(W*H*4);
    // Independent periodic lattices. Evaluate the stream function and
    // its analytic derivatives so the perturbation is divergence free.
    const noise=new Float32Array(256*256);
    for(let i=0;i<noise.length;i++) noise[i]=rng()+rng()+rng()-1.5;
    let dx=0,dy=0;
    function n(x,y,w,h,k){
      x*=w; y*=h;
      const i=Math.floor(x), j=Math.floor(y);
      x-=i;y-=j;
      const tx=x*x*(3-2*x), ty=y*y*(3-2*y);
      const l=i&(w-1),r=(i+1)&(w-1);
      const b=(((j&(h-1))+k)&255)*256, t=((((j+1)&(h-1))+k)&255)*256;
      const a=noise[b+l],f=noise[b+r]-a,c=noise[t+l],g=noise[t+r]-c;
      dx=6*x*(1-x)*(f+ty*(g-f));
      dy=6*y*(1-y)*(c-a+tx*(g-f));
      return a+f*tx+ty*(c-a+tx*(g-f));
    }
    const byte=v=>Math.min(255,Math.max(0,Math.round(127.5+v*89)));
    for(let y=0,at=0;y<H;y++){
      const v=(y+.5)/H;
      for(let x=0;x<W;x++){
        const u=(x+.5)/W;
        // Integrate a pair of passive coordinates backwards through
        // vortices. The asymmetric stretch is the local orbital shear.
        let a=u,b=v;
        for(let i=0;i<4;i++){
          n(a,b,8,16,63);
          const vx=dy*.007,vy=-dx*.0033;
          n(a+.5*vx,b+.5*vy,8,16,63);
          a+=dy*.0065; b-=dx*.0033;
        }
        const big=n(a,b,8,16,39)*.89+n(a,b,16,32,129)*.52+n(a,b,4,8,171)*.65;
        const cloud=n(a+big*.007,b,32,64,7);
        const drift=n(u+cloud*.003,v,16,32,110);
        let p=a+.008*cloud+.014*drift, q=v+.027*drift+.01*big+.003*cloud;
        const filament=n(p,q,16,64,12)*.84+n(p,q,32,128,153)*.57+n(p,q,64,256,9)*.4;
        const hq=q+.006*filament;
        const small=n(p*2,hq*2,64,256,55)*.42+n(p,hq,128,256,28)*.54;
        const eddy=n(a+.01*filament,b+.002*small,64,128,58);
        const curls=n(a+.005*eddy,b+.002*small,128,256,99);
        const threads=n(u+.007*drift,hq,8,128,31)*.54+n(p,hq,32,256,0)*.62;
        const texture=small+.55*eddy+.48*curls+.4*threads;
        out[at++]=byte(big);
        out[at++]=byte(filament+.42*threads);
        out[at++]=byte(texture);
        out[at++]=byte(drift+.5*cloud);
      }
    }
    return out;
  }

  // Tabulate the radial support of the disk on each lensed image.
  // At a fixed swept angle r(b) is monotone on the exterior branch.
  // Solve the inverse problem while the angular orbit table is resident.
  function support(table) {
    const count=2048,out=new Float32Array(count*4), {width,limit,R}=Field;
    for(let i=0;i<count;i++){
      const phi=3*Math.PI*i/(count-1);
      let start=0;
      for(let j=0;j<4;j++){
        const r=[3,4.4,7.2,19][j];
        let a=start,b=width-1;
        for(let k=0;k<24;k++){
          const mid=(a+b)*.5;
          if(Field.sample(table.data,mid,phi)>1/r) a=mid; else b=mid;
        }
        start=a;
        const sin=Field.impactAt(a)/limit;
        out[i*4+j]=R*sin/Math.sqrt(1-sin*sin);
      }
    }
    return out;
  }
  return {W,H,make,support};
})();
