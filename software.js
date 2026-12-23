'use strict';

// A 2D canvas path for machines without WebGL 2. Cache the two brightest
// disk intersections per pixel while the camera stays put, then animate only
// the moving gas. The orbit table is identical to the GPU renderer's.
function softwareRenderer(canvas, field) {
  const ctx = canvas.getContext('2d',{alpha:false});
  const layer = document.createElement('canvas');
  const surface = layer.getContext('2d',{alpha:false});
  const {critical:bc, range, width:W, height:H} = Field;
  const {PI, sin, cos, atan2, sqrt, exp, log, min, max, abs, pow} = Math;
  const tau = PI*2, axisOffset = Math.cbrt(bc);
  const stars = Field.stars();
  const rand = Field.random(63944);
  const random = new Float32Array(256*256);
  for (let i=0; i<random.length; i++) random[i] = rand()-.5;
  const lerp = (x,y,t) => x+(y-x)*t;
  const sat = v => min(1,max(0,v));
  const fade = v => { const x=sat(v); return x*x*(3-2*x); };
  function noise(x,y) {
    const i=Math.floor(x), j=Math.floor(y), f=x-i;
    const a=i&255, b=(i+1)&255, c=(j&255)<<8, d=((j+1)&255)<<8;
    return lerp(lerp(random[c+a],random[c+b],f),lerp(random[d+a],random[d+b],f),y-j);
  }
  const material = new Float32Array(1024*1024);
  for (let y=0; y<1024; y++) {
    const r=y/460;
    for (let x=0; x<1024; x++) {
      const a=x*tau/1024, u=sin(a), v=cos(a);
      const p=r+.024*noise(5*u+r*4,5*v)+.008*noise(14*u+23*r,14*v);
      const f=.74*noise(p*23+u*4,v*4)+.69*noise(p*69+u*10,v*10)+
        .41*noise(p*184+u*21,v*21)+.22*noise(p*337+u*31,v*31)+
        .28*noise(r*43,61)+.26*noise(p*136,87);
      material[y*1024+x] = .23+.77*exp(f*2.3);
    }
  }

  let key, count, sky, hits, indices, pixels;
  function unproject(x,angle) {
    const y = angle*(H-1)/(3*PI);
    const i=(x|0)+(y|0)*W, t=x-(x|0);
    const d=field.data;
    return lerp(lerp(d[i],d[i+1],t),lerp(d[i+W],d[i+W+1],t),y-(y|0));
  }
  function build(w,h,s) {
    if (!pixels || canvas.width!==w || canvas.height!==h) {
      canvas.width=layer.width=w;
      canvas.height=layer.height=h;
      pixels=surface.createImageData(w,h);
      sky=new Uint8ClampedArray(w*h*4);
      indices=new Uint32Array(w*h*2);
      hits=new Float32Array(w*h*2*5);
    }
    const si=sin(s.elevation), co=cos(s.elevation), cr=cos(s.roll), sr=sin(s.roll);
    const cb=cos(s.bearing), sb=sin(s.bearing);
    const scale=bc/(.186*min(h,w*.82)*s.zoom);
    count=0;
    for (let j=0; j<h; j++) {
      for (let i=0; i<w; i++) {
        const dx=i+.5-w/2, dy=h/2-j-.5, idx=(i+j*w)*4;
        const px=(dx*cr+dy*sr)*scale, py=(dy*cr-dx*sr)*scale;
        const d=sqrt(px*px+py*py)+.000001, ex=px/d, ey=py/d;
        const b=min(31.98,d/sqrt(1+d*d/2304));
        const x=(Math.cbrt(b-bc)+axisOffset)*(W-1)/range;
        const bend=field.escape[x|0];
        let red=0, green=0, blue=0;
        if (b>bc) {
          const a=.16*bend+.84*(PI-d/48);
          const vx=sin(a)*ex, vy=sin(a)*co*ey+cos(a)*si;
          const vz=cos(a)*co-sin(a)*si*ey;
          const u=atan2(vx*cb+vz*sb,-(vz*cb-vx*sb))*.95493+.015;
          const v=vy*.95+.72;
          const point=(((u*2048)&2047)+(((v*2048)&2047)<<11))*4;
          const cloud=5*exp(-abs(vy+.5*vx+.1)*10)*(1+noise(u*53,v*65));
          const k=s.starlight*.85;
          red=k*(4+cloud+stars[point]);
          green=k*(5+cloud*1.3+stars[point+1]);
          blue=k*(7+cloud*1.9+stars[point+2]);
        }
        const ring=exp(-abs(b-bc)/max(.004,.66*scale))*s.disk*155;
        const rim=ring+min(1,s.disk)*s.bloom*14*exp(-abs(b-bc)*3);
        sky[idx]=red+rim; sky[idx+1]=green+rim*.76; sky[idx+2]=blue+rim*.5; sky[idx+3]=255;
        if (s.disk<=0) continue;
        const sign=si<0?-1:1;
        const angle=atan2(max(.0001,abs(si)),-ey*co*sign);
        let transmission=1;
        for (let k=0; k<2; k++) {
          const phi=angle+PI*k;
          let u=unproject(x,phi), edge=0;
          if (abs(si)<.022 && k===0 && abs(py)<.65 && b<16) {
            const r=max(3.15,b);
            edge=exp(-abs(py+si*r)/(.02*r))*(1-fade(abs(si)/.022));
            if (edge>.015) u=1/r;
          }
          if (u<.053 || u>.432) continue;
          const r=1/u, lr=log(r/3);
          const fill=fade((r-2.32)/.85)*fade((18.4-r)/10);
          const beam=1/max(.49,1+s.shift*co*ex*b*u/sqrt(2*r-2));
          const heat=sat(.9-lr*.43+.24*(beam-1)-.09*k);
          const energy=fill*exp(-2.68*lr)*pow(beam*sqrt(1-1.5*u),2.3);
          const flux=energy*transmission*(1.6+2.1*fade(1-phi))*(edge?edge*3:1)*exp(-k*.81);
          if (flux<.0001) continue;
          const az=atan2(ex*sin(phi),co*cos(phi)-si*ey*sin(phi))+s.bearing;
          const base=count*5;
          indices[count++]=idx;
          hits[base]=flux;
          hits[base+1]=heat;
          hits[base+2]=((lr+.35)*460|0)*1024;
          hits[base+3]=(az+.32*lr)*1024/tau;
          hits[base+4]=exp(-1.5*lr)*59;
          transmission*=1-fill*(edge?edge:1);
          if (transmission<.01) break;
        }
        sky[idx]*=transmission;
        sky[idx+1]*=transmission;
        sky[idx+2]*=transmission;
      }
    }
  }
  function draw(w,h,s) {
    const id=[w,h,s.zoom,s.elevation,s.roll,s.bearing,s.shift,s.disk,s.starlight,s.bloom].join('/');
    if (id!==key) { build(w,h,s); key=id; }
    const out=pixels.data;
    out.set(sky);
    for (let i=0; i<count; i++) {
      const p=i*5, o=indices[i];
      const x=hits[p+3]+hits[p+4]*s.t, row=hits[p+2];
      const grain=lerp(material[row+(x&1023)],material[row+((x+1)&1023)],x-Math.floor(x));
      const f=grain*hits[p]*s.disk*s.exposure, t=hits[p+1];
      const intensity=254*sqrt(f/(f+.51));
      out[o]+=intensity;
      out[o+1]+=intensity*min(1,.49+.37*t+.15*f);
      out[o+2]+=intensity*min(1,.22+.32*t+.18*f);
    }
    surface.putImageData(pixels,0,0);
    ctx.drawImage(layer,0,0);
    if ('filter' in ctx && s.bloom>0) {
      ctx.globalCompositeOperation='lighter';
      for (const [radius,alpha] of [[3,.21],[24,.32]]) {
        ctx.filter='blur('+radius*h/700+'px)';
        ctx.globalAlpha=min(1,alpha*s.bloom);
        ctx.drawImage(layer,0,0);
      }
      ctx.globalCompositeOperation='source-over';
      ctx.globalAlpha=1;
      ctx.filter='none';
    }
  }
  return {draw, max:3000, software:true, cpu:true};
}
