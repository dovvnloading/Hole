'use strict';
// GPU programs. Every pass works in linear scene light until `finish`.
const Optics = (() => {
  const vertex = `#version 300 es
  out vec2 uv;
  void main() {
    uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(uv*2. - 1., 0., 1.);
  }`;

  const header = `#version 300 es
  precision highp float;
  precision highp int;
  precision highp sampler2D;
  precision highp sampler3D;
  in vec2 uv;
  const float PI = 3.141592653589793;
  const float TAU = 6.283185307179586;
  float sat(float v) {return clamp(v,0.,1.);}
  float sq(float v) {return v*v;}
  float luma(vec3 c) {return dot(c,vec3(.2126,.7152,.0722));}
  `;

  // Periodic turbulence for the gas, baked once into a small volume.
  // R: large eddies. G: thin current sheets. B: fine eddies. A: heating.
  // Each channel has mean 0.5 and standard deviation close to 0.17.
  const volume = header + `
  uniform float depth;
  out vec4 color;
  uvec3 pcg(uvec3 v) {
    v=v*1664525u+1013904223u;
    v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
    v^=v>>16u;
    v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
    return v;
  }
  float corner(ivec3 c, vec3 f, ivec3 o, ivec3 period, uint seed) {
    uvec3 h=pcg(uvec3((c+o)%period)+uvec3(seed*17u,seed*131u,seed*71u));
    return dot(vec3(h>>8u)*(2./16777215.)-1., f-vec3(o));
  }
  float eddies(vec3 p, int cells, uint seed) {
    ivec3 period=ivec3(cells,cells,max(1,cells/2));
    p=fract(p)*vec3(period);
    ivec3 c=ivec3(p);
    vec3 f=p-vec3(c), s=f*f*f*(f*(f*6.-15.)+10.);
    #define N(x,y,z) corner(c,f,ivec3(x,y,z),period,seed)
    return 3.4*mix(mix(mix(N(0,0,0),N(1,0,0),s.x),mix(N(0,1,0),N(1,1,0),s.x),s.y),
                   mix(mix(N(0,0,1),N(1,0,1),s.x),mix(N(0,1,1),N(1,1,1),s.x),s.y),s.z);
  }
  void main() {
    vec3 p=vec3(uv,depth);
    // Fold the coordinates with a slower flow so eddies curl and stretch.
    vec3 fold=vec3(eddies(p,3,1u),eddies(p,3,2u),eddies(p,4,3u));
    vec3 q=p+.052*fold;
    vec3 curl=vec3(eddies(q,8,4u),eddies(q,8,5u),eddies(q,8,6u));
    vec3 s=q+.017*curl;
    float big=.80*eddies(q,4,7u)+.50*eddies(s,8,8u)+.29*eddies(s,16,9u)+.15*eddies(s,32,10u);
    float sheet=0.;
    sheet+=.72*(.80-abs(eddies(s,6,11u)));
    sheet+=.52*(.80-abs(eddies(s+.006*curl.zxy,13,12u)));
    sheet+=.36*(.80-abs(eddies(s,28,13u)));
    float fine=.74*eddies(s,14,14u)+.54*eddies(s,28,15u)+.36*eddies(s,46,16u);
    float heat=.76*eddies(q,5,17u)+.52*eddies(s,11,18u)+.38*eddies(s,23,19u);
    color=clamp(.5+.17*vec4(big,1.7*sheet,fine,heat),0.,1.);
  }`;

  // The geodesic core. kerr.js documents the equations and runs the same
  // steps in double precision. The two are compared in the browser tests.
  const kerr = `
  uniform float spin, station, elevation, bearing, roll, zoom;
  uniform vec2 resolution, pan, jitter;
  const float FRAME=${Kerr.FRAME.toFixed(12)};
  const float RIM=${Kerr.RIM.toFixed(1)};
  float a2,outer,inner,energy,lam,K,Kt,c1,c2,c3,pitch;
  // Current step: endpoints, derivatives and the regular clock integrals.
  float u,w,u1,w1,h;
  vec3 n,m,n1,m1;
  vec2 q,q1,edge,turn,origin;

  float pull(float x) {return x*(c1+x*(c2+x*c3));}
  vec3 swing(vec3 d) {return -(K+2.*a2*d.z*d.z)*d+vec3(0.,0.,a2*d.z);}
  vec2 rates(float x,float y,float z) {
    float g=1.+a2*x*x, d=Kt/max(1.e-7,g-spin*lam*x*x+abs(y));
    return vec2(spin*(d*x*x-1.),g*d+spin*(lam-spin*(1.-z*z)));
  }
  vec2 singular(float x) {
    float r=1./x, k=1./(outer-inner);
    float p=log(max(1.e-6,(r-outer)*.5)), i=log((r-inner)*.5);
    return vec2(spin*k*(p-i),r+2.*k*(outer*p-inner*i));
  }
  float hermite(float a,float da,float b,float db,float s) {
    float t=1.-s;
    return t*t*(1.+2.*s)*a+s*s*(3.-2.*s)*b+h*s*t*(t*da-s*db);
  }
  vec3 hermite(vec3 a,vec3 da,vec3 b,vec3 db,float s) {
    float t=1.-s;
    return t*t*(1.+2.*s)*a+s*s*(3.-2.*s)*b+h*s*t*(t*da-s*db);
  }
  // Pinhole camera in the frame of a zero-angular-momentum observer.
  void launch(vec2 pixel,float angle) {
    a2=spin*spin;
    float root=sqrt(1.-a2);
    outer=1.+root; inner=a2/outer;
    pitch=FRAME/(.186*min(resolution.y,resolution.x*.82)*zoom);
    vec2 p=(pixel-(.5+pan)*resolution)*pitch;
    float cr=cos(roll), sr=sin(roll);
    vec3 dir=normalize(vec3(1.,p.x*cr+p.y*sr,p.y*cr-p.x*sr));
    float r=station, c=sin(elevation), s=cos(elevation);
    float S=r*r+a2*c*c, D=r*r-2.*r+a2, B=r*r+a2;
    float A=B*B-a2*D*s*s, radius=sqrt(A/S);
    energy=sqrt(S*D/A)-2.*spin*r/A*radius*s*dir.y;
    float mp=radius*dir.y/energy, mt=-sqrt(S)*dir.z/energy;
    float cb=cos(bearing), sb=sin(bearing);
    n=vec3(s*cb,s*sb,c);
    m=vec3(mt*c*cb-mp*sb,mt*c*sb+mp*cb,-mt*s);
    lam=-s*mp;
    K=mt*mt+mp*mp-a2*c*c;
    Kt=K-2.*spin*lam+a2;
    c1=a2-K; c2=3.*Kt; c3=-2.*a2*(K-lam*lam);
    u=1./r; w=sqrt(S*D)*dir.x/(energy*r*r);
    h=angle/sqrt(K+9.);
    q=vec2(0.);
    edge=rates(u,w,n.z);
    origin=turn=singular(u);
  }
  // One Runge-Kutta-Nystrom step for the path and Simpson's rule for clocks.
  void advance() {
    float k1=pull(u), k2=pull(u+.5*h*w+.125*h*h*k1), k3=pull(u+h*w+.5*h*h*k2);
    u1=u+h*w+h*h/6.*(k1+2.*k2);
    w1=w+h/6.*(k1+4.*k2+k3);
    vec3 j1=swing(n), j2=swing(n+.5*h*m+.125*h*h*j1), j3=swing(n+h*m+.5*h*h*j2);
    n1=n+h*m+h*h/6.*(j1+2.*j2);
    m1=m+h/6.*(j1+4.*j2+j3);
    vec2 mid=rates(.5*(u+u1)+.125*h*(w-w1),1.5*(u1-u)/h-.25*(w+w1),.5*(n.z+n1.z)+.125*h*(m.z-m1.z));
    vec2 last=rates(u1,w1,n1.z);
    q1=q+h/6.*(edge+4.*mid+last);
    edge=last;
    if (w>=0. && w1<0.) turn=singular(hermite(u,w,u1,w1,w/(w-w1)));
  }
  void accept() {u=u1; w=w1; n=n1; m=m1; q=q1;}
  // Smallest squared radial speed on the way in. It vanishes on the critical
  // curve, where light circles the hole forever.
  float margin() {
    float x=-2.*c1/(c2+sqrt(max(0.,c2*c2-4.*c1*c3)));
    return 1.+x*x*(c1+x*(c2/1.5+x*.5*c3));
  }
  // Azimuth lag and light travel time since the camera.
  vec2 clocks(vec2 regular,float x,float y) {
    vec2 s=singular(x);
    return regular+(y>=0. ? origin-s : origin+s-2.*turn);
  }
  vec3 escape() {
    float s=u/(u-u1);
    for (int i=0;i<3;i++) s-=hermite(u,w,u1,w1,s)/(h*mix(w,w1,s));
    s=sat(s);
    vec3 d=normalize(hermite(n,m,n1,m1,s));
    float lag=mix(q.x,q1.x,s)+origin.x-2.*turn.x, c=cos(lag), k=sin(lag);
    return vec3(d.x*c+d.y*k,d.y*c-d.x*k,d.z);
  }
  uniform sampler2D matter;
  uniform vec2 table;
  vec4 look(float x,int row) {
    x=clamp(x,0.,1.)*1022.999;
    int i=int(x);
    return mix(texelFetch(matter,ivec2(i,row),0),texelFetch(matter,ivec2(i+1,row),0),x-float(i));
  }
  float shift(float x,float y,vec4 gas) {
    float D=1.-2.*x+a2*x*x;
    return 1./(energy*max(1.e-4,gas.y-lam*gas.z-y/D*gas.w));
  }
  `;

  // Diagnostic output for the tests: radius, frequency shift, delay and
  // state of the first midplane crossing, or the direction of escape.
  const probe = header + kerr + `
  uniform float want;
  out vec4 color;
  void main() {
    launch(gl_FragCoord.xy,want>1.5 ? .06 : .12);
    vec4 hit=vec4(0.);
    float state=0.;
    vec3 sky=vec3(0.);
    for (int i=0;i<420;i++) {
      advance();
      if (hit.x==0. && n.z*n1.z<=0.) {
        float a=0.,b=1.;
        for (int j=0;j<24;j++) {
          float s=.5*(a+b);
          if (hermite(n.z,m.z,n1.z,m1.z,s)*n.z>0.) a=s; else b=s;
        }
        float x=hermite(u,w,u1,w1,a), y=mix(w,w1,a), r=1./x;
        if (r<RIM && r>table.x)
          hit=vec4(r,shift(x,y,look(log(r/table.x)/table.y,0)),clocks(mix(q,q1,a),x,y).y,1.);
      }
      if (u1<=0.) {sky=escape(); state=1.; break;}
      if (u1*outer>=.9995) {state=2.; break;}
      accept();
    }
    color=want<.5 ? vec4(hit.xyz,state) : vec4(sky,state);
  }`;

  const scene = header + kerr + `
  uniform sampler3D gas;
  uniform sampler2D spectral, milky, points;
  uniform float t, frame, disk, temperature, gain, starlight, quality, spacing, sky, drift, sweep;
  layout(location=0) out vec4 color;
  layout(location=1) out vec4 motion;
  const float HEIGHT=${Kerr.HEIGHT.toFixed(5)};
  const float SKIN=${(1.6*Kerr.HEIGHT).toFixed(5)};
  const float BAND=.40;
  // Radians of rotation before large, fine and finest eddies are replaced.
  const vec3 BIRTH=vec3(.55,.30,.18), LIFE=vec3(2.9,1.6,1.);

  vec3 blackbody(float T) {
    float x=log(max(T,${Kerr.COLD}.)/${Kerr.COLD}.)/${Kerr.SPAN.toFixed(9)};
    return textureLod(spectral,vec2((.5+1023.*min(x,1.))/1024.,.5),0.).rgb;
  }
  vec3 hash(float a,float b) {
    uvec3 v=uvec3(uint(int(a)+4096),uint(int(b)+4096),77u)*uvec3(1664525u,22695477u,1013904223u)+1013904223u;
    v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
    v^=v>>16u;
    v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
    return vec3(v>>8u)/16777216.;
  }

  /* Turbulence that lives in the gas. Overlapping rings each follow their
     material along its true orbit, so differential rotation winds every
     eddy into a trailing filament. Small eddies turn over faster and are
     replaced before they are wound up. Rings and generations cross-fade
     with constant variance. */
  void turbulence(float lr,float phi,vec4 flow,float zeta,float clock,float footprint,
                  out vec4 large,out vec4 fine,out vec4 wisp) {
    large=fine=wisp=vec4(0.);
    vec3 norm=vec3(1.e-6);
    float s=lr/BAND, ring=floor(s), f=s-ring;
    f=smoothstep(.22,.78,f);
    for (int i=0;i<4;i++) {
      float id=ring+float(i>>1), half_=float(i&1);
      float share=(i>>1)==0 ? 1.-f : f;
      if (share<.004) continue;
      float rate=1./(exp(1.5*id*BAND)+spin);
      vec3 c=clock*rate/LIFE+.5*half_+fract(id*vec3(.618034,.754878,.569840));
      vec3 birth=floor(c), age=c-birth, weight=sin(PI*age);
      weight*=share*weight;
      vec3 time=(age*LIFE+BIRTH)/rate;
      // Trace the element back to where it was when each eddy formed.
      vec3 angle=(phi-flow.y*time)/TAU;
      vec3 radius=lr+min(vec3(1.6),flow.z*time);
      // Winding compresses an eddy across the filament but not along it.
      // Split the difference, and leave the rest to supersampling.
      vec3 wind=1.5*flow.y*time;
      vec3 lod=log2(footprint*128.)+.25*log2(1.+wind*wind)-.7;
      large+=weight.x*(textureLod(gas,vec3(angle.x,radius.x*.47,zeta*.045)+hash(id,birth.x*2.+half_),max(0.,lod.x-1.6))-.5);
      fine+=weight.y*(textureLod(gas,vec3(angle.y*5.,radius.y*1.15,zeta*.11)+hash(id,birth.y*2.+half_).yzx,max(0.,lod.y+.1))-.5);
      if (lod.z<3.4) wisp+=weight.z*(1.-smoothstep(1.8,3.4,lod.z))*
        (textureLod(gas,vec3(angle.z*17.,radius.z*3.1,zeta*.24)+hash(id,birth.z*2.+half_).zxy,max(0.,lod.z+1.6))-.5);
      // A close view continues the cascade to smaller scales.
      if (lod.z<-1.5) wisp+=.6*weight.z*(1.-smoothstep(-2.8,-1.5,lod.z))*
        (textureLod(gas,vec3(angle.z*67.,radius.z*13.,zeta*.6)+hash(id,birth.z*2.+half_).xzy,max(0.,lod.z+3.6))-.5);
      norm+=weight*weight;
    }
    vec3 k=5.88*inversesqrt(norm);
    large*=k.x; fine*=k.y; wisp*=k.z;
  }

  float opacity(float x,float column) {return 16.*column*pow(6.*x,.75);}
  float layers(float z) {return exp(-.5*z*z)+.018*exp(-.9*abs(z));}
  // Extinction of the smooth disk per unit Mino time, to pace the samples.
  vec2 envelope(float x,float nz) {
    if (x*RIM<=1. || x*table.x>=1.) return vec2(0.,1.);
    vec4 flow=look(-log(x*table.x)/table.y,1);
    return vec2(1.2*opacity(x,flow.x)*layers(nz/flow.w)/(2.5066*flow.w*x),flow.w);
  }

  // Emission, absorption and frequency shift at one point in the gas. The
  // photon number per phase-space cell I/nu^3 is invariant along the path,
  // so a black body at T is seen as an exact black body at g T.
  vec4 sampleGas(float x,float y,vec3 d,vec2 regular,float path,float footprint) {
    float r=1./x;
    if (r>=RIM || r<=table.x) return vec4(0.);
    float lr=log(r), at=log(r/table.x)/table.y;
    vec4 body=look(at,0), flow=look(at,1);
    float zeta=d.z/flow.w;
    if (abs(zeta)>4.5) return vec4(0.);
    vec2 lag=clocks(regular,x,y);
    float phi=atan(d.y,d.x)-lag.x;
    float g=shift(x,y,body);
    float moving=1./(g*energy);
    vec4 large,fine,wisp;
    turbulence(lr,phi,flow,zeta,t-lag.y,footprint,large,fine,wisp);
    float clump=.62*large.r+.46*large.g+.44*large.b+.42*fine.g+.32*fine.r+.36*wisp.g+.24*wisp.b;
    // Wisps at the rim: thinning gas breaks up along the same structures.
    float ragged=mix(1.9,1.05,smoothstep(0.,.75,flow.x));
    float density=exp(ragged*clump-.5*ragged*ragged*.92);
    float height=zeta+.30*large.a;
    float layer=layers(height), depth=opacity(x,flow.x), H=flow.w*r;
    float thick=depth*density*layer/(2.5066*H)*moving*(r*r+a2*d.z*d.z)*path;
    float alpha=1.-exp(-thick);
    // Grey atmosphere in radiative equilibrium. Deeper layers are hotter,
    // which darkens the limb without an assumed angular law.
    float above=depth*.5*exp(-.7*abs(height)-.38*height*height);
    float warm=sqrt(sqrt(.75*(min(above,5.)+.6667)));
    float heat=exp(.145*(.55*large.a+.78*large.g+.72*large.b+.42*fine.a+.82*fine.g+.74*wisp.g+.30*wisp.r)-.055);
    float kelvin=temperature*body.x*warm*heat*g*.93;
    return vec4(blackbody(kelvin)*gain*disk,alpha*sat(disk*4.));
  }

  // Octahedral map of the celestial sphere.
  vec2 octahedron(vec3 d) {
    d/=abs(d.x)+abs(d.y)+abs(d.z);
    vec2 s=vec2(d.x<0.?-1.:1.,d.y<0.?-1.:1.);
    return d.z<0. ? (1.-abs(d.yx))*s : d.xy;
  }
  vec3 unfold(vec2 p) {
    vec3 d=vec3(p,1.-abs(p.x)-abs(p.y));
    float k=max(-d.z,0.);
    d.x+=d.x<0.?k:-k; d.y+=d.y<0.?k:-k;
    return normalize(d);
  }
  vec3 cloud(vec2 p,float lod) {
    // Cubic filtering hides the texel lattice when the lens magnifies.
    vec2 size=vec2(textureSize(milky,0));
    vec2 x=p*size-.5, f=fract(x);
    x-=f;
    vec2 a=f*f, b=a*f;
    vec2 w0=(1.-3.*f+3.*a-b)/6., w1=(4.-6.*a+3.*b)/6., w3=b/6., w2=1.-w0-w1-w3;
    vec2 s0=w0+w1, s1=w2+w3;
    vec2 p0=(x-.5+w1/s0)/size, p1=(x+1.5+w3/s1)/size;
    #define T(X,Y) sq3(textureLod(milky,vec2(X,Y),lod).rgb)
    #define sq3(v) ((v)*(v))
    return s0.y*(s0.x*T(p0.x,p0.y)+s1.x*T(p1.x,p0.y))+s1.y*(s0.x*T(p0.x,p1.y)+s1.x*T(p1.x,p1.y));
  }
  // The observed sky. Surface brightness is conserved by the lens. Points
  // gain flux as their image grows, through the exact pixel footprint.
  vec3 heavens(vec3 d,vec3 dx,vec3 dy,bool whole) {
    // Tilt the spin axis against the galactic plane.
    const mat3 tilt=mat3(${Sky.tilt.flat().map(v=>v.toFixed(9)).join()});
    d=tilt*d; dx=tilt*dx; dy=tilt*dy;
    float blue=1./energy;
    float span=whole ? max(length(dx),length(dy)) : 4.*pitch;
    vec2 p=vec2(.5-atan(d.y,d.x)/TAU,.5-asin(clamp(d.z,-1.,1.))/PI);
    float lod=max(0.,log2(span*float(textureSize(milky,0).x)/TAU));
    vec3 light=cloud(p,lod)*sq(sq(blue));
    // Pick the grid whose cells are as large as the image of a star. Stars that
    // are missing from the next coarser grid fade out before the switch.
    float reach=log2(2.65*span*float(textureSize(points,0).x)/1.2);
    float resolved=whole ? 1.-smoothstep(5.,6.,reach) : 0.;
    if (resolved>0.) {
      int level=max(0,int(ceil(reach)));
      float keep=smoothstep(0.,1.,float(level)-reach);
      float cells=float(textureSize(points,level).x);
      // The pixel is an ellipse on the sky. Next to the Einstein ring it gets
      // very thin. A star of finite size keeps the magnification bounded.
      vec3 s=normalize(abs(d.z)<.7 ? vec3(-d.y,d.x,0.) : vec3(0.,-d.z,d.y)), t=cross(d,s);
      vec2 a=vec2(dot(dx,s),dot(dy,s)), b=vec2(dot(dx,t),dot(dy,t));
      float ss=dot(a,a)+sq(.07*pitch), tt=dot(b,b)+sq(.07*pitch), st=dot(a,b), det=ss*tt-st*st;
      float magnify=pitch*pitch/sqrt(det);
      vec2 o=(octahedron(d)*.5+.5)*cells;
      ivec2 base=ivec2(floor(o)), size=ivec2(int(cells));
      vec3 stars=vec3(0.);
      for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++) {
        ivec2 c=base+ivec2(i,j);
        // Cross an edge of the unfolded octahedron.
        if (c.x<0) c=ivec2(-1-c.x,size.y-1-c.y);
        if (c.x>=size.x) c=ivec2(2*size.x-1-c.x,size.y-1-c.y);
        if (c.y<0) c=ivec2(size.x-1-c.x,-1-c.y);
        if (c.y>=size.y) c=ivec2(size.x-1-c.x,2*size.y-1-c.y);
        vec4 star=texelFetch(points,c,level);
        if (star.b==0.) continue;
        vec3 e=unfold((vec2(c)+star.rg)/cells*2.-1.)-d;
        float p=dot(e,s), v=dot(e,t);
        float r2=(tt*p*p-2.*st*p*v+ss*v*v)/det;
        if (r2>7.) continue;
        float flux=exp2(1.993157-20.595976*star.b);
        if (keep<1. && any(notEqual(texelFetch(points,c>>1,level+1).ba,star.ba))) flux*=keep;
        float T=2000.*exp(star.a*2.995732)*blue;
        vec3 tint=blackbody(T);
        stars+=tint/max(1.e-4,luma(tint))*flux*exp(-r2*1.6);
      }
      // 4044 zero-magnitude stars per steradian is white in the diffuse map.
      // Points get far more exposure than the clouds, like a sky seen by eye.
      light+=stars*resolved*magnify*sq(sq(blue))*24.*1.6/(PI*pitch*pitch*4044.);
    }
    // Keep the sky neutral under the warm balance of the film.
    return light*starlight*sky*.014*vec3(.84,1.,1.16);
  }

  void main() {
    vec2 pixel=gl_FragCoord.xy+jitter;
    float angle=quality>.5 ? .125 : .17;
    launch(pixel,angle);
    // Interleaved gradient noise, shifted by the golden ratio every frame.
    float dither=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+frame*.61803399);
    // Images of the disk crowd together toward the critical curve and get
    // thinner than a pixel. The curve stands still on the screen while the gas
    // moves, so these pixels are averaged over more frames instead.
    float fringe=abs(margin())<1.1*pitch*station ? 1. : 0.;
    vec3 light=vec3(0.), direction=n;
    float open=0., reached=0.;
    // Radius, light travel time and angular speed where the ray enters the
    // brightest layer of gas. The sample points are random, this surface is not.
    vec3 entry=vec3(0.), place=vec3(0.);
    vec2 enter=vec2(0.), heading=vec2(0.);
    float total=1.e-7, got=0., top=0.;
    float slab=3.4*HEIGHT;
    int cap=quality>.5 ? 26 : 13;
    float through=1.;
    for (int i=0;i<150;i++) {
      advance();
      if (disk>.001 && max(u,u1)*RIM>1. && min(u,u1)*table.x<1.) {
        // Clip the step to a flat slab |r cos θ| < z. In terms of u = 1/r both
        // faces are smooth functions of the step.
        vec2 a=vec2(n.z,n1.z)-slab*vec2(u,max(u1,0.)), b=vec2(n.z,n1.z)+slab*vec2(u,max(u1,0.));
        float lo=0., hi=1.;
        if (a.x>0.) lo=a.y>0. ? 2. : a.x/(a.x-a.y);
        else if (a.y>0.) hi=a.x/(a.x-a.y);
        if (b.x<0.) lo=b.y<0. ? 2. : max(lo,b.x/(b.x-b.y));
        else if (b.y<0.) hi=min(hi,b.x/(b.x-b.y));
        float face=n.z<0. ? -1. : 1.;
        float from=face*n.z-SKIN*u, to=face*n1.z-SKIN*max(u1,0.);
        if (from>0. && to<=0.) {
          if (got>top) {top=got; place=entry; heading=enter;}
          got=0.;
          float s=from/(from-to);
          for (int j=0;j<3;j++)
            s=sat(s+(face*hermite(n.z,m.z,n1.z,m1.z,s)-SKIN*hermite(u,w,u1,w1,s))/(from-to));
          float x=hermite(u,w,u1,w1,s);
          vec3 d=hermite(n,m,n1,m1,s);
          vec2 lag=clocks(mix(q,q1,s),x,mix(w,w1,s));
          float phi=atan(d.y,d.x)-lag.x;
          entry=vec3(1./x,lag.y,look(-log(x*table.x)/table.y,1).y);
          enter=vec2(cos(phi),sin(phi));
        }
        if (hi>lo) {
          float along=length(n1.xy-n.xy)+abs(log(max(u1,.004)/u)), dz=abs(n1.z-n.z);
          float s=lo;
          // Pace the samples by optical depth, so that the photosphere stays
          // sharp however shallow the line of sight.
          for (int j=0;j<cap && s<hi;j++) {
            vec2 e=envelope(hermite(u,w,u1,w1,s),hermite(n.z,m.z,n1.z,m1.z,s));
            float dt=min(spacing*.12/max(along,1.e-4),spacing*1.1*e.y/max(dz,1.e-5));
            dt=min(max(min(dt,spacing/max(e.x*h,1.e-3)),.022),hi-s);
            float at=s+dt*dither;
            s+=dt;
            if (e.x*h*dt<6.e-4) continue;
            float x=hermite(u,w,u1,w1,at), y=mix(w,w1,at);
            if (x*RIM<=1. || x*table.x>=1.) continue;
            vec3 d=normalize(hermite(n,m,n1,m1,at));
            float reach=h*dt*length(m)*.05;
            vec4 g=sampleGas(x,y,d,mix(q,q1,at),h*dt,pitch*station*x+reach);
            float k=through*g.a;
            light+=k*g.rgb;
            through*=1.-g.a;
            float weight=k*luma(g.rgb);
            total+=weight;
            got+=weight;
            if (through<.004) break;
          }
          if (through<.004) break;
        }
      }
      if (u1>.22) reached=max(reached,through);
      if (u1<=0.) {direction=escape(); open=through; break;}
      if (u1*outer>=.9995) break;
      accept();
    }
    // Gas in front of the hole hides the curve.
    fringe*=step(.5,reached);
    // Screen derivatives must be taken in uniform control flow. They mean
    // nothing where a neighbor ended in the gas or in the hole.
    vec3 dx=dFdx(direction), dy=dFdy(direction);
    float whole=open>.004 && fringe==0. ? 1. : 0.;
    bool even=whole>.5 && abs(dFdx(whole))+abs(dFdy(whole))<.5;
    if (open>.004) light+=open*heavens(direction,dx,dy,even);

    // Where was this light in the previous frame? Solve for the screen
    // displacement that keeps the radius and advances the orbital phase.
    if (got>top) {place=entry; heading=enter;}
    vec2 rx=vec2(dFdx(place.x),dFdy(place.x)), tx=vec2(dFdx(place.y),dFdy(place.y));
    vec2 sx=dFdx(heading), sy=dFdy(heading);
    vec2 px=vec2(heading.x*sx.y-heading.y*sx.x,heading.x*sy.y-heading.y*sy.x)+place.z*tx;
    float phase=place.z*drift-sweep, det=rx.x*px.y-rx.y*px.x;
    vec2 flowed=abs(det)>1.e-9 ? vec2(rx.y,-rx.x)*phase/det : vec2(0.);
    vec3 e=sweep*vec3(-direction.y,direction.x,0.);
    float xx=dot(dx,dx),yy=dot(dy,dy),xy=dot(dx,dy),dd=xx*yy-xy*xy;
    vec2 swept=dd>1.e-20 ? vec2(yy*dot(dx,e)-xy*dot(dy,e),xx*dot(dy,e)-xy*dot(dx,e))/dd : vec2(0.);
    vec2 shiftPixels=total>1.e-5 ? flowed : swept;
    float size=length(shiftPixels);
    if (!(size<48.) || fringe>0.) shiftPixels=vec2(0.);
    color=vec4(min(light,vec3(6.e4)),1.);
    motion=vec4(shiftPixels/resolution,1.-through,fringe);
  }`;

  // Temporal reconstruction. Jittered samples accumulate on the output grid
  // with a running weight in alpha. A still, paused view converges to a full
  // supersampled integral. Moving light follows its own motion vector.
  const resolve = header + `
  uniform sampler2D current, vectors, past;
  uniform vec2 resolution, jitter, pan, pan0;
  uniform float roll, roll0, zoom, zoom0, cap, clip;
  out vec4 color;
  vec3 squash(vec3 c) {c/=1.+luma(c); return vec3(luma(c),c.r-c.b,c.g-.5*(c.r+c.b));}
  vec3 expand(vec3 c) {
    // Solve r=b+y, g=z+b+y/2 for the luma equation.
    float b=c.x-.2126*c.y-.7152*(c.z+.5*c.y);
    vec3 v=vec3(b+c.y,b+.5*c.y+c.z,b);
    return max(vec3(0.),v/max(1.e-3,1.-luma(v)));
  }
  vec4 history(vec2 p) {
    // Catmull-Rom in five taps keeps repeated resampling sharp.
    vec2 size=vec2(textureSize(past,0)), x=p*size, c=floor(x-.5)+.5, f=x-c;
    vec2 a=f*(-.5+f*(1.-.5*f)), b=1.+f*f*(-2.5+1.5*f), g=f*(.5+f*(2.-1.5*f)), d=f*f*(-.5+.5*f);
    vec2 s=b+g, m=(c+g/s)/size, l=(c-1.)/size, r=(c+2.)/size;
    vec4 v=textureLod(past,m,0.)*s.x*s.y;
    float k=s.x*s.y;
    v+=textureLod(past,vec2(m.x,l.y),0.)*s.x*a.y+textureLod(past,vec2(m.x,r.y),0.)*s.x*d.y;
    v+=textureLod(past,vec2(l.x,m.y),0.)*a.x*s.y+textureLod(past,vec2(r.x,m.y),0.)*d.x*s.y;
    k+=s.x*(a.y+d.y)+s.y*(a.x+d.x);
    return max(vec4(0.),v/k);
  }
  void main() {
    vec2 size=vec2(textureSize(current,0)), p=uv*size, ratio=resolution/size;
    ivec2 base=ivec2(p), top=ivec2(size)-1;
    vec3 sum=vec3(0.), mean=vec3(0.), square=vec3(0.);
    float weight=0.;
    for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++) {
      ivec2 c=clamp(base+ivec2(i,j),ivec2(0),top);
      vec3 s=texelFetch(current,c,0).rgb, v=squash(s);
      vec2 d=(vec2(base+ivec2(i,j))+.5+jitter-p)*ratio;
      float k=exp(-1.35*dot(d,d));
      sum+=k*s; weight+=k;
      mean+=v; square+=v*v;
    }
    mean/=9.;
    float fringe=texelFetch(vectors,base,0).w;
    vec3 spread=sqrt(max(vec3(0.),square/9.-mean*mean))*clip*(1.+3.*fringe)+.002;
    // Undo changes of framing, which are exact maps of the image plane.
    vec2 at=(uv-.5-pan)*resolution;
    float turn=roll-roll0, c=cos(turn), s=sin(turn);
    at=vec2(at.x*c+at.y*s,at.y*c-at.x*s)*zoom0/zoom;
    // Derivatives are constant over blocks of two pixels. Smooth the vectors,
    // but not across the edge of a layer.
    vec2 move=texelFetch(vectors,base,0).xy, near=move;
    float share=1.;
    for (int j=-1;j<=1;j+=2) for (int i=-1;i<=1;i+=2) {
      vec2 v=textureLod(vectors,(vec2(base)+.5+vec2(i,j))/size,0.).xy, d=(v-near)*resolution;
      if (dot(d,d)<2.) {move+=v; share+=1.;}
    }
    vec2 old=at/resolution+.5+pan0+move/share;
    vec4 prior=vec4(0.);
    if (all(greaterThan(old,vec2(0.))) && all(lessThan(old,vec2(1.)))) prior=history(old);
    if (clip>0.) {
      vec3 v=squash(prior.rgb), e=(v-mean)/spread;
      float over=max(1.,max(abs(e.x),max(abs(e.y),abs(e.z))));
      if (over>1.) prior.rgb=expand(mean+(v-mean)/over);
    }
    float trust=min(prior.a,cap*(1.+4.*fringe));
    float all_=trust+weight;
    color=all_>1.e-5 ? vec4((prior.rgb*trust+sum)/all_,all_) : vec4(texelFetch(current,base,0).rgb,1.e-5);
  }`;

  // Scattering in the camera. Thirteen taps down, a tent back up.
  const down = header + `
  uniform sampler2D source;
  uniform vec2 texel;
  out vec4 color;
  vec3 s(float x,float y) {return textureLod(source,uv+texel*vec2(x,y),0.).rgb;}
  void main() {
    vec3 c=s(0.,0.)*.125;
    c+=(s(-2.,2.)+s(2.,2.)+s(-2.,-2.)+s(2.,-2.))*.03125;
    c+=(s(0.,2.)+s(-2.,0.)+s(2.,0.)+s(0.,-2.))*.0625;
    c+=(s(-1.,1.)+s(1.,1.)+s(-1.,-1.)+s(1.,-1.))*.125;
    color=vec4(c,1.);
  }`;
  const up = header + `
  uniform sampler2D source, coarse;
  uniform vec2 texel;
  uniform float gain;
  out vec4 color;
  vec3 s(float x,float y) {return textureLod(coarse,uv+texel*vec2(x,y),0.).rgb;}
  void main() {
    vec3 c=s(0.,0.)*4.+(s(-1.,0.)+s(1.,0.)+s(0.,-1.)+s(0.,1.))*2.+s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.);
    color=vec4(mix(textureLod(source,uv,0.).rgb,c/16.,gain),1.);
  }`;

  const finish = header + `
  uniform sampler2D source, glow;
  uniform float bloom, exposure;
  out vec4 color;
  vec3 film(vec3 x) {
    // A shared luminance shoulder preserves hue into warm highlights, and
    // the toe keeps the shadows black.
    x*=.84+1.64/(1.+6.*luma(x));
    x*=vec3(1.08,.94,.89);
    x=max(vec3(0.),mix(vec3(luma(x)),x,1.10));
    vec3 y=x*(2.32*x+.023)/(x*(2.29*x+.67)+.15);
    return pow(clamp(y,vec3(0.),vec3(1.)),vec3(.454545));
  }
  void main() {
    vec3 c=textureLod(source,uv,0.).rgb, g=textureLod(glow,uv,0.).rgb;
    // Light scattered in the lens glows around the highlights. The faint
    // veil it leaves over the rest of the frame is dropped, so black is black.
    float veil=luma(g);
    c+=.15*bloom*veil/((veil+.22)*(1.+2.*veil))*g*vec3(1.45,1.,.66);
    c*=exposure*(1.-.6*dot(uv-.5,uv-.5));
    float d=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    vec3 v=film(c);
    color=vec4(v+d*(1.+v.g)/255.,1.);
  }`;
  return {vertex,volume,probe,scene,resolve,down,up,finish};
})();
