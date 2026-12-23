'use strict';

/* Turn the star catalogue into an octahedral grid with at most one star per
   cell: position inside the cell (r, g), V magnitude (b), color (a). Cells
   without a catalogued star may hold a fainter statistical one. Its density
   follows the measured brightness of the Milky Way. */
const Sky = (() => {
  const SIZE = 2048;
  // Hole frame to galactic coordinates. The galactic centre lies behind the
  // hole at a bearing of zero, with the galactic plane across the view.
  const tilt = (() => {
    const l=-9*Math.PI/180, b=3.5*Math.PI/180, turn=52*Math.PI/180;
    const {cos,sin}=Math, cross=(p,q)=>[p[1]*q[2]-p[2]*q[1],p[2]*q[0]-p[0]*q[2],p[0]*q[1]-p[1]*q[0]];
    const x=[-cos(b)*cos(l),-cos(b)*sin(l),-sin(b)];
    const north=[-sin(b)*cos(l),-sin(b)*sin(l),cos(b)], east=cross(x,north);
    const z=north.map((v,i)=>v*cos(turn)+east[i]*sin(turn));
    return [x,cross(z,x),z];
  })();
  function build(buffer, glow) {
    const map=new Uint8Array(SIZE*SIZE*4), view=new DataView(buffer), step=65536/SIZE;
    for (let i=0;i+6<=buffer.byteLength;i+=6) {
      const x=view.getUint16(i,true), y=view.getUint16(i+2,true);
      const cx=Math.floor(x/step), cy=Math.floor(y/step), k=4*(cy*SIZE+cx);
      // The catalogue is sorted by brightness. Keep the brighter of a pair.
      if (map[k+2]) continue;
      map[k]=(x-cx*step)*256/step;
      map[k+1]=(y-cy*step)*256/step;
      map[k+2]=Math.max(1,view.getUint8(i+4));
      map[k+3]=view.getUint8(i+5);
    }
    let seed=0x9e3779b9;
    const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
    const {abs,floor,atan2,asin,min,log,PI}=Math;
    for (let j=0;j<SIZE;j++) {
      let density=0;
      for (let i=0;i<SIZE;i++) {
        const k=4*(j*SIZE+i);
        if (glow && i%8===0) {
          let x=(i+4)/SIZE*2-1, y=(j+.5)/SIZE*2-1;
          const z=1-abs(x)-abs(y);
          if (z<0) { const a=x; x=(1-abs(y))*(x<0?-1:1); y=(1-abs(a))*(y<0?-1:1); }
          const s=1/Math.hypot(x,y,z);
          const u=(.5-atan2(y,x)/(2*PI)+1)%1, v=.5-asin(z*s)/PI;
          const p=4*(min(127,floor(v*128))*256+min(255,floor(u*256)));
          const light=(.2126*glow[p]**2+.7152*glow[p+1]**2+.0722*glow[p+2]**2)/65025;
          density=min(.92,.05+3.4*light**.62);
        }
        if (map[k+2] || random()>density) continue;
        // Counts rise by a factor of 2.8 per magnitude between 9.7 and 14.
        const magnitude=14+log(random()*.99+.01)/log(10)/.45*.98;
        map[k]=random()*256;
        map[k+1]=random()*256;
        map[k+2]=min(255,floor((magnitude+1.5)/15.5*255));
        const T=3300+5200*random()**1.6;
        map[k+3]=log(T/2000)/log(20)*255;
      }
    }
    return {map,size:SIZE,levels:pyramid(map)};
  }
  // Coarser grids for views where the lens shrinks the sky. Each cell keeps
  // the brightest star of the four below it.
  function pyramid(map) {
    const levels=[map];
    for (let size=SIZE>>1;size>=16;size>>=1) {
      const from=levels[levels.length-1], to=new Uint8Array(size*size*4);
      for (let j=0;j<size;j++) for (let i=0;i<size;i++) {
        let best=-1, light=256;
        for (let n=0;n<4;n++) {
          const k=4*((2*j+(n>>1))*2*size+2*i+(n&1)), v=from[k+2];
          if (v && v<light) { light=v; best=n; }
        }
        if (best<0) continue;
        const k=4*((2*j+(best>>1))*2*size+2*i+(best&1)), o=4*(j*size+i);
        to[o]=(from[k]>>1)+128*(best&1);
        to[o+1]=(from[k+1]>>1)+128*(best>>1);
        to[o+2]=from[k+2]; to[o+3]=from[k+3];
      }
      levels.push(to);
    }
    return levels;
  }
  return {build,tilt,SIZE};
})();

// Prefer a worker, as the grid has four million cells.
async function chart(stars, glow) {
  if (typeof Worker !== 'undefined' && location.protocol !== 'file:') {
    let worker;
    try {
      worker = computeWorker();
      return await dispatch(worker,{type:'sky',stars,glow});
    } catch (e) {
      console.warn('Preparing the sky on the main thread',e);
    } finally {
      worker?.terminate();
    }
  }
  return Sky.build(stars,glow);
}
