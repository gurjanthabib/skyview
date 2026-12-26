// All lengths are kilometres. y is up, x east, z south; the chosen place is the origin.
const COMMON = /* glsl */`
precision highp float; precision highp sampler3D;
#define PI 3.14159265
uniform vec3 uSun, uMoon, uSunCol, uMoonCol, uAmb, uFogCol; uniform float uFogB, uFogH, uGround, uTime, uNight, uShade;
uniform sampler2D uSky; uniform sampler3D uNoise;
uniform float uCover, uBase, uTop, uDens, uFlash; uniform vec3 uWind, uFlashPos;
vec3 skyLut(vec3 d){ float e=asin(clamp(d.y,-1.,1.)); return texture(uSky, vec2(atan(d.z,d.x)/(2.*PI)+.5, .5+.5*sign(e)*sqrt(abs(e)/(PI*.5)))).rgb; }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float remap(float v,float a,float b,float c,float d){ return c+(v-a)/(b-a)*(d-c); }
// Haze and fog: denser near the ground, thinning with height
float fogDepth(vec3 o, vec3 d, float t){
  float a=max(o.y-uGround,0.)/uFogH, k=d.y/uFogH*t; float f=abs(k)<1e-4?1.:(1.-exp(-k))/k; return uFogB*t*exp(-a)*f;
}
vec3 fogColor(vec3 d){
  vec3 h=skyLut(normalize(vec3(d.x,max(d.y,.03),d.z))); float m=max(dot(d,uSun),0.);
  vec3 lit=uFogCol+uSunCol*uShade*(.012+.02*pow(m,6.)+.05*pow(m,48.));
  return mix(h*mix(.35,1.,uShade),lit,smoothstep(.10,.5,uFogB)*.9+(1.-uShade)*.1);
}
vec3 applyFog(vec3 c, vec3 o, vec3 d, float t){ return mix(fogColor(d),c,exp(-fogDepth(o,d,t))); }
float shell(vec3 o, vec3 d, float h, bool far){ // stable distance to a spherical shell at altitude h
  const float R=6371.; float b=dot(o,d)+R*d.y, c=dot(o,o)+2.*R*o.y-(h*h+2.*R*h), q=b*b-c; if(q<0.) return -1.;
  q=sqrt(q); float a1=-b-q,a2=-b+q; if(b>0.) a2=-c/(b+q); else a1=c/(-b+q);
  return far?a2:(a1>0.?a1:a2);
}
float alt(vec3 p){ return p.y+dot(p.xz,p.xz)/12742.; }
float cloudMap(vec3 p){ float a=texture(uNoise,vec3((p.xz+uWind.xz)/27.,.13)).a, b=texture(uNoise,vec3((p.zx+uWind.zx)/8.3,.61)).a; return a*.62+b*.38; }
float cloudDensity(vec3 p, bool fine){
  float h=(alt(p)-uBase)/(uTop-uBase); if(h<0.||h>1.||uCover<.01) return 0.;
  float w=cloudMap(p), cov=smoothstep(1.-uCover-.06,1.-uCover+.30,w*.8+.1+(uCover>.9?(uCover-.9)*5.:0.)); if(cov<.02) return 0.;
  float prof=smoothstep(0.,.07,h)*smoothstep(1.,mix(.12,.75,cov),h);
  vec3 q=p+uWind*vec3(1.,.0,1.); q.x+=h*.35;
  float n=texture(uNoise,q/vec3(4.3,3.7,4.3)).r*.74+texture(uNoise,q/1.9+.37).r*.26;
  float d=clamp(remap(n*prof,1.-cov*.80,1.,0.,1.)*1.5,0.,1.);
  if(fine&&d>0.){ vec4 e=texture(uNoise,q/1.13); vec4 e2=texture(uNoise,q/.37); float er=mix(1.-e.g*.65-e2.b*.35,e.g*.65+e2.b*.35,clamp(h*4.,0.,1.)*.0); d=clamp(remap(d,er*mix(.95,.45,h)*(1.-d*.55),1.,0.,1.)*1.25,0.,1.); }
  return d*uDens;
}
`;
export const QUAD = /* glsl */`out vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,1.,1.); }`;

// Physically based sky: sunlight scattered by air (blue), haze (white) and reduced by ozone
export const SKY_LUT = /* glsl */`
precision highp float; in vec2 vUv; out vec4 o; uniform vec3 uSun,uMoon; uniform float uMie,uMoonI;
#define PI 3.14159265
const vec3 BR=vec3(5.8,13.5,33.1)*1e-3, BO=vec3(.65,1.88,.085)*1e-3; const float R=6371.,A=6451.;
float hit(vec3 p,vec3 d,float r){ float b=dot(p,d),c=dot(p,p)-r*r,q=b*b-c; return q<0.?-1.:-b+sqrt(q); }
vec3 dens(float h){ return vec3(exp(-h/8.),exp(-h/1.2),max(0.,1.-abs(h-25.)/15.)); }
vec3 ext(vec3 s){ return exp(-(BR*s.x+uMie*1.1*s.y+BO*s.z)); }
vec3 scat(vec3 v,vec3 l){
  vec3 p=vec3(0.,R+.3,0.); float T=hit(p,v,A),m=dot(v,l),g=.78; vec3 s=vec3(0.),r=vec3(0.),mi=vec3(0.),ms=vec3(0.); float last=0.;
  for(int i=0;i<28;i++){ float x=(float(i)+1.)/28.,t=T*x*x,dt=t-last,tm=(t+last)*.5; last=t; vec3 q=p+v*tm; float h=length(q)-R; vec3 d=dens(h); s+=d*dt;
    float b=dot(q,l),c=dot(q,q)-R*R,sh=b<0.?smoothstep(-40.,40.,sqrt(max(dot(q,q)-b*b,0.))-R):1.; vec3 ls=vec3(0.); float L=hit(q,l,A)/8.;
    for(int j=0;j<8;j++){ ls+=dens(max(0.,length(q+l*L*(float(j)+.5))-R))*L; }
    vec3 a=ext(s+ls)*sh; r+=a*d.x*dt; mi+=a*d.y*dt; ms+=ext(s)*(d.x*BR+d.y*uMie)*dt*smoothstep(-.22,.25,l.y); }
  float pr=.0597*(1.+m*m), pm=.1194*(1.-g*g)*(1.+m*m)/((2.+g*g)*pow(1.+g*g-2.*g*m,1.5));
  return r*BR*pr+mi*uMie*pm+ms*vec3(.040,.050,.068);
}
void main(){ float e=(vUv.y-.5)*2.; e=sign(e)*e*e*PI*.5; e=max(e,.002); float a=(vUv.x-.5)*2.*PI; vec3 v=vec3(cos(a)*cos(e),sin(e),sin(a)*cos(e));
  vec3 day=scat(v,uSun)*20.; float dl=dot(day,vec3(.25,.6,.15)); day=mix(day,dl*vec3(.93,1.,1.12),.7*exp(-e*5.)*smoothstep(.05,.4,uSun.y)); o=vec4(day+scat(v,uMoon)*uMoonI+vec3(.00022,.00034,.0006)*(1.+.8*(1.-v.y)),1.); }`;

export const SKY = COMMON + /* glsl */`
in vec2 vUv; out vec4 o; uniform mat4 uInv; uniform vec3 uCam; uniform float uHigh,uMid,uPhase,uStar;
float hash(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
vec3 sheet(vec3 c, vec3 d, float h, float cov, vec2 st, float dens){ // thin high cloud
  float t=shell(uCam,d,h,true); if(t<0.||cov<.02) return c; vec3 p=uCam+d*t; vec2 q=(p.xz+uWind.xz*1.6);
  vec2 warp=texture(uNoise,vec3(q/60.,.3)).ra*5.; float n=texture(uNoise,vec3((q+warp)*st/26.,.42)).a*.55+texture(uNoise,vec3((q+warp)*st/8.,.77)).r*.3+texture(uNoise,vec3(q*st/2.6,.2)).g*.15;
  float a=smoothstep(1.-cov*.95,1.32-cov*.6,n)*dens*exp(-t/160.); float m=max(dot(d,uSun),0.);
  vec3 lit=uAmb*1.05+uSunCol*(.075+.10*pow(m,8.)+.35*pow(m,90.))+uMoonCol*.09; return mix(c,lit,a);
}
void main(){
  vec4 w=uInv*vec4(vUv*2.-1.,1.,1.); vec3 d=normalize(w.xyz/w.w-uCam), c=skyLut(d); float up=smoothstep(-.02,.03,d.y);
  if(uStar>.001&&d.y>-.02){ vec3 g=d*210.,i=floor(g); float h=hash(i); if(h>.9965){ float r=length(fract(g)-.5); c+=vec3(.8,.9,1.)*smoothstep(.32,.0,r)*pow(hash(i+7.),3.)*uStar*up*.02; } }
  float s=dot(d,uSun); c+=uSunCol*smoothstep(.999955,.99998,s)*40.*up;
  float md=dot(d,uMoon); if(md>.99985){ vec3 x=normalize(cross(uMoon,vec3(0,1,0))),y=cross(x,uMoon); vec2 q=vec2(dot(d,x),dot(d,y))/.0165; float r2=dot(q,q);
    if(r2<1.){ vec3 n=x*q.x+y*q.y-uMoon*sqrt(1.-r2); float lit=smoothstep(-.05,.25,dot(n,uSun)); c+=vec3(1.,.96,.88)*(.03+lit)*mix(.05,.35,1.-uNight)*smoothstep(1.,.92,r2)*(.8+.35*texture(uNoise,vec3(q*.35,.2)).r); } }
  c=sheet(c,d,9.,uHigh,vec2(.45,1.4),.55); c=sheet(c,d,5.,uMid,vec2(1.2,1.2),.85);
  o=vec4(applyFog(c,uCam,d,900.),1.);
}`;

export const GROUND_V = /* glsl */`out vec3 vP; out vec3 vL; void main(){ vL=position; vec3 p=position; p.y-=dot(p.xz,p.xz)/12742.; vP=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
export const GROUND_F = COMMON + /* glsl */`
in vec3 vP; in vec3 vL; out vec4 o; uniform vec3 uCam; uniform sampler2D uS0,uS1,uS2,uN0,uN1,uL; uniform vec3 uS0m,uS1m,uS2m,uN0m,uN1m,uLm; uniform float uWet,uSnow,uCity;
vec2 at(vec3 m){ return m.xy+vL.xz*m.z; }
float inside(vec2 u){ vec2 a=min(u,1.-u); return smoothstep(0.,.08,min(a.x,a.y)); }
float h2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
void main(){
  vec3 toC=uCam-vP; float dist=length(toC); vec3 v=toC/dist;
  vec3 alb=mix(vec3(.05,.06,.045),texture(uS2,at(uS2m)).rgb,inside(at(uS2m))); alb=mix(alb,texture(uS1,at(uS1m)).rgb,inside(at(uS1m)));
  vec2 u0=at(uS0m); alb=mix(alb,texture(uS0,u0).rgb,inside(u0));
  vec4 n4=mix(vec4(.5,1.,.5,0.),texture(uN1,at(uN1m)),inside(at(uN1m))); n4=mix(n4,texture(uN0,at(uN0m)),inside(at(uN0m)));
  vec3 n=normalize(n4.xyz*2.-1.); float lum=dot(alb,vec3(.3,.6,.1));
  // Water: sea level in the height data, or dark blue flat ground in the satellite picture
  float water=max(smoothstep(.35,.75,n4.a)*smoothstep(.16,.09,lum)*smoothstep(-.012,.004,alb.b-alb.r),smoothstep(.0,.012,alb.b-alb.r*1.05)*smoothstep(.09,.04,lum)*smoothstep(.98,.997,n.y));
  alb=pow(alb*1.75,vec3(.94)); // the mosaic is dark; bring it to natural reflectance
  float grain=texture(uNoise,vec3(vL.xz/.9,.5)).r*.6+texture(uNoise,vec3(vL.xz/.17,.2)).g*.4; grain=mix(grain,texture(uNoise,vec3(vL.xz/.05,.8)).g,smoothstep(5.,1.,dist)*.35); alb*=mix(1.,.66+grain*.68,smoothstep(16.,2.,dist)*(1.-water));
  float fine=texture(uNoise,vec3(vL.xz/.31,.7)).g*.5+texture(uNoise,vec3(vL.xz/.075,.3)).g*.3+lum*2.2; float snow=uSnow*smoothstep(.5,.86,n.y+(fine-.6)*.12)*(1.-water)*smoothstep(-.15,.55,uSnow*1.1+fine-.75); alb=mix(alb,vec3(.78,.82,.88),clamp(snow,0.,.95));
  alb*=1.-uWet*.38*(1.-snow);
  float sh=1.; { vec3 L=uNight>.5?uMoon:uSun; if(L.y>.02){ vec3 p=vP+L*((uBase+(uTop-uBase)*.3-alt(vP))/max(L.y,.12)); sh=exp(-cloudDensity(p,false)*(uTop-uBase)*7.); } sh=mix(sh,1.,.06); }
  vec3 amb=uAmb*(.55+.45*n.y);
  vec3 c=alb/PI*((uSunCol*max(dot(n,uSun),0.)+uMoonCol*max(dot(n,uMoon),0.))*sh)+alb*amb*.9;
  float wl=max(water,uWet*.45*(1.-snow)*smoothstep(.9,1.,n.y));
  if(wl>.01){ vec2 r=(texture(uNoise,vec3(vL.xz/.6+uTime*.004,uTime*.01)).rg-.5)*.10+(texture(uNoise,vec3(vL.xz/2.7-uTime*.003,.4)).rg-.5)*.06; vec3 wn=normalize(vec3(r.x,1.,r.y)*mix(vec3(1.),vec3(2.,1.,2.),1.-water)); vec3 rd=reflect(-v,wn); rd.y=abs(rd.y)+.01; rd=normalize(rd);
    float f=.02+.98*pow(1.-max(dot(wn,v),0.),5.); f=min(f,.75); vec3 rf=mix(skyLut(rd),uFogCol*1.1,clamp(uCover*1.1-.1,0.,.9)); float g=pow(max(dot(rd,uSun),0.),260.)*sh;
    c=mix(c,mix(c*mix(1.,.25,water)+vec3(.002,.006,.009)*uAmb*water*4.,rf,f)+uSunCol*g*1.6*f,wl); }
  if(uCity>.001){ vec3 li=texture(uL,at(uLm)).rgb; float k=smoothstep(.12,.8,max(li.r,li.g))*(1.-water); if(k>.004){ float cell=mix(.055,.22,smoothstep(8.,40.,dist)); vec2 q=vL.xz/cell,i=floor(q); float s=0.;
      vec2 of=vec2(h2(i+3.),h2(i+9.))*.78+.11; float px=fwidth(q.x)+fwidth(q.y); float rr=max(.10,px*.6); s=step(h2(i),.18+.72*k)*smoothstep(rr,0.,length(fract(q)-of))*(.012/(rr*rr)); s=mix(s,.10,smoothstep(.5,1.4,px));
      vec3 lc=mix(vec3(1.,.52,.2),vec3(.95,.9,.8),step(.72,h2(i+21.))); c+=lc*(s*3.+.05)*k*uCity*(.5+lum*5.); } }
  c+=vec3(.6,.7,1.)*uFlash*.25*exp(-length(vP.xz-uFlashPos.xz)/9.)*alb;
  o=vec4(applyFog(c,uCam,-v,dist),1.);
}`;

export const CLOUDS = COMMON + /* glsl */`
in vec2 vUv; layout(location=0) out vec4 o; uniform mat4 uInv,uPrev; uniform vec3 uCam; uniform sampler2D uDepth,uHist; uniform float uFrame,uBlend; uniform vec2 uRes; uniform int uSteps;
float hg(float m,float g){ return (1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*m,1.5)); }
void main(){
  vec4 w=uInv*vec4(vUv*2.-1.,1.,1.); vec3 d=normalize(w.xyz/w.w-uCam); float z=texture(uDepth,vUv).r, lim=1e5; if(z<1.){ vec4 g=uInv*vec4(vec3(vUv,z)*2.-1.,1.); lim=length(g.xyz/g.w-uCam); }
  float a=alt(uCam),t0,t1; 
  if(a<uBase){ t0=shell(uCam,d,uBase,true); t1=shell(uCam,d,uTop,true); if(z<1.&&t0>lim) t0=-1.; }
  else if(a>uTop){ t0=shell(uCam,d,uTop,false); t1=shell(uCam,d,uBase,false); if(t1<0.) t1=t0+30.; }
  else { t0=0.; float b=shell(uCam,d,uBase,false); t1=d.y<0.&&b>0.?b:shell(uCam,d,uTop,true); }
  vec3 L=uNight>.5?uMoon:uSun, LC=uNight>.5?uMoonCol:uSunCol; float m=dot(d,L), ph=mix(hg(m,.62),hg(m,-.15),.38)+.05*hg(m,.92);
  vec3 col=vec3(0.); float T=1.,dm=0.,dw=0.;
  if(t0>=0.&&t0<110.&&uCover>.01){
    t1=min(min(t1,t0+75.),lim); float j=fract(ign(gl_FragCoord.xy)+uFrame*.61803399), t=t0+(.05+t0*.018)*j, dt; bool inC=false; int miss=0;
    for(int i=0;i<uSteps;i++){ if(T<.015||t>t1) break; dt=.045+t*.0125; vec3 p=uCam+d*t; float de=cloudDensity(p,inC);
      if(!inC){ if(de>.002){ inC=true; miss=0; t-=dt*2.; continue; } t+=dt*2.6; continue; }
      if(de<=.002){ if(++miss>4) inC=false; }
      if(de>.002){ float h=clamp((alt(p)-uBase)/(uTop-uBase),0.,1.), od=0., s=.05; vec3 q=p; for(int k=0;k<5;k++){ q+=L*s; od+=cloudDensity(q,k<2)*s; s*=1.75; }
        float ex=de*26.; float be=exp(-od*17.)+.36*exp(-od*4.2)+.12*exp(-od*.9), pw=1.-.45*exp(-de*7.);
        vec3 amb=uAmb*mix(.34,.95,pow(h,.8))*mix(1.,.62,clamp(uDens-.9,0.,1.)); vec3 s1=LC*be*(ph*2.4+.055)*pw+amb;
        s1+=vec3(.65,.72,1.)*uFlash*6.*exp(-length(p-uFlashPos)*.75);
        float st=exp(-ex*dt); col+=T*(1.-st)*s1; dm+=t*T*(1.-st); dw+=T*(1.-st); T*=st; } t+=dt; }
  }
  float A=1.-T; if(A>.001){ dm/=max(dw,1e-4); float f=exp(-fogDepth(uCam,d,dm))*exp(-max(0.,dm-12.)/62.)*exp(-dm*max(0.,uFogB-.12)*.3); col=mix(fogColor(d)*A,col,f); }
  vec4 now=vec4(col,A); vec3 wp=uCam+d*(A>.02?dm:60.); vec4 pc=uPrev*vec4(wp,1.); vec2 pu=pc.xy/pc.w*.5+.5;
  float k=uBlend; if(any(lessThan(pu,vec2(0.)))||any(greaterThan(pu,vec2(1.)))||pc.w<=0.) k=1.; vec4 hi=texture(uHist,pu); o=mix(hi,now,k); if(any(isnan(o))||any(isinf(o))) o=vec4(0.);
}`;

export const FINAL = /* glsl */`
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uScene,uCloud; uniform float uExp,uGrey; uniform vec2 uRes;
vec3 aces(vec3 x){ mat3 a=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777),b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=a*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.432951)+.238081); return clamp(b*x,0.,1.); }
void main(){ vec3 c=texture(uScene,vUv).rgb; vec4 k=vec4(0.); vec2 e=.75/uRes; for(int i=0;i<4;i++) k+=texture(uCloud,vUv+vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)*e)*.25;
  c=c*(1.-k.a)+k.rgb; c*=uExp; float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(c,vec3(l),uGrey); c=aces(c); c=mix(12.92*c,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c));
  c+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/255.; o=vec4(c,1.); }`;

// Rain streaks and snowflakes: metres, wrapped in a box around the viewer
export const PRECIP_V = /* glsl */`
precision highp float; in vec3 aSeed; in float aR; uniform float uTime,uKind,uAmount; uniform vec3 uVel,uBox,uOff; uniform vec2 uView; out float vA; out vec2 vQ;
void main(){ vec3 v=uVel; vec3 p=aSeed*uBox+v*(.85+.3*aR)*uTime; if(uKind>.5) p.xz+=vec2(sin(uTime*1.3+aR*40.),cos(uTime*1.1+aR*63.))*.35;
  p=mod(p-uOff,uBox)-.5*uBox; vec4 c=viewMatrix*vec4(p,0.); c.w=1.; float z=-c.z; vQ=position.xy; vA=step(aR,uAmount)*smoothstep(.6,3.,z)*smoothstep(uBox.x*.5,uBox.x*.28,z);
  if(uKind<.5){ vec3 l=(viewMatrix*vec4(v,0.)).xyz*.028; vec3 s=normalize(cross(l,c.xyz+1e-4))*max(.0045,z*.0008); c.xyz+=l*(position.y)+s*position.x; }
  else c.xy+=position.xy*max(.016+.02*fract(aR*17.),z*.0013);
  gl_Position=projectionMatrix*c; if(vA<=0.) gl_Position=vec4(2.); }`;
export const PRECIP_F = /* glsl */`precision highp float; in float vA; in vec2 vQ; out vec4 o; uniform vec3 uCol; uniform float uKind,uAlpha; void main(){ float a=uKind<.5?(1.-abs(vQ.x))*(1.-vQ.y*vQ.y):smoothstep(1.,.25,length(vQ)); o=vec4(uCol,a*vA*uAlpha); }`;
export const BOLT_V = /* glsl */`in float aS; out float vS; void main(){ vS=aS; vec4 p=viewMatrix*vec4(position,1.); p.x+=aS*max(.012,-p.z*.0011); gl_Position=projectionMatrix*p; }`;
export const BOLT_F = /* glsl */`precision highp float; in float vS; out vec4 o; uniform float uFlash; void main(){ float a=1.-abs(vS); o=vec4(vec3(.8,.85,1.)*uFlash*14.*a*a,1.); }`;
