// HOLE's portable ray kernel. All distances use Rs. No JS callbacks in
// either the projection or shading loops. See tools/build.sh.
typedef unsigned int U;
typedef unsigned char B;
typedef unsigned short S;
#define PI 3.141592653589793f
#define TAU 6.283185307179586f
#define R 48.f
#define BC 2.59807621135f
#define FL __builtin_floorf
#define FABS __builtin_fabsf
#define SQ __builtin_sqrtf
#define MIN __builtin_fminf
#define MAX __builtin_fmaxf
static inline float sat(float x){return MIN(1.f,MAX(x,0.f));}
static inline float sq(float x){return x*x;}
static inline float mix(float a,float b,float t){return a+(b-a)*t;}
static inline float smooth(float x){x=sat(x);return x*x*(3-2*x);}
static inline float fract(float x){return x-FL(x);}
typedef union {float f;U u;} Bits;
// Range reduction keeps the polynomial argument small. The core ray
// directions, flux and turning times come from the same JS tables as GL.
static inline float lg(float f){
  Bits z={.f=f};
  float n=(float)(int)(z.u>>23)-127;
  z.u=(z.u&8388607)|0x3f800000;
  float q=(z.f-1)/(z.f+1),r=q*q;
  return n*.69314718056f+2*q*(1+r*(.33333333f+r*(.2f+r*(.14285714f+r*.1111111f))));
}
static inline float exp2f_fast(float f){
  float n=FL(f),x=f-n; Bits z={.u=(U)((int)n+127)<<23};
  return z.f*(1+x*(.693146f+x*(.2402265f+x*(.055504f+x*(.009618f+x*.00156f)))));
}
static inline float cubeRoot(float x){
  Bits z={.f=x};
  z.u=z.u/3+709921077u;
  float r=z.f;
  r=(2*r+x/(r*r))*.3333333333f;
  r=(2*r+x/(r*r))*.3333333333f;
  return r;
}
static inline float spin(float x){
  x-=TAU*FL(.5f+x/TAU);
  x=MAX(-PI-x,MIN(x,PI-x));
  float y=x*x;
  return x*(1+y*(-.16666666f+y*(.00833333f+y*(-.000198413f+y*(.00000275573f-y*.0000000250521f)))));
}
static inline float angle(float y,float x){
  float a=FABS(y), b=FABS(x), q=MIN(a,b)/MAX(1.e-12f,MAX(a,b)),v=q*q;
  float p=q*(.99997726f+v*(-.33262347f+v*(.19354346f+v*(-.11643287f+v*(.05265332f-.0117212f*v)))));
  if(a>b)p=PI*.5f-p;
  if(x<0)p=PI-p;
  return y<0?-p:p;
}
typedef struct {float esc,turn,star,unused;} Direction;
typedef struct {float lo,m1,m2,hi;} Limits;
typedef struct {U index;float a,lr,omega,delay,power,temp,filter;} Hit;
typedef struct {float u,d;} Ray;
typedef struct {float r,g,b;} Color;
typedef struct {S u,t;} Cell;
typedef struct {B r,g,b,a;} Pixel;
typedef struct {U index;float power;} Light;
static Direction dirs[4096];
static Limits bands[2048];
static Pixel spectral[1024];
static float radial[1024],heat[1024],response[1024][3];
static int levels[10];
static Cell *table;
static B *gas,*sky;
static Pixel *out,*back;
static Hit *hits;
static int count,maxHits;
static Color *buffer;
static inline Cell* cell(int i,int j){return &table[(j<<12)+i];}
static inline Ray rayAt(int i,float x,float phi) {
  float coord=phi*(767/(3*PI));
  int j=MIN(766,(int)coord);
  float y=coord-(float)j;
  Cell *p=cell(i,j);
  float u=mix(mix(p[0].u,p[1].u,x),mix(p[4096].u,p[4097].u,x),y);
  float d=mix(mix(p[0].t,p[1].t,x),mix(p[4096].t,p[4097].t,x),y);
  return (Ray){u/131070.f,d/2048.f};
}
static inline float slopeAt(int i,float phi){
  float coord=phi*(767/(3*PI));
  int j=MIN(766,(int)coord);
  Cell *p=cell(i,j);
  return mix((float)p[1].u-p[0].u,(float)p[4097].u-p[4096].u,coord-j)/131070.f;
}
static inline float sample(int level,float u,float v){
  int width=2048>>level,h=1024>>level;
  float x=u*width-.5f,y=v*h-.5f;
  int i=(int)FL(x), j=(int)FL(y);
  x-=i; y-=j;
  B *p=gas+levels[level];
  int l=i&(width-1),r=(i+1)&(width-1);
  int b=(j&(h-1))*width,t=((j+1)&(h-1))*width;
  return mix(mix(p[b+l],p[b+r],x),mix(p[t+l],p[t+r],x),y);
}
static inline float advect(int level,float u,float v,float time,float w,float span){
  float n=FL(time/span),age=time-n*span;
  float f=smooth(age/span);
  u-=w*age+n*.381966011f;
  v-=n*.237613f;
  float a=sample(level,u,v);
  float b=sample(level,u+w*span-.381966011f,v-.237613f);
  return (mix(a,b,f)-127.5f)*(1+1.58f*f*(1-f));
}
static inline float coord(float b){
  float q=b-BC;
  float a=1.37472963699f; // cbrt(bc)
  float k=4095.f/(3.58070631f+a);
  float x=(a+(q<0?-1:1)*cubeRoot(FABS(q)))*k;
  return MIN(4094.9995f,q<0?SQ(MAX(0.f,x*a*k)):x);
}
extern B __heap_base;
U base(void){return (U)(unsigned long)&__heap_base;}
U dirPtr(void){return (U)(unsigned long)dirs;}
U bandPtr(void){return (U)(unsigned long)bands;}
U colorPtr(void){return (U)(unsigned long)spectral;}
void init(Cell *T,B *G,B *S){
  gas=G;sky=S;table=T;
  for(int i=0;i<1024;i++){
    Pixel p=spectral[i];
    radial[i]=sq(p.a/255.f);
    heat[i]=SQ(p.a/255.f);
    response[i][0]=sq(p.r/255.f);
    response[i][1]=sq(p.g/255.f);
    response[i][2]=sq(p.b/255.f);
  }
  levels[0]=0;
  for(int k=1;k<10;k++){
    int w=2048>>k,h=1024>>k;
    levels[k]=levels[k-1]+w*h*4;
    for(int j=0;j<h;j++)for(int i=0;i<w;i++){
      B *p=gas+levels[k-1]+4*w*j+2*i;
      gas[levels[k]+j*w+i]=(p[0]+p[1]+p[w*2]+p[w*2+1]+2)>>2;
    }
  }
}
void layout(Pixel *dst, Pixel *background,Hit *samples,int capacity,Color *buf){
  out=dst;back=background;hits=samples;maxHits=capacity;buffer=buf;
}
static inline float add(int index,Ray h,float j,float az,float grazing,float turn,
    float closest,float phi,float transmission,float temp,float disk,float width,float coverage) {
  if(h.u<1/19.f||h.u>1/3.f||count>=maxHits)return transmission;
  float r=1/h.u;
  int n=MIN(1023,(int)((r-3)*(1023.f/16)+.5f));
  float w=SQ(.5f*h.u*h.u*h.u);
  float g=SQ((1-1.5f*h.u)*(48.f/47.f))/(1-w*j);
  float f=radial[n]*sq(sq(g))*disk*coverage*transmission;
  if(f<.000016f)return transmission;
  float x=lg(r-1),star=r+x;
  float dt=R+3.8501476017f-star+h.d+(phi>turn?2*(star-closest):0);
  float lr=lg(r/3.f);
  float col=1+.78f*exp2f_fast(-grazing*7.2134752f);
  float lod=MIN(7.f,MAX(0.f,1.44269504f*lg(MAX(1.f,width*590))));
  hits[count++]=(Hit){index,(az+.31f*lr)/TAU,lr*.5f,w/TAU,dt,
       f*col*.83f, temp*heat[n]*g,lod};
  return transmission*(1-.94f*smooth((r-3)/.48f)*smooth((18.5f-r)/10.5f)*coverage*sat(3*disk));
}
static inline float bilinearSky(float x,float y){
  float a=x*2048,b=y*2048;
  int i=(int)FL(a),j=(int)FL(b);
  a-=i;b-=j;
  int k=(j&2047)<<11,l=((j+1)&2047)<<11;
  int p=i&2047,q=(i+1)&2047;
  return mix(mix(sky[k+p],sky[k+q],a),mix(sky[l+p],sky[l+q],a),b);
}
static inline float cdf(float x){return smooth(.5f+x*.33f);}
static inline Limits interval(float phi){
  float f=MIN(2046.9998f,phi*(2047/(3*PI)));
  int i=(int)f;
  Limits a=bands[i],b=bands[i+1];
  f-=i;
  return (Limits){mix(a.lo,b.lo,f),mix(a.m1,b.m1,f),mix(a.m2,b.m2,f),mix(a.hi,b.hi,f)};
}
int project(int W,int H,int start,int step,float scale,float px,float py,
            float si,float co,float sr,float cr,float bearing,float temp,float disk,float starlight,int adaptive) {
  count=0;
  float cb=spin(PI*.5f+bearing),sb=spin(bearing);
  int ii=0;
  for(int row=start;row<H;row+=step){
    float dy=(py-row-.5f)*scale;
    float rmin=sq(MAX(0,2.44f-6*scale)),rmax=sq(2.75f+6*scale);
    int dense=!adaptive||row==0||row==H-1;
    for(int col=0;col<W;col++,ii++){
      float dx=(col+.5f-px)*scale;
      // Keep a native sampling grid throughout the critical annulus.
      // Eco uses a quincunx outside that region.
      float q=dx*dx+dy*dy;
      int fine=dense || (q>rmin && q<rmax) || col==0 || col==W-1;
      if(!fine && ((col^row)&1)){
        back[ii]=(Pixel){0,0,0,0};
        continue;
      }
      float pixel=fine?scale:scale*1.26f;
      float x=dx*cr+dy*sr,y=dy*cr-dx*sr;
      float p=SQ(x*x+y*y+1.e-12f),ex=x/p,ey=y/p;
      float b=p/SQ((47.f/48.f)*(1+sq(p/R)));
      float t=coord(b);int i=(int)t;float f=t-i;
      Direction A=dirs[i],B1=dirs[i+1];
      float esc=mix(A.esc,B1.esc,f);
      float turn=mix(A.turn,B1.turn,f),closest=mix(A.star,B1.star,f);
      float tr=1;
      if(disk>.001f){
        float flip=si<0?-1:1;
        float phi=angle(MAX(FABS(si),.000001f),-co*ey*flip);
        float g2=si*si+co*co*ey*ey;
        float grazing=SQ(g2),j=-co*ex*b;
        float az=angle(ex*FABS(si),-ey*flip)+bearing;
        float da=FABS(si)*pixel/(p*g2+1.e-9f);
        float cop=1-smooth((FABS(si)-.004f)/.027f);
        if(cop>0 && FABS(y)<1.2f){
          float ph=.205f*MIN(1.f,b*.2f);
          for(int z=0;z<7 && tr>.025f;z++){
            float ang=(z+.5f)*ph;
            float height=(si*spin(ang+PI*.5f)+co*ey*spin(ang))/.013f;
            float cover=cop*exp2f_fast(-MIN(100.f,.72135f*height*height))*.54f;
            if(cover<.003f)continue;
            tr=add(ii,rayAt(i,f,ang),j,bearing+ang*ex,grazing,turn,closest,ang,tr,temp,disk,.018f,cover);
          }
        }
        for(int l=0;l<3 && tr>.014f;l++,phi+=PI,az+=PI){
          if(l==2 && p>2.67f)break;
          if(l==1 && p>6.08f)break;
          Limits band=interval(phi);
          float span=band.hi-band.lo;
          if(p<band.lo-2*scale||p>band.hi+2*scale)continue;
          if(l>0 && span<6*scale){
            float a=cdf((band.lo-p)/scale),b0=cdf((band.m1-p)/scale),c=cdf((band.m2-p)/scale),d=cdf((band.hi-p)/scale);
            // Integrate narrow annuli against a smooth detector response.
            // Trace a representative ray for its delay, even if the
            // pixel center itself misses the emitting interval.
            float fine=smooth((span/scale-3)/3);
            float weight=(.49f*(b0-a)+.87f*(c-b0)+.20f*(d-c))*(1-fine);
            if(weight>.001f){
              float P=(band.m1+band.m2)*.5f;
              float B=P/SQ((47.f/48.f)*(1+sq(P/R)));
              float T=coord(B);
              int I=(int)T;
              Ray mid=rayAt(I,T-I,phi);
              tr=add(ii,mid,-co*ex*B,az,grazing,dirs[I].turn,dirs[I].star,phi,tr,temp,disk,.18f,weight);
            }
            if(fine==0)continue;
          }
          Ray h=rayAt(i,f,phi);
          if(h.u<1/19.f||h.u>1/3.f)continue;
          float ds=cubeRoot(FABS(b-BC));
          float deriv=275.455f/MAX(1.e-7f,ds*ds)*(b<BC?1136.f/MAX(t,.0001f):1);
          float dr=pixel*(FABS(slopeAt(i,phi))*deriv*b/(p*h.u*(1+sq(p/R)))+FABS(co*ex*si)/(g2*p+.0001f)*
            SQ(MAX(0.f,1/(b*b)-h.u*h.u*(1-h.u)))/h.u);
          tr=add(ii,h,j,az,grazing,turn,closest,phi,tr,temp,disk,
                 MAX(MAX(dr*.95f,da),.003f),l>0?smooth((span/scale-3)/3):1);
        }
      }
      Pixel skyPx={0,0,0,255};
      if(b>BC && esc>0 && tr>.02f && starlight>0){
        float sa=spin(esc),ca=spin(esc+PI*.5f);
        float vx=ex*sa,vy=si*ca+co*ey*sa,vz=co*ca-si*ey*sa;
        float X=cb*vx+sb*vz,Z=cb*vz-sb*vx;
        float ux=angle(X,-Z)*(.5f/PI),uy=vy*.47f;
        float dust=1/(1+sq((vy+.57f*X-.13f)*9));
        float detail=bilinearSky(ux*3,uy*2)*smooth((p-2.61f)*.96f);
        float lum=(.1f+sat(FABS(sa)*9))*.31f*detail+3.8f+dust*(7.6f+.09f*detail);
        float v=tr*starlight*lum;
        skyPx=(Pixel){MIN(255,v),MIN(255,v*1.05f+.5f),MIN(255,v*1.13f+1),255};
      }
      back[ii]=skyPx;
    }
  }
  return count;
}

void expose(int size,float t,float exposure){
  for(int i=0;i<size;i++)buffer[i]=(Color){0,0,0};
  for(int k=0;k<count;k++){
    Hit h=hits[k];
    float time=t-h.delay;
    int i=(int)h.filter;
    float u=h.a,v=h.lr;
    float a=advect(i,u,v,time,h.omega,42);
    float b=advect(MIN(i+1,8),5*u+.13f,v*1.74f+.43f,time,5*h.omega,14);
    float c=advect(MIN(i+1,8),13*u+.52f,v*2.05f+.52f,time,13*h.omega,8);
    float q=(a+.70f*b+.61f*c)/128;
    float flux=h.power*exposure*exp2f_fast(MAX(-4.f,MIN(3.5f,2.3f*q-.68f)));
    int j=MIN(1023,MAX(0,(int)((h.temp*exp2f_fast(.166f*q)-800)*(1023/23200.f))));
    Color *p=buffer+h.index;
    p->r+=flux*response[j][0];
    p->g+=flux*response[j][1];
    p->b+=flux*response[j][2];
  }
}
// Linear-light diffusion pyramid. Decode the tiled HDR frames, collect
// energy at six angular scales, then tone map, dither and transfer once.
static float tone[32768];
static int initialized;
static inline float interpolate(float *src,int w,int h,float x,float y){
  x=MIN(w-1.001f,MAX(0.f,x));y=MIN(h-1.001f,MAX(0.f,y));
  int i=(int)x,j=(int)y;
  float* p=src+j*w+i;
  return mix(mix(p[0],p[1],x-i),mix(p[w],p[w+1],x-i),y-j);
}
static inline B channel(float x,float bg,float dither) {
  return (B)MIN(255.f,tone[(int)MIN(32767.f,x*8000.f)]+bg+dither);
}
void luminance(float* dst,int w,int rows){
  for(int row=0;row<rows;row++){
    Color *c=buffer+row*w;
    for(int i=0;i<w-3;i+=4){
      Pixel *p=back+row*w+i;
      int n=(p[0].a+p[1].a+p[2].a+p[3].a)/255;
      *dst++=(c[i].r+c[i+1].r+c[i+2].r+c[i+3].r)/n;
    }
  }
}
void diffuse(float* light,int w,int h,float* scratch,float bloom){
  // Input contains one value per four horizontal detector elements.
  int W[6],H[6],n=1;
  float *pyr[6];
  int ww=w/4,hh=h/4;
  if(ww<2||hh<2)return;
  W[0]=ww;H[0]=hh;pyr[0]=scratch;
  for(int j=0;j<hh;j++){
    float *a=light+4*j*ww;
    for(int i=0;i<ww;i++)scratch[j*ww+i]=.25f*(a[i]+a[i+ww]+a[i+2*ww]+a[i+3*ww]);
  }
  for(;n<6&&ww>=5&&hh>=5;n++){
    float *a=pyr[n-1],*b=pyr[n]=a+ww*hh;
    W[n]=ww>>1;H[n]=hh>>1;
    for(int j=0;j<hh-1;j+=2)for(int i=0;i<ww-1;i+=2){
      float *p=a+j*ww+i;
      *b++=.25f*(p[0]+p[1]+p[ww]+p[ww+1]);
    }
    ww>>=1;hh>>=1;
  }
  float gain[]={.127f,.083f,.072f,.052f,.026f,.010f};
  for(int l=n-1;l>=0;l--){
    ww=W[l];hh=H[l];
    float *a=pyr[l];
    for(int j=0;j<hh;j++)for(int i=0;i<ww;i++){
      float low=l+1==n?0:interpolate(pyr[l+1],W[l+1],H[l+1],.5f*i-.25f,.5f*j-.25f);
      *a=low+*a*gain[l]*bloom;
      a++;
    }
  }
}
void resolve(int w,int h,int first,int step,float* scratch) {
  if(!initialized){
    initialized=1;
    for(int i=0;i<32768;i++){
      float x=i/8000.f;
      float y=x*(2.32f*x+.023f)/(x*(2.29f*x+.67f)+.15f);
      tone[i]=255.f*exp2f_fast(.65577f*lg(MAX(y,1.e-9f)));
    }
  }
  int stride=w/4,hh=h/4;
  int id=0;
  for(int j=first;j<h;j+=step) {
    float y=MIN(hh-1.001f,MAX(0.f,.25f*j-.375f));
    int offset=(int)y;
    float* row=scratch+offset*stride;
    float line=1-.76f*sq(j/(float)h-.5f);
    for(int i=0;i<w;i++,id++){
      Pixel p=back[id];
      if(!p.a){out[id]=p;continue;}
      Color a=buffer[id];
      float x=MIN(stride-1.001f,MAX(0.f,.25f*i-.375f));
      int k=(int)x;
      float v=mix(mix(row[k],row[k+1],x-k),mix(row[k+stride],row[k+stride+1],x-k),y-offset);
      float l=v*(.028f+.97f*smooth((v-.009f)*8.f));
      if(a.r<.00008f && l<.00022f) {out[id]=p; continue;}
      float r=a.r+1.47f*l,g=a.g+.84f*l,b=a.b+.45f*l;
      float f=(.84f+1.64f/(1+6*(.2126f*r+.7152f*g+.0722f*b)))*(line-.76f*sq(i/(float)w-.5f));
      U seed=(U)(i+j*w)*0x4f1bbcdcu+(U)j*0x74685115u;
      float noise=(float)((seed^(seed>>11))&255)*(1.f/255);
      out[id]=(Pixel){channel(r*f*1.08f,p.r,noise),channel(g*f*.94f,p.g,noise),channel(b*f*.89f,p.b,noise),255};
    }
  }
}

// Apply a compact detector response after reuniting adjacent rows from
// different workers. A rolling line holds unfiltered samples from above.
// This packed average is lane-local in RGBA and preserves constant colors.
static inline U mean4(U a,U b){
  return (a&b)+(((a^b)>>1)&0x7f7f7f7fu);
}
void filterFrame(U *p,int w,int h,int adaptive){
  if(adaptive){
    // Half-density quincunx outside the critical annulus. Each missing
    // value has four complete immediate neighbors. Apply the same
    // detector response after filling the missing positions.
    for(int j=1;j<h-1;j++){
      U *row=p+j*w;
      for(int i=1;i<w-1;i++){
        if(row[i])continue;
        U horiz=mean4(row[i-1],row[i+1]);
        U vert=mean4(row[i-w],row[i+w]);
        row[i]=~mean4(~horiz,~vert);
      }
    }
  }
  U *above=p+w*h;
  for(int i=0;i<w;i++)above[i]=p[i];
  for(int j=0;j<h;j++,p+=w){
    U prev=p[0];
    U *next=j+1<h?p+w:p;
    for(int i=0;i<w;i++){
      U center=p[i];
      U cross=mean4(mean4(prev,p[i+1<w?i+1:i]),mean4(above[i],next[i]));
      p[i]=~mean4(~center,~cross);
      above[i]=center;
      prev=center;
    }
  }
}
