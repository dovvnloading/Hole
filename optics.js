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

  const scene = header + `
  uniform sampler2D orbits, directions, grain, stars, material;
  uniform vec2 resolution;
  uniform float t, elevation, bearing, roll, zoom, disk, shift, starlight;
  const float critical = 2.59807621135;
  const float observer = 48.;
  const float axisScale = ${4095/Field.range};
  const float axisOffset = ${Math.cbrt(Field.critical)};

  ` + noiseFunctions + `
  // Manual interpolation keeps the orbit atlas independent of float extensions.
  float reciprocalR(float x, float phi) {
    vec2 p=vec2(x,phi*(767./(3.*PI)));
    ivec2 i=clamp(ivec2(p),ivec2(0),ivec2(4094,766));
    vec2 f=fract(p);
    return mix(
      mix(texelFetch(orbits,i,0).r,texelFetch(orbits,i+ivec2(1,0),0).r,f.x),
      mix(texelFetch(orbits,i+ivec2(0,1),0).r,texelFetch(orbits,i+ivec2(1,1),0).r,f.x),f.y);
  }

  vec3 cosmos(vec3 d, vec3 local, float b) {
    // Sky coordinates are attached to the outgoing ray, so distant stars
    // shear and turn into arcs when they pass through the Einstein ring.
    d.xz=rotate(-bearing)*d.xz;
    d.xy=rotate(.48)*d.xy;
    vec2 q=vec2(atan(d.x,-d.z),asin(clamp(d.y,-1.,1.)));
    vec2 s=vec2(q.x*(3./PI),q.y*1.04)+vec2(.135,.736);
    vec2 gradX=dFdx(d.xy)*.98, gradY=dFdy(d.xy)*.98;
    vec4 star=textureGrad(stars,s,gradX,gradY);
    vec4 fine=textureGrad(stars,s*2.+.451,2.*gradX,2.*gradY);

    local.xz=rotate(-bearing)*local.xz;
    local.xy=rotate(-.66)*local.xy;
    vec2 z=vec2(atan(local.x,-local.z),asin(clamp(local.y,-1.,1.)));
    vec2 nebUV=vec2(z.x*(10./PI),z.y*3.3)+vec2(.8,.387);
    vec2 nx=dFdx(local.xy)*3.2, ny=dFdy(local.xy)*3.2;
    vec4 nearby=textureGrad(stars,nebUV,nx,ny);
    vec4 dustStars=textureGrad(stars,nebUV*1.8+.21,nx*1.8,ny*1.8);
    vec2 p=local.xy*vec2(16.,33.)+local.z*vec2(4.,-1.);
    vec3 warp=noise3(p*.7+7.);
    p+=warp.xy*1.3+noise3(p*2.75).xy*.18;
    float clouds=smoothNoise(p)*.46+smoothNoise(p*2.2)*.26+
      smoothNoise(p*4.7)*.14+noise(p*10.)*.09+noise(p*27.)*.05;
    float dust=noise(p*11.)*.45+noise(p*24.)*.32+noise(p*59.)*.23;
    float band=exp(-abs(local.y+.055+.063*(clouds-.5))*15.);
    float wisp=pow(sat(clouds*1.6-.33),3.)*(.06+band)*(.09+1.72*dust);
    vec3 nebula=mix(vec3(.29,.51,.92),vec3(.84,.71,.61),sat(warp.z*1.45-.12));
    vec3 sky=vec3(.00055,.00073,.00113)+(.0028*clouds+.089*wisp)*nebula;
    vec3 points=star.rgb*(.8+star.a*2.)+.31*fine.rgb;

    sky+=(points*points*.15+points*.044)*smoothstep(.03,.24,abs(sin(2.3/max(1.,b)-b/48.)));
    vec3 field=nearby.rgb*(.78+nearby.a*1.9)+dustStars.rgb*.36;
    sky+=(field*field*(.33+.72*band)+field*.073)*smoothstep(3.15,5.4,b);
    return sky*starlight*smoothstep(critical,critical+.045,b);
  }

  // Two advected samples crossfade before Keplerian shear becomes excessive.
  // Radius is logarithmic so that small eddies remain visible at the inside.
  // Composite one intersection with the radiating disk, front to back.
  vec4 sheet(float u, float azimuth, float tangential, float grazing, float order, float phi, float lod) {
    if (u<.052 || u>.435) return vec4(0.);
    float r=1./u;
    float lr=log(r/3.);

    float phase=t*.042;
    float velocity=exp(-1.5*lr)*1.37;
    vec2 uvGas=vec2(azimuth/TAU,(lr+.35)/2.25);
    vec2 uv1=uvGas+vec2((fract(phase)-.5)*velocity,0.);
    vec2 uv2=uvGas+vec2((fract(phase+.5)-.5)*velocity,0.);
    vec4 flow=mix(textureLod(material,uv1,lod),textureLod(material,uv2,lod),.5+.5*cos(phase*TAU));
    vec3 gas=(flow.rgb-vec3(.5,0.,.5))/vec3(.42,1.,18.);
    float structure=gas.x+(.5-gas.y)*.17;
    float density=exp2(4.75*structure);
    float inner=smoothstep(2.31,3.49,r+gas.z*7.+.33*structure);
    float outer=1.-smoothstep(8.,18.7,r+structure*.82);
    float fill=inner*outer;
    float front=1.-smoothstep(.42,1.57,phi);
    float heat=exp(-2.75*lr)*(.52+front*.98);
    float beam=1./max(.48, 1.+shift*tangential*inversesqrt(2.*r-2.));
    float doppler=beam*sqrt(max(.1,1.-1.5*u));
    float flux=(.14+.86*density)*heat*pow(doppler,2.25);
    float glow=1.+.69*exp(-sq((r-3.28)/.28))+.34*exp(-sq((r-4.87)/.19));
    float fade=exp(-.96*order);
    float lightness=flux*glow*fade*(.84+.25*gas.y);
    float temp=sat(.87-.48*lr+.27*structure+.26*(beam-1.)-.095*order+front*.08);
    vec3 ember=mix(vec3(1.,.23,.055),vec3(1.,.54,.25),smoothstep(.03,.75,temp));
    ember=mix(ember,vec3(1.,.87,.7),smoothstep(.65,1.1,temp));
    float column=1.+1.04*exp(-grazing*6.);
    float optical=fill*min(1.,(.42+1.1*density)*column*exp(-.54*max(0.,lr-.65)));
    return vec4(ember*lightness*fill*column*2.42*disk, optical*min(1.,disk*2.));
  }

  void main() {
    vec2 xy=gl_FragCoord.xy-.5*resolution;
    float unit=.186*min(resolution.y,resolution.x*.82)*zoom;
    vec2 plane=rotate(-roll)*xy*critical/unit;
    float dist=max(1.e-5,length(plane));
    vec2 e=plane/dist;
    float b=min(31.99,dist*inversesqrt(1.+sq(dist/observer)));
    float q=b-critical;
    float x=(sign(q)*pow(abs(q),1./3.)+axisOffset)*axisScale;
    float esc=mix(texelFetch(directions,ivec2(int(x),0),0).r,
                  texelFetch(directions,ivec2(int(x)+1,0),0).r,fract(x));
    float si=sin(elevation), co=cos(elevation);
    vec3 n=vec3(0.,si,co), tangent=vec3(e.x,co*e.y,-si*e.y);
    vec3 sky=cosmos(n*cos(esc)+tangent*sin(esc),normalize(-n+tangent*(dist/48.-.16/max(1.,b))),b);

    float flip=si<0.?-1.:1.;
    // The root of the vertical coordinate gives the first disk-plane
    // crossing. Adding pi yields the next crossing along the same ray.
    float phi=atan(max(.0001,abs(si)),-co*e.y*flip);
    float grazing=length(vec2(si,co*e.y));
    float az=atan(e.x*sin(phi),co*cos(phi)-si*e.y*sin(phi))+bearing;
    float angularMomentum=co*e.x*b;
    vec4 acc=vec4(0.);

    // At grazing elevations a ray can stay in the emitting layer for a
    // finite distance. Integrate along the equator as the crossing thins.
    float edge=1.-smoothstep(.005,.046,abs(si));
    if (edge>0. && abs(plane.y)<1.35 && disk>.001) {
      float r=max(3.25,b*.93);
      float beamHeight=(plane.y*(1.-r/observer)+si*r)/(.018*r);
      float energy=exp(-abs(beamHeight)*1.34);
      float azimuth=asin(clamp(plane.x/r,-1.,1.))+bearing;
      float wisps=textureLod(material,vec2(azimuth/TAU+t*.026,log(r/3.)*.44+.16+beamHeight*.044),1.5).r;
      float core=energy*exp2((wisps-.5)*4.);
      float lightness=core*7.5*pow(3./r,2.64)*(1.-smoothstep(12.,19.,r));
      acc=vec4(lightness*vec3(1.,.53,.22)*disk,sat(core*3.))*edge*min(1.,disk*3.);
    }
    if (disk>.001) {
      for(int layer=0;layer<3;layer++){
        float u=reciprocalR(x,phi);

        float order=mix(float(layer),max(0.,phi/PI-.68),edge);
        float lod=clamp(log2(max(.0001,length(vec2(dFdx(u),dFdy(u)))*162./max(u,.052))),0.,4.5);
        vec4 l=sheet(u,az,angularMomentum*u,grazing,order,phi,lod);
        // Finite scale height. The corona has a broader, cooler spectrum
        // and extends slightly above and below the disk midplane.
        if (layer<2 && grazing>.016) {
          float dh=.009/max(grazing,.031);
          float h1=reciprocalR(x,max(0.,phi-dh));
          float h2=reciprocalR(x,phi+dh);
          vec4 atmosphere=sheet(h1,az,angularMomentum*h1,grazing,order,phi,lod+1.8)
                         +sheet(h2,az,angularMomentum*h2,grazing,order,phi,lod+1.8);
          l.rgb+=atmosphere.rgb*vec3(.20,.14,.084);
          l.a+=(1.-l.a)*.16*atmosphere.a;
        }
        acc+=(1.-acc.a)*l;

        phi+=PI;
        az+=PI;
      }
    }
    vec3 result=sky*(1.-acc.a)+acc.rgb;
    float ringWidth=max(.004,critical*.69/unit);
    float ring=exp(-abs(q-.005)/ringWidth)*min(1.,.011/ringWidth);
    result+=vec3(1.,.68,.39)*ring*disk*(1.-.88*acc.a)*(.62-.31*e.x);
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
  uniform float bloom, exposure;
  uniform vec2 resolution;

  vec3 tent(sampler2D m,vec2 p) {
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
    for(int i=1;i<=8;i++){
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
  return {vertex,atlas,scene,down,finish};
})();
