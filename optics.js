// All optical passes operate in scene light. Gamma is applied once, at output.
const Optics = (() => {
  const vertex = `#version 300 es
  out vec2 uv;
  void main() {
    uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(uv * 2.0 - 1.0, 0., 1.);
  }`;

  const header = `#version 300 es
  precision highp float;
  precision highp sampler2D;
  in vec2 uv;
  out vec4 color;
  const float PI = 3.141592653589793;
  const float TAU = 6.283185307179586;
  float sat(float v) {return clamp(v,0.,1.);}
  float sq(float v) {return v*v;}
  mat2 rotate(float a) {
    float c=cos(a),s=sin(a);
    return mat2(c,s,-s,c);
  }
  // Reversible light encoding also works on GPUs without float render targets.
  vec4 packLight(vec3 c) {return vec4(sqrt(max(c, vec3(0.)) / 24.), 1.);}
  vec3 light(sampler2D tex, vec2 p) {
    vec3 v=texture(tex,p).rgb;
    return 24.*v*v;
  }
  `;

  const noiseFunctions = `  float noise(vec2 p) { return textureLod(grain,(p+.5)/512.,0.).r; }
  vec3 noise3(vec2 p) { return textureLod(grain,(p+.5)/512.,0.).gba; }
  float smoothNoise(vec2 p) {
    vec2 f=fract(p);
    return noise(floor(p)+f*f*(3.-2.*f));
  }

`;

  // Each seed describes a fixed world-space direction. Draw both parity
  // images through the inverse ray map instead of smearing a star texture.
  const starVertex = `#version 300 es
  precision highp float;
  precision highp int;
  precision highp sampler2D;
  uniform sampler2D projection;
  uniform float elevation, bearing, roll, zoom;
  uniform vec2 pan, resolution;
  out vec3 tint;
  out float strength;
  const float TAU=6.28318530718;
  float hash(uint x) {
    x^=x>>16u; x*=0x7feb352du;
    x^=x>>15u; x*=0x846ca68bu;
    x^=x>>16u; return float(x)/4294967296.;
  }
  void main(){
    uint seed=uint(gl_VertexID/2)*5u+1u;
    float y=2.*hash(seed)-1.;
    float a=hash(seed+1u)*TAU-bearing;
    float r=sqrt(max(0.,1.-y*y));
    float z=r*cos(a), si=sin(elevation), co=cos(elevation);
    float ca=clamp(si*y+co*z,-1.,1.);
    float parity=(gl_VertexID&1)==0 ? 1. : -1.;
    vec2 v=vec2(r*sin(a),co*y-si*z);
    float sa=max(length(v),1.e-6);
    float theta=atan(sa,ca);
    float x=(parity>0. ? theta : TAU-theta)*4095./TAU;
    int i=clamp(int(x),0,4094);
    vec2 lut=mix(texelFetch(projection,ivec2(i,0),0).rg,
      texelFetch(projection,ivec2(i+1,0),0).rg,fract(x));
    float unit=.186*min(resolution.y,resolution.x*.82)*zoom;
    vec2 dir=mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*v/sa;
    vec2 clip=2.*(pan+parity*dir*lut.x*unit/2.59807621135/resolution);
    gl_Position=vec4(3.,3.,0.,1.);
    gl_PointSize=1.;
    strength=0.; tint=vec3(0.);
    if(lut.x<2.59 || any(greaterThan(abs(clip),vec2(1.01)))) return;
    float mag=hash(seed+2u);
    float lum=(.036+.125*mag*mag+.26*pow(mag,12.)+.75*pow(mag,83.))*lut.y/sa;
    if (lum<.0012) return;
    gl_Position=vec4(clip,0.,1.);
    float color=hash(seed+3u);
    tint=mix(vec3(.52,.69,1.),vec3(1.,.97,.89),smoothstep(.0,.48,color));
    tint=mix(tint,vec3(1.,.64,.35),smoothstep(.58,1.,color));
    strength=sqrt(lum);
    gl_PointSize=clamp(4.5+strength*.47,4.5,6.)*clamp(min(resolution.x,resolution.y)/1080.,.85,1.65);
  }`;

  const starFragment = `#version 300 es
  precision highp float;
  in vec3 tint;
  in float strength;
  out vec4 color;
  void main() {
    vec2 d=gl_PointCoord-.5;
    float d2=dot(d,d);
    float psf=exp(-d2*14.)+.078*exp(-d2*5.5);
    color=vec4(sqrt(tint)*strength*psf*.74,1.);
  }`;

  const scene = header + `
  uniform sampler2D orbits, directions, grain, stars, material, spectral, dustMap, support;
  uniform vec2 resolution, pan;
  uniform float t, elevation, bearing, roll, zoom, disk, temperature, starlight, shutter, quality;
  const float critical = 2.59807621135;
  const float observer = 48.;
  const float axisScale = ${4095/Field.range};
  const float axisOffset = ${Math.cbrt(Field.critical)};

  ` + noiseFunctions + `
  float columnFor(float q) {
    float x=(sign(q)*pow(abs(q),1./3.)+axisOffset)*axisScale;
    return q<0. ? sqrt(max(0.,x*axisOffset*axisScale)) : x;
  }

  // Manual interpolation keeps the orbit atlas independent of float extensions.
  vec2 orbit(float x, float phi, vec2 turn) {
    vec2 p=vec2(x,phi*(767./(3.*PI)));
    ivec2 i=clamp(ivec2(p),ivec2(0),ivec2(4094,766));
    vec2 f=clamp(p-vec2(i),0.,1.);
    vec2 hit=mix(
      mix(texelFetch(orbits,i,0).rg,texelFetch(orbits,i+ivec2(1,0),0).rg,f.x),
      mix(texelFetch(orbits,i+ivec2(0,1),0).rg,texelFetch(orbits,i+ivec2(1,1),0).rg,f.x),f.y);
    if (phi>turn.x && hit.x>1./19. && hit.x<1./3.) {
      float r=1./hit.x;
      hit.y+=2.*(r+log(r-1.)-turn.y);
    }
    return hit;
  }

  // Background radiance is parametrized on the outgoing celestial sphere.
  // Point sources have their own inverse map. The diffuse sky has no
  // longitude seam because its noise coordinates are Cartesian.
  vec3 cosmos(vec3 d, float b, float bend) {
    d.xz=rotate(-bearing)*d.xz;
    d.xy=rotate(.67)*d.xy;
    vec2 p=vec2(d.x+.37*d.z,d.y-.18*d.z)*11.;
    vec3 warp=noise3(p*.71+8.);
    p+=warp.xy*1.2+noise3(p*2.75).xy*.14;
    float cloud=.46*smoothNoise(p)+.26*smoothNoise(p*2.1)
                +.18*smoothNoise(p*4.55)+.1*noise(p*11.);
    float dust=noise(p*15.)*.6+noise(p*36.)*.4;
    float band=exp(-abs(d.y-.31+.29*(cloud-.5))*9.);
    float galaxy=pow(sat(cloud*1.8-.37),3.)*(.08+band)*(.2+dust);
    vec3 mist=mix(vec3(.33,.55,.93),vec3(1.,.78,.57),warp.z);
    vec3 v=vec3(.00014,.00022,.00042)+mist*(.0016*cloud+.081*galaxy);
    vec3 points=textureLod(stars,gl_FragCoord.xy/resolution,0.).rgb;
    vec2 p1=vec2(atan(d.x,-d.z)*3./PI,asin(clamp(d.y,-1.,1.))*1.4);
    vec2 dx=dFdx(p1),dy=dFdy(p1);
    vec3 faint=textureGrad(dustMap,p1,dx,dy).rgb;
    v+=points*points+faint*.053*smoothstep(.06,.25,abs(sin(bend)));
    return v*starlight*step(critical,b)*step(.001,bend);
  }

  // Two overlapping Lagrangian charts. Each chart is transported along
  // circular characteristics for its lifetime. Adjacent charts use
  // different material and join with zero slope and continuous variance.
  vec4 current(vec2 uv, vec2 delta, float clock, float omega, float span, float dr) {
    float i=floor(clock/span);
    float age=clock-i*span;
    float s=age/span;

    float shear=omega*age;
    // UV derivatives include orbital shear across a pixel and a finite
    // shutter along the direction of rotation. Never differentiate atan
    // through its branch cut or differentiate a wrapped time coordinate.
    vec2 offset=vec2(.381966011,.237613);
    vec2 c=uv-fract(i*offset)-vec2(shear/TAU,0.);
    vec2 d=uv-fract((i+1.)*offset)-vec2((shear-omega*span)/TAU,0.);
    // d(omega)/d(log r)=-3 omega / 2. Evaluate the two different
    // footprint ellipses on either side of a chart handoff. The sky
    // and the gas use independent filters.
    float blur=omega*shutter/TAU;
    vec2 dx=vec2(.54*length(vec2(delta.x,blur)),0.);
    vec2 dy=vec2(.48*shear*dr/TAU,.556*delta.y);
    vec4 F=textureGrad(material,c,dx,dy);
    dy.x-=.48*omega*span*dr/TAU;
    vec4 G=textureGrad(material,d,dx,dy);
    float f=s*s*(3.-2.*s);
    return (mix(F,G,f)-.5)*inversesqrt(f*f+sq(1.-f));
  }

  // Transfer along a single intersection. The mean emissivity is set by
  // the relativistic thin-disk flux. Fluctuations affect both the color
  // temperature and emission, before frequency shift and the camera PSF.
  vec4 emission(float r, float az, float j, float grazing, float dt,
                float dr, float da, float height) {
    float u=1./r, lr=log(r/3.);
    float omega=sqrt(.5*u*u*u);
    float g=sqrt((1.-1.5*u)/(1.-1./observer))/(1.-omega*j);
    float radial=sq(textureLod(spectral,vec2((.5+1023.*(r-3.)/16.)/1024.,.5),0.).a);
    float clock=t-dt;
    vec2 uv0=vec2((az+.31*lr)/TAU,lr*.50);
    vec2 footprint=vec2(da/TAU,.50*dr);
    vec4 A=current(uv0,footprint,clock,omega,42.,dr);
    vec4 B=current(uv0*vec2(5.,1.74)+vec2(.13,.43),footprint*vec2(5.,1.74),clock,5.*omega,14.,dr);
    vec4 C=current(uv0*vec2(13.,2.05)+.52,footprint*vec2(13.,2.05),clock,13.*omega,8.,dr);
    float curl=A.a+.42*B.a;
    float fluct=dot(A.rgb,vec3(1.24,1.1,1.08))+dot(B.rgb,vec3(.91,.88,.71))+dot(C.rgb,vec3(.84,.78,.64));
    float density=exp2(clamp(2.30*fluct-.68,-3.8,3.5));
    float intensity=radial*sq(sq(g))*density;
    float kelvin=temperature*sqrt(sqrt(max(1.e-9,radial)))*g*exp2(.166*fluct-.081*abs(height));
    vec3 rgb=textureLod(spectral,vec2((.5+1023.*sat((kelvin-800.)/23200.))/1024.,.5),0.).rgb;
    float column=1.+.78*exp(-grazing*5.);
    float opacity=smoothstep(3.,3.48,r)*(1.-smoothstep(8.,18.5,r));
    float optical=opacity*sat((.46+.48*density+.16*curl)*column);
    vec3 radiance=rgb*rgb*intensity*column*.76;
    return vec4(radiance*disk,optical*sat(disk*3.));
  }

  vec4 layer(vec2 hit,float az,float j,float grazing,float dr,float da,float height) {
    if (hit.x<=1./19. || hit.x>=1./3.) return vec4(0.);
    float r=1./hit.x;
    float delay=observer-r+log((observer-1.)/(r-1.))+hit.y;
    return emission(r,az,j,grazing,delay,dr,da,height);
  }
  vec4 bounds(float phi){
    float X=clamp(phi*(2047./(3.*PI)),0.,2046.9998);
    return mix(texelFetch(support,ivec2(int(X),0),0),texelFetch(support,ivec2(int(X)+1,0),0),fract(X));
  }

  // Integrate the footprint of an unresolved image as three annuli.
  // Differences of the camera's cumulative PSF conserve strip energy
  // when a complete lensing band is narrower than one screen pixel.
  vec4 sliver(float dist,vec4 limits,float pixel,float phi, float az,float proj,float grazing){
    vec4 C=smoothstep(vec4(-1.58),vec4(1.58),(limits-dist)/pixel);
    vec3 w=C.yzw-C.xyz;
    vec4 result=vec4(0.);
    for(int k=0;k<3;k++){
      float p=mix(limits[k],limits[k+1],k==2?.32:.52);
      float b=p*inversesqrt((1.-1./observer)*(1.+sq(p/observer)));
      float x=columnFor(b-critical);
      int c=int(x);
      vec2 turn=mix(texelFetch(directions,ivec2(c,0),0).gb,
                    texelFetch(directions,ivec2(c+1,0),0).gb,fract(x));
      vec2 hit=orbit(x,phi,turn);
      result+=w[k]*layer(hit,az,proj*b,grazing,.17,.009,0.);
    }
    return result;
  }
  void main(){
    vec2 xy=gl_FragCoord.xy-(.5+pan)*resolution;
    float unit=.186*min(resolution.y,resolution.x*.82)*zoom;
    float pixel=critical/unit;
    vec2 plane=rotate(-roll)*xy*pixel;
    float dist=max(1.e-6,length(plane));
    vec2 e=plane/dist;
    float b=dist*inversesqrt((1.-1./observer)*(1.+sq(dist/observer)));
    float x=clamp(columnFor(b-critical),0.,4094.9995);
    vec3 endData=mix(texelFetch(directions,ivec2(int(x),0),0).rgb,
                     texelFetch(directions,ivec2(int(x)+1,0),0).rgb,fract(x));
    float esc=endData.x;
    float si=sin(elevation), co=cos(elevation);
    vec3 n=vec3(0.,si,co), tangent=vec3(e.x,co*e.y,-si*e.y);
    vec3 sky=cosmos(n*cos(esc)+tangent*sin(esc),b,esc);
    float flip=si<0.?-1.:1.;
    float phi=atan(max(.00001,abs(si)),-co*e.y*flip);
    float grazing=max(.00001,length(vec2(si,co*e.y)));
    float az=atan(e.x*sin(phi),co*cos(phi)-si*e.y*sin(phi))+bearing;
    float proj=-co*e.x, j=proj*b;
    float da=pixel/max(.0001,dist)*abs(si)/sq(grazing);
    vec4 acc=vec4(0.);
    // In-plane sight lines need a radial integral. Intersect the
    // Gaussian scale height directly on the near side of the disk.
    float coplanar=1.-smoothstep(.004,.031,abs(si));
    if (coplanar>0. && abs(plane.y)<1.5 && disk>.001) {
      vec4 ribbon=vec4(0.);

      for(int m=0;m<16;m++){
        float ph=(float(m)+.5)*.123*min(1.,b/5.);
        vec2 hit=orbit(x,ph,endData.yz);
        if(hit.x<1./19.||hit.x>1./3.) continue;
        float h=(si*cos(ph)+co*e.y*sin(ph))/.013;
        float a=atan(e.x*sin(ph), co*cos(ph)-si*e.y*sin(ph))+bearing;
        float weight=exp(-.5*h*h)*.24;
        vec4 L=layer(hit,a,j,0.,.021,.012,h);
        ribbon+=L*weight;

      }
      ribbon.a=sat(ribbon.a*1.45);
      acc=coplanar*ribbon;
    }
    if(disk>.001){
      for(int k=0;k<3;k++){
        float center=phi;
        vec2 hit=orbit(x,phi,endData.yz);
        if(k==0 && hit.x>.045 && hit.x<.37){
          float r=1./hit.x;
          float speed=sqrt(.5*hit.x*hit.x*hit.x);
          float delay=observer-r+log((observer-1.)/(r-1.))+hit.y;
          vec2 uv0=vec2((az+.31*log(r/3.))/TAU,.5*log(r/3.));
          vec4 field=current(uv0*vec2(4.,.45)+.37,vec2(.004,.009),t-delay,4.*speed,15.,.006);
          float z=(.011*field.a+.008*field.r)*smoothstep(.045,.066,hit.x)*(1.-smoothstep(.317,.37,hit.x));
          center=clamp(phi+z/max(.038,grazing),.0001,PI);
          hit=orbit(x,center,endData.yz);
        }
        float u=hit.x;
        float du=length(vec2(dFdx(u),dFdy(u)));
        float dr=du/max(u,.05);
        vec4 L=vec4(0.);
        vec4 lim=bounds(phi);
        float span=(lim.w-lim.x)/pixel;
        if(k>0 && span<7. && dist>lim.x-2.*pixel && dist<lim.w+2.*pixel)
          L=sliver(dist,lim,pixel,phi,az,proj,grazing);
        if(k==0 || span>3.){
          float halfAngle=asin(min(.92,.006/max(.011,grazing)));
          float slope=sqrt(max(0.,1./(b*b)-u*u*(1.-u)))/max(u,.05);
          float spread=halfAngle*slope;
          float width=sqrt(.95*dr*dr+.016*spread*spread);
          vec4 mid=layer(hit,az,j,grazing,width,da,0.);
          // Three-point Gauss–Hermite quadrature on a vertical profile.
          // The midplane uses a conical angular offset about the actual ray.
          if(k==0 && quality>.25 && dist>lim.x-.85 && dist<lim.w+1.){
            float dh=1.73205*halfAngle;
            vec4 lo=layer(orbit(x,max(0.,center-dh),endData.yz),az+proj*dh,j,grazing,width*1.7,da,-1.73205);
            vec4 hi=layer(orbit(x,center+dh,endData.yz),az-proj*dh,j,grazing,width*1.7,da,1.73205);
            mid=(4.*mid+lo+hi)/6.;
            float outer=dh*2.3;
            vec4 top=layer(orbit(x,max(0.,center-outer),endData.yz),az+proj*outer,j,grazing,width*3.,da,-3.1);
            vec4 bottom=layer(orbit(x,center+outer,endData.yz),az-proj*outer,j,grazing,width*3.,da,3.1);
            mid.rgb+=.062*(top.rgb+bottom.rgb);
            mid.a+=(1.-mid.a)*.035*(top.a+bottom.a);
          }
          L=mix(L,mid,k==0?1.:smoothstep(3.,7.,span));
        }
        acc+=(1.-acc.a)*L;
        phi+=PI;
        az+=PI;
      }
    }
    color=packLight(sky*(1.-acc.a)+acc.rgb);
  }`;

  const down=header+`
  uniform sampler2D source;
  uniform vec2 texel;
  void main(){
    vec2 d=texel*.86;
    vec3 sum=light(source,uv)*4.;
    sum+=light(source,uv+d)+light(source,uv-d);
    d.x=-d.x;
    sum+=light(source,uv+d)+light(source,uv-d);
    color=packLight(sum*.125);
  }`;

  // Reconstruct the PSF on successively finer lattices. This keeps
  // the wide scattering kernel off the full-resolution critical path.
  const up=header+`
  uniform sampler2D source,coarse;
  uniform vec2 texel;
  uniform float gain;
  void main(){
    vec2 d=texel*.68;
    vec3 sum=light(coarse,uv+d)+light(coarse,uv-d);
    d.x=-d.x;
    sum+=light(coarse,uv+d)+light(coarse,uv-d);
    color=packLight(light(source,uv)*gain+(gain<.031?.0035:.25)*sum);
  }`;
  const finish=header+`
  uniform sampler2D source,glow,wide;
  uniform float bloom,exposure;
  vec3 film(vec3 x) {
    // A shared luminance shoulder preserves hue into warm highlights.
    float lum=dot(x,vec3(.2126,.7152,.0722));
    x*=.84+1.64/(1.+6.*lum);
    x*=vec3(1.08,.94,.89);
    vec3 y=x*(2.32*x+.023)/(x*(2.29*x+.67)+.15);
    return pow(clamp(y,vec3(0.),vec3(1.)),vec3(.454545));
  }
  void main(){
    vec2 pix=1./vec2(textureSize(source,0));
    vec3 c=light(source,uv);
    vec3 v=c*.674+.0815*(light(source,uv+vec2(pix.x,0.))+light(source,uv-vec2(pix.x,0.))
      +light(source,uv+vec2(0.,pix.y))+light(source,uv-vec2(0.,pix.y)));
    vec3 blur=light(glow,uv);
    vec3 flare=vec3(0.);
    for(int i=1;i<=6;i++){
      float f=float(i)/6.;
      vec2 d=vec2(.14*f*f,0.);
      flare+=(light(wide,uv-d)+light(wide,uv+d))*sq(1.-.9*f);
    }
    vec3 scattered=blur*vec3(1.70,1.02,.64)+.047*flare*vec3(1.,.76,.53);
    v+=bloom*scattered*(.04+.96*smoothstep(.018,.177,scattered.r));
    float vignette=1.-.76*dot(uv-.5,uv-.5);
    vec3 pixel=film(v*exposure*vignette);
    float dither=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    pixel+=dither*(.005+.007*pixel.g);
    color=vec4(pixel,1.);
  }`;
  return {vertex,starVertex,starFragment,scene,down,up,finish};
})();
