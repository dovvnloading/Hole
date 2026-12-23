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
  vec4 packLight(vec3 c) {return vec4(sqrt(max(c, vec3(0.)) / 14.), 1.);}
  vec3 light(sampler2D tex, vec2 p) {
    vec3 v=texture(tex,p).rgb;
    return 14.*v*v;
  }
  `;

  const noiseFunctions = `  float noise(vec2 p) { return textureLod(grain,(p+.5)/512.,0.).r; }
  vec3 noise3(vec2 p) { return textureLod(grain,(p+.5)/512.,0.).gba; }
  float smoothNoise(vec2 p) {
    vec2 f=fract(p);
    return noise(floor(p)+f*f*(3.-2.*f));
  }

`;

  // Bake turbulent gas into cylindrical coordinates. Its mip chain filters
  // individual filaments as they recede into the higher-order images.
  const atlas = header + `
  uniform sampler2D grain;
  ` + noiseFunctions + `
  vec3 plasma(float angle, float lr) {
    float a=angle+.32*lr;
    vec2 v=vec2(cos(a),sin(a));
    vec2 p=v*(5.+1.65*lr)+vec2(34.,13.);
    vec3 m=noise3(p+lr*5.);
    float stream=lr+.036*(m.r-.5)+.006*(noise(v*16.+lr*29.)-.5);
    vec2 eddy=noise3(p*2.+stream*15.).yz-.5;
    vec2 loc=vec2(stream*24.,stream*2.)+v*3.3+eddy*.41;
    float coarse=smoothNoise(loc);
    float mid=noise(loc*2.1+v*2.9+eddy*.73);
    float twist=stream+.011*(mid-.5)+.004*(noise(loc*5.)-.5);
    float ribbon=noise(vec2(twist*132.,twist*5.1)+v*10.+eddy*.29);
    float threads=noise(vec2(twist*317.,twist*9.2)+v*19.+eddy);
    float fibrils=noise(vec2(twist*780.,twist*23.)+v*48.);
    float knots=noise(v*41.+stream*128.+eddy*2.);
    vec2 gasCoord=v*(14.+lr*4.)+stream*vec2(90.,57.)+eddy*3.1;
    float smoke=0.;
    for(int i=0;i<5;i++){
      smoke+=abs(noise(gasCoord)-.5)-.188;
      gasCoord=mat2(1.68,1.21,-1.21,1.68)*gasCoord;
    }
    float turbulent=smoke*.59+dot(vec3(coarse,mid,ribbon)-.5, vec3(.86,.55,.49))
      +dot(vec3(threads,fibrils,knots)-.5,vec3(.29,.15,.35));
    return vec3(turbulent,m.b,twist-lr);
  }

  void main(){
    float lr=uv.y*2.25-.35;
    vec3 gas=plasma(uv.x*TAU,lr);
    float lanes=lr+gas.z*.46;
    float bands=.38*(noise(vec2(lanes*15.,5.5))-.5)
               +.33*(noise(vec2(lanes*46.,17.))-.5)
               +.26*(noise(vec2(lanes*122.,9.))-.5)
               +.19*(noise(vec2(lanes*289.,11.))-.5);
    float structure=gas.x+bands*.72;
    color=vec4(.5+structure*.42,gas.y,.5+gas.z*18.,.5+gas.x*.46);
  }`;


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
    float lum=(.018+.085*mag*mag+.9*pow(mag,15.)+3.*pow(mag,115.))*lut.y/sa;
    if (lum<.0012) return;
    gl_Position=vec4(clip,0.,1.);
    float color=hash(seed+3u);
    tint=mix(vec3(.52,.69,1.),vec3(1.,.97,.89),smoothstep(.0,.48,color));
    tint=mix(tint,vec3(1.,.64,.35),smoothstep(.58,1.,color));
    strength=sqrt(lum);
    gl_PointSize=clamp(3.6+strength*.95,3.6,6.)*clamp(resolution.y/950.,.8,2.);
  }`;

  const starFragment = `#version 300 es
  precision highp float;
  in vec3 tint;
  in float strength;
  out vec4 color;
  void main() {
    vec2 d=gl_PointCoord-.5;
    float d2=dot(d,d);
    float psf=exp(-d2*27.)+.052*exp(-d2*9.);
    color=vec4(sqrt(tint)*strength*psf*.74,1.);
  }`;

  const scene = header + `
  uniform sampler2D orbits, directions, grain, stars, material, spectral, dustMap;
  uniform vec2 resolution, pan;
  uniform float t, elevation, bearing, roll, zoom, disk, temperature, starlight, preview;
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
    vec2 f=fract(p);
    vec2 hit=mix(
      mix(texelFetch(orbits,i,0).rg,texelFetch(orbits,i+ivec2(1,0),0).rg,f.x),
      mix(texelFetch(orbits,i+ivec2(0,1),0).rg,texelFetch(orbits,i+ivec2(1,1),0).rg,f.x),f.y);
    if (phi>turn.x && hit.x>1./19. && hit.x<1./3.) {
      float r=1./hit.x;
      hit.y+=2.*(r+log(r-1.)-turn.y);
    }
    return hit;
  }

  vec3 cosmos(vec3 d, float b, float bend) {
    // Sky coordinates are attached to the outgoing ray, so distant stars
    // shear and turn into arcs when they pass through the Einstein ring.
    d.xz=rotate(-bearing)*d.xz;
    d.xy=rotate(.48)*d.xy;
    // Both the point sources and the diffuse Milky Way lie on the same
    // celestial sphere. Filter and conserve the surface brightness of arcs.
    vec3 local=d;
    local.xy=rotate(-1.14)*local.xy;
    vec2 p=local.xy*vec2(7.9,11.7)+local.z*vec2(4.,-1.);
    vec3 warp=noise3(p*.7+7.);
    p+=warp.xy*1.3+noise3(p*2.75).xy*.18;
    float clouds=smoothNoise(p)*.46+smoothNoise(p*2.2)*.26+
      smoothNoise(p*4.7)*.14+noise(p*10.)*.09+noise(p*27.)*.05;
    float dust=noise(p*11.)*.45+noise(p*24.)*.32+noise(p*59.)*.23;
    float band=exp(-abs(local.y+.144+.13*(clouds-.5))*7.);
    float wisp=pow(sat(clouds*1.6-.33),3.)*(.04+band)*(.05+1.5*dust);
    vec3 nebula=mix(vec3(.29,.51,.92),vec3(.84,.71,.61),sat(warp.z*1.45-.12));
    vec3 sky=vec3(.00055,.00073,.00113)+(.0024*clouds+.12*wisp)*nebula;
    vec3 points=textureLod(stars,gl_FragCoord.xy/resolution,0.).rgb;
    // Faint unresolved background stars. Use the ray footprint to
    // suppress texture streaks immediately at the axial caustics.
    vec2 dp=vec2(atan(local.x,-local.z),asin(clamp(local.y,-1.,1.)));
    vec2 dpUV=vec2(dp.x*4./PI,dp.y*1.3);
    vec2 dx=dFdx(local.xy)*1.29, dy=dFdy(local.xy)*1.29;
    vec3 faint=textureGrad(dustMap,dpUV+vec2(.12,.17),dx,dy).rgb;
    vec3 haze=textureGrad(dustMap,dpUV*2.+.66,dx*2.,dy*2.).rgb;
    sky+=points*points+(faint*.081+haze*.11)*smoothstep(.006,.125,abs(sin(bend)));
    return sky*starlight*step(critical,b)*step(.01,bend);
  }

  // Two advected samples crossfade before Keplerian shear becomes excessive.
  // Radius is logarithmic so that small eddies remain visible at the inside.
  // Composite one intersection with the radiating disk, front to back.
  vec4 sheet(vec2 hit, float azimuth, float j, float grazing, float lod) {
    float u=hit.x;
    if (u<=1./19. || u>=1./3.) return vec4(0.);
    float r=1./u, lr=log(r/3.);
    float omega=sqrt(.5*u*u*u);
    // t and delay are coordinate times in Rs/c. j is the conserved Lz/E
    // of the photon travelling FROM the orbiting gas TO the camera.
    float delay=observer-r+log((observer-1.)/(r-1.))+hit.y;
    float phase=(t-delay)/64.;
    float slope=omega*64./TAU;
    vec2 uvGas=vec2(azimuth/TAU,(lr+.35)/2.25);
    // Stagger the material offset on each renewal. An offset only
    // changes when that layer has zero weight and zero weight slope.
    vec2 p=uvGas-vec2((fract(phase)-.5)*slope+fract(.381966*(1.+floor(phase))),0.);
    vec2 q=uvGas-vec2((fract(phase+.5)-.5)*slope+fract(.381966*floor(phase+.5)),0.);
    vec4 flow=mix(textureLod(material,p,lod),textureLod(material,q,lod),.5+.5*cos(phase*TAU));
    float structure=(flow.r-.5)/.42+(.5-flow.g)*.17;
    float density=exp2(5.65*structure);
    float g=sqrt((1.-1.5*u)/(1.-1./observer))/(1.-omega*j);
    float radial=sq(textureLod(spectral,vec2((.5+1023.*(r-3.)/16.)/1024.,.5),0.).a);
    float received=radial*sq(sq(g));
    float kelvin=temperature*sqrt(sqrt(received));
    vec3 rgb=textureLod(spectral,vec2((.5+1023.*sat((kelvin-800.)/23200.))/1024.,.5),0.).rgb;
    rgb*=rgb;
    float column=1.+.92*exp(-grazing*6.);
    float opacity=smoothstep(3.,3.35,r)*(1.-smoothstep(8.,18.,r));
    float optical=opacity*sat((.36+.91*density)*column);
    vec3 radiance=rgb*received*density*column*.875;
    return vec4(radiance*disk,optical*sat(disk*3.));
  }

  void main() {
    vec2 xy=gl_FragCoord.xy-(.5+pan)*resolution;
    float unit=.186*min(resolution.y,resolution.x*.82)*zoom;
    vec2 plane=rotate(-roll)*xy*critical/unit;
    float dist=max(1.e-5,length(plane));
    vec2 e=plane/dist;
    float b=dist*inversesqrt((1.-1./observer)*(1.+sq(dist/observer)));
    float q=b-critical;
    float x=clamp(columnFor(q),0.,4094.999);
    vec3 endData=mix(texelFetch(directions,ivec2(int(x),0),0).rgb,
                     texelFetch(directions,ivec2(int(x)+1,0),0).rgb,fract(x));
    float esc=endData.x;
    vec2 turn=endData.yz;
    float si=sin(elevation), co=cos(elevation);
    vec3 n=vec3(0.,si,co), tangent=vec3(e.x,co*e.y,-si*e.y);
    vec3 sky=cosmos(n*cos(esc)+tangent*sin(esc),b,esc);

    float flip=si<0.?-1.:1.;
    // The root of the vertical coordinate gives the first disk-plane
    // crossing. Adding pi yields the next crossing along the same ray.
    float phi=atan(max(.0001,abs(si)),-co*e.y*flip);
    float grazing=length(vec2(si,co*e.y));
    float az=atan(e.x*sin(phi),co*cos(phi)-si*e.y*sin(phi))+bearing;
    float j=-co*e.x*b;
    vec4 acc=vec4(0.);

    // At grazing elevations a ray can stay in the emitting layer for a
    // finite distance. Integrate along the equator as the crossing thins.
    float edge=1.-smoothstep(.005,.046,abs(si));
    if (edge>0. && abs(plane.y)<1.35 && disk>.001) {
      // Direct near-side integral for a nearly coplanar view. Sample
      // the finite-height envelope instead of a singular zero-width plane.
      float r=max(4.6,b);
      float height=(plane.y*(1.-r/observer)+si*r)/(.021*r);
      float azimuth=asin(clamp(plane.x/r,-1.,1.))+bearing;
      vec4 ribbon=sheet(vec2(1./r,0.),azimuth+.08*height,j,0.,1.5);
      float depth=exp(-abs(height)*1.5);
      acc=vec4(ribbon.rgb*depth*3.2,ribbon.a*sat(3.*depth))*edge;
    }
    if (disk>.001) {
      for(int layer=0;layer<3;layer++){
        vec2 hit=orbit(x,phi,turn);
        float u=hit.x;

        float lod=clamp(log2(max(.0001,length(vec2(dFdx(u),dFdy(u)))*162./max(u,.052))),0.,4.5);
        vec4 l=sheet(hit,az,j,grazing,lod);
        // Resolve the subpixel higher-order band across the ray's
        // radial footprint, where adjacent rays can make different turns.
        if (preview<.5 && layer>0 && abs(q)<.055 && abs(q)<3.*critical/unit) {
          vec4 sum=vec4(0.);
          for (int tap=0;tap<6;tap++) {
            float dq=q+((float(tap)+.5)/6.-.5)*critical/unit;
            float coord=columnFor(dq);
            vec2 sub=mix(texelFetch(directions,ivec2(int(coord),0),0).gb,
                         texelFetch(directions,ivec2(int(coord)+1,0),0).gb,fract(coord));
            sum+=sheet(orbit(coord,phi,sub),az,-co*e.x*(critical+dq),grazing,lod);
          }
          l=sum/6.;
        }
        // Finite scale height. The corona has a broader, cooler spectrum
        // and extends slightly above and below the disk midplane.
        if (preview<.5 && layer<2 && grazing>.016) {
          float dh=asin(.008/max(grazing,.031));
          vec2 h1=orbit(x,max(0.,phi-dh),turn);
          vec2 h2=orbit(x,phi+dh,turn);
          vec4 atmosphere=sheet(h1,az,j,grazing,lod+1.8)
                         +sheet(h2,az,j,grazing,lod+1.8);
          l.rgb+=atmosphere.rgb*vec3(.14,.102,.064);
          l.a+=(1.-l.a)*.16*atmosphere.a;
        }
        acc+=(1.-acc.a)*l;

        phi+=PI;
        az+=PI;
      }
    }
    vec3 result=sky*(1.-acc.a)+acc.rgb;
    color=packLight(result);
  }`;

  // A multiresolution optical scatter pyramid preserves tight highlights
  // while also spreading a little light over a large part of the frame.
  const down = header + `
  uniform sampler2D source;
  uniform vec2 texel;
  void main(){
    vec2 d=texel*.79;
    vec3 sum=light(source,uv)*4.;
    sum+=light(source,uv+d)+light(source,uv-d);
    d.x=-d.x;
    sum+=light(source,uv+d)+light(source,uv-d);
    color=packLight(sum*.125);
  }`;

  const finish = header + `
  uniform sampler2D source, b0, b1, b2, b3, b4, b5, b6;
  uniform float bloom, exposure, preview;
  uniform vec2 resolution;

  vec3 tent(sampler2D m,vec2 p) {
    if (preview>.5) return light(m,p);
    vec2 d=.62/vec2(textureSize(m,0));
    vec3 a=light(m,p+d)+light(m,p-d);
    d.x=-d.x;
    return .25*(a+light(m,p+d)+light(m,p-d));
  }
  vec3 film(vec3 x) {
    vec3 shoulder=x*(2.51*x+.03)/(x*(2.43*x+.59)+.14);
    return pow(clamp(shoulder,vec3(0.),vec3(1.)),vec3(.454545));
  }
  void main(){
    vec3 v=light(source,uv);
    vec3 scatter=.056*tent(b0,uv)+.049*tent(b1,uv)+.053*tent(b2,uv)
                +.075*tent(b3,uv)+.086*tent(b4,uv)+.052*tent(b5,uv)+.024*tent(b6,uv);
    vec3 flare=vec3(0.);
    if (preview<.5) for(int i=1;i<=8;i++){
      float f=float(i)/8.;
      vec2 d=vec2(.152*f*f,0.);
      flare+=(light(b3,uv-d)+light(b3,uv+d))*sq(1.-.93*f);
    }

    vec3 radiance=scatter*vec3(1.,.76,.6)+.012*flare*vec3(1.,.79,.57);
    v+=bloom*radiance*(.052+.948*smoothstep(.009,.065,radiance.r));
    float vignette=1.-.84*dot(uv-.5,uv-.5);
    vec3 pixel=film(max(vec3(0.),v)*exposure*vignette);
    float dither=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    pixel+=dither*(.009+.015*pixel.g);
    color=vec4(pixel,1.);
  }`;
  return {vertex,starVertex,starFragment,atlas,scene,down,finish};
})();
