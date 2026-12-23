/* Distances are in Schwarzschild radii. The observer stays outside the
   emitting disk, and changing the focal length changes the field of view. */
const Field = (() => {
  const R = 48, critical = 1.5 * Math.sqrt(3);
  const width = 4096, height = 768;
  const lapse2 = 1 - 1 / R, limit = R / Math.sqrt(lapse2);
  const range = Math.cbrt(limit - critical) + Math.cbrt(critical);
  const angleStep = 3 * Math.PI / (height - 1);

  // 10^8 solar masses. The default playback advances one Schwarzschild
  // coordinate hour per wall-clock second. Flight times are in Rs / c.
  const unitSeconds = 985.0981895;
  const isco = 3, rim = 19;
  const omega = r => 1 / Math.sqrt(2 * r**3);
  const impact = p => p / Math.sqrt(lapse2 * (1 + (p/R)**2));
  const split = Math.cbrt(critical)*(width-1)/range;
  function coordinate(b) {
    const x = split+Math.cbrt(b-critical)*(width-1)/range;
    return b<critical ? Math.sqrt(Math.max(0,x*split)) : x;
  }
  function impactAt(i) {
    const k = i<split ? i*i/split : i;
    return critical + (range*k/(width-1)-Math.cbrt(critical))**3;
  }
  const pixelScale = (w,h,zoom) => critical / (.186 * Math.min(h,w*.82) * zoom);
  const transfer = (r,j) => Math.sqrt((1 - 1.5/r) / lapse2) / (1 - omega(r)*j);
  const tortoise = r => r+Math.log(r-1);
  function flight(r,residual,table,x,angle) {
    const star=tortoise(r);
    const i=Math.floor(x), f=x-i, t=table.directions;
    const turn=(1-f)*t[4*i+1]+f*t[4*i+5];
    const closest=(1-f)*t[4*i+2]+f*t[4*i+6];
    return tortoise(R)-star+residual+(angle>turn ? 2*(star-closest) : 0);
  }

  // Zero-torque Page–Thorne profile in the Schwarzschild limit. x = √(r/M).
  function flux(r) {
    if (r <= isco || r >= rim) return 0;
    const x = Math.sqrt(2*r), a = Math.sqrt(3), x0 = Math.sqrt(6);
    const logRatio = Math.log((x-a)*(x0+a) / ((x+a)*(x0-a)));
    const f = (x-x0-.5*a*logRatio) / (x**5*(x*x-3));
    const edge = Math.min(1,(rim-r)/6);
    return Math.max(0, f * edge*edge*(3-2*edge));
  }
  const peakFlux = flux(4.775);

  // Planck spectra integrated in 5 nm bands with the asymmetric Gaussian
  // CIE 1931 fits of Wyman, Sloan & Shirley (JCGT 2013, eq. 4).
  // RGB stores the visible response per unit bolometric power in square
  // root encoding. Alpha independently tabulates √(F/F_peak).
  function thermal() {
    const n = 1024, map = new Uint8Array(n*4);
    const bands = [];
    for (let nm=380; nm<=780; nm+=5) {
      const lobe = (center,a,b) => Math.exp(-.5*((nm-center)*(nm<center?a:b))**2);
      bands.push([nm,
        .362*lobe(442,.0624,.0374)+1.056*lobe(599.8,.0264,.0323)-.065*lobe(501.1,.049,.0382),
        .821*lobe(568.8,.0213,.0247)+.286*lobe(530.9,.0613,.0322),
        1.217*lobe(437,.0845,.0278)+.681*lobe(459,.0385,.0725)]);
    }
    for (let i=0;i<n;i++) {
      const z=i/(n-1), temp=800+z*23200;
      let x=0,y=0,b=0;
      for (const [nm,X,Y,Z] of bands) {
        const f=1/(nm**5 * Math.expm1(14387769/(temp*nm)));
        x+=X*f; y+=Y*f; b+=Z*f;
      }
      const rgb=[3.2406*x-1.5372*y-.4986*b,-.9689*x+1.8758*y+.0415*b,.0557*x-.204*y+1.057*b];
      // Keep one exposure for all temperatures. Dividing by T^4 removes
      // the bolometric scaling already handled by flux(r) and g^4.
      const scale=1e28/(.052*temp**4);
      for (let j=0;j<3;j++) {
        map[4*i+j]=Math.round(255*Math.sqrt(Math.max(0,Math.min(1,rgb[j]*scale))));
      }
      map[4*i+3]=Math.round(255*Math.sqrt(Math.min(1,flux(isco+(rim-isco)*z)/peakFlux)));
    }
    return map;
  }

  // For each impact parameter integrate the null orbit equation in the ray's
  // plane. Store reciprocal radius by swept angle, and the direction of escape.
  // Cubic spacing concentrates samples around the unstable photon orbit.
  function trace() {
    const data = new Float32Array(width * height);
    const delay = new Float32Array(width * height);
    const escape = new Float32Array(width);
    const directions = new Float32Array(width*4);
    const a = u => 1.5 * u * u - u;
    for (let i = 0; i < width; ++i) {
      const b = Math.max(1e-6,impactAt(i));
      directions[i*4+1]=10;
      let u = 1 / R, v = Math.sqrt(Math.max(0,1/(b*b) - u*u*(1-u))), residual = 0;
      const h = angleStep;
      for (let j = 0; j < height; ++j) {
        data[j * width + i] = u;
        delay[j * width + i] = residual;
        // Fourth-order Runge-Kutta integration of u'' = 3/2 u² - u
        const k1 = a(u), v2 = v + h * k1 * .5;
        const k2 = a(u + h * v * .5), v3 = v + h * k2 * .5;
        const k3 = a(u + h * v2 * .5), v4 = v + h * k3;
        const k4 = a(u + h * v3);
        const next = u + h / 6 * (v + 2 * (v2 + v3) + v4);
        // Remove the radial part of coordinate flight time on BOTH
        // legs. The regular remainder has rate b/(1+b|v|). Store the
        // turning point once to reconstruct the two tortoise distances.
        residual += h*b/6 * (1/(1+b*Math.abs(v)) + 2/(1+b*Math.abs(v2))
          + 2/(1+b*Math.abs(v3)) + 1/(1+b*Math.abs(v4)));
        const vn = v + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
        if (v>=0 && vn<0 && b>critical) {
          const offset = h*v/(v-vn);
          directions[4*i+1] = j*h+offset;
          directions[4*i+2] = tortoise(1/(u+.5*v*offset));
        }
        v = vn;
        if (next < 0) {
          directions[4*i] = escape[i] = h * (j + u / (u - next));
          // Extrapolate across the last texel to avoid an artificial rim.
          if (j + 1 < height) data[(j + 1) * width + i] = next;
          break;
        }
        if (next > 1) {
          for (let k = j + 1; k < height; k++) data[k * width + i] = 1;
          break;
        }
        u = next;
      }
    }
    return {data, escape, delay, directions};
  }

  // Invert the outgoing direction on the escaping branch. A star at
  // separation β from the camera radius has images at β and 2π-β.
  // The Jacobian is dΩ_image/dΩ_source, including the two polar sines.
  function starProjection(escape) {
    const m=4096, out=new Float32Array(2*m);

    let i=width-2;
    for (let k=0;k<m;k++) {
      const angle=2*Math.PI*k/(m-1);
      if (angle < escape[width-1]) continue;
      while (i>0 && escape[i]<angle) --i;
      const a=impactAt(i), b=impactAt(i+1);
      const delta=escape[i+1]-escape[i];
      const sin=(a+(angle-escape[i])*(b-a)/delta)/limit;
      const cos=Math.sqrt(Math.max(1e-10,1-sin*sin));
      out[2*k]=R*sin/cos;
      out[2*k+1]=Math.abs(sin*(b-a)/(limit*cos*delta));
    }
    return out;
  }

  function sample(array, x, phi) {
    const i=Math.min(width-2,Math.floor(x)), y=phi/angleStep;
    const j=Math.min(height-2,Math.floor(y)), k=j*width+i, a=x-i, b=y-j;
    return (1-b)*((1-a)*array[k]+a*array[k+1]) + b*((1-a)*array[k+width]+a*array[k+width+1]);
  }

  // Use exactly the same screen geometry as the fragment shader. This
  // returns ideal midplane crossings for the optional ray inspector.
  function inspect(table, s, w, h, x, y) {
    const scale=pixelScale(w,h,s.zoom), c=Math.cos(s.roll), t=Math.sin(s.roll);
    const dx=x-w*(.5+s.pan[0]), dy=h*(.5-s.pan[1])-y;
    const px=(dx*c+dy*t)*scale, py=(dy*c-dx*t)*scale;
    const p=Math.hypot(px,py), b=impact(p), k=coordinate(b);
    const si=Math.sin(s.elevation), co=Math.cos(s.elevation);
    const first=Math.atan2(Math.abs(si)*p,-Math.sign(si || 1)*co*py);
    const j=p>0 ? -b*co*px/p : 0;
    const hits=[];
    if (p>0 && Math.abs(si)>1e-8) for (let image=0;image<3;image++) {
      const angle=first+Math.PI*image;
      const u=sample(table.data,k,angle);
      if (u<=1/rim || u>=1/isco) continue;
      const r=1/u, g=transfer(r,j);
      const delay=flight(r,sample(table.delay,k,angle),table,k,angle);
      hits.push({r,g,delay,image,temperature:s.temperature*g*(flux(r)/peakFlux)**.25});
    }
    return {b,criticality:b<critical?'Captured':'Escaping',hits};
  }

  function random(seed) {
    return () => {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };
  }

  function noise() {
    const r = random(271828);
    const tex = new Uint8Array(512 * 512 * 4);
    for (let i = 0; i < tex.length; i++) tex[i] = r() * 256;
    return tex;
  }

  // A tileable field of point spread functions. Tiny, dim stars greatly
  // outnumber large ones. Mipmapping integrates light through the lens.
  function stars() {
    const n = 2048, rand = random(202612);
    const rgb = new Uint8Array(n * n * 4);
    for (let i = 0; i < 46000; i++) {
      const x = rand() * n, y = rand() * n, p = rand();
      const e = Math.pow(p, 16);
      const temp = rand() * 2 - 1;
      const flux = .05 + .27 * rand() + .32 * p ** 3 + e * 1.1 + p ** 200 * 3;
      const red = 1 - .34 * Math.max(-temp, 0);
      const green = 1 - .15 * Math.abs(temp);
      const blue = 1 - .47 * Math.max(temp, 0);
      const rad = .48 + .18 * rand() + .24 * e + .45 * p ** 140;
      const size = Math.ceil(rad * (p > .985 ? 11 : 3));
      for (let j = -size; j <= size; j++) {
        for (let k = -size; k <= size; k++) {
          const dx = (x | 0) + k - x, dy = (y | 0) + j - y;
          const d = (dx * dx + dy * dy) / (rad * rad);
          const light = 255 * flux * (Math.exp(-.5 * d) + .1 * e / (1 + d * .35));
          const o = ((((y + j + n) & (n - 1)) * n) + ((x + k + n) & (n - 1))) * 4;
          rgb[o] = Math.min(255, rgb[o] + light * red);
          rgb[o+1] = Math.min(255, rgb[o+1] + light * green);
          rgb[o+2] = Math.min(255, rgb[o+2] + light * blue);
          rgb[o+3] = Math.min(255, rgb[o+3] + 55 * e * light / 255);
        }
      }
    }
    return rgb;
  }

  return {R, critical, width, height, range, trace, starProjection, stars, noise, random, thermal,
    lapse2, limit, isco, rim, unitSeconds, omega, impact, impactAt, pixelScale, coordinate,
    transfer, flight, flux, peakFlux, sample, inspect};
})();
