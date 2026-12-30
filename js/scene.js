// One continuous flight behind the page. Raw WebGL2, no libraries.
// The aircraft is a stylised shape made in this file, not product geometry.
(() => {
  const root = document.documentElement, canvas = document.getElementById('sky'), veil = document.getElementById('veil');
  const flight = document.getElementById('flight'), contact = document.getElementById('contact'), title = document.querySelector('h1');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) { root.classList.add('no-gl'); return; }

  // light is kept in high dynamic range until the last pass
  const hdr = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'), FMT = hdr ? gl.RGBA16F : gl.RGBA8, KIND = hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const small = Math.min(innerWidth, innerHeight) < 600;

  // ---------- small maths ----------
  const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b), mix = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

  // ---------- shared shader code ----------
  const HEAD = '#version 300 es\nprecision highp float;precision highp sampler3D;precision highp sampler2DShadow;\n';
  const QUAD = HEAD + 'out vec2 v;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);v=p;gl_Position=vec4(p,0.,1.);}';
  const SKY = `
  uniform vec3 zen,mid,hor,sunC,shade,sunD;uniform float lab,night,time;
  float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
  vec3 air(vec3 d){
    float h=max(d.y,0.);
    vec3 c=zen+(mid-zen)*exp(-h*4.2)+(hor-mid)*exp(-h*12.);
    c=mix(c,shade*1.5+hor*.10,smoothstep(-.015,-.30,d.y));   // dark ground far below
    float s=max(dot(d,sunD),0.);
    return c+sunC*(pow(s,8.)*.06+pow(s,64.)*.32+pow(s,700.)*.9)*(1.-night*.75);
  }
  // display values of the drawn lines, turned into light
  vec3 lin(vec3 c){return pow(max(c,0.),vec3(2.2))*1.35;}
  `;
  const LIN = 'vec3 lin(vec3 c){return pow(max(c,0.),vec3(2.2))*1.35;}\n';

  // cloud density and the way light travels through it
  const VAPOUR = `
  uniform sampler3D vol;uniform float run,alt;
  const float LO=-7.2,HI=-3.1;
  float dens(vec3 p,float fine){
    float h=(p.y-LO)/(HI-LO);if(h<0.||h>1.)return 0.;
    vec3 q=vec3(p.x+run,p.y*1.25,p.z);
    vec4 a=texture(vol,q*.034);float shape=a.g*.62+a.r*.38;if(shape<.25)return 0.;
    float top=mix(.22,1.05,smoothstep(.28,.72,texture(vol,vec3(q.x*.016,.5,q.z*.016)).r));
    float cover=smoothstep(0.,.16,h)*smoothstep(top,top-.42,h);
    float d=shape*cover-.24;if(d<.0)return 0.;
    d-=(1.-texture(vol,q*.125+.3).g)*.26*(.35+h);
    if(fine>.5&&d>0.){vec4 k=texture(vol,q*.40);d-=(1.-mix(k.b,k.g,.35))*mix(.17,.12,h)+(1.-texture(vol,q*1.05+.6).b)*.055;}
    return clamp(d*4.6,0.,1.);
  }
  float hg(float c,float g){float k=1.+g*g-2.*g*c;return (1.-g*g)/(k*sqrt(k));}
  // several bounces: each one is dimmer, reaches deeper and loses its direction
  float scatter(float od,float c){
    float L=0.,a=1.,b=1.,g=1.;
    for(int i=0;i<4;i++){L+=a*exp(-od*b)*mix(hg(c,-.18*g),hg(c,.62*g),.62);a*=.52;b*=.36;g*=.55;}
    return L*.60;
  }`;

  const CLOUD = HEAD + `in vec2 v;out vec4 o;uniform sampler2D hist;
  uniform vec3 cR,cU,cF,eye;uniform vec2 lens,shift;uniform float frame,keep,slid,altWas;uniform mat4 vpWas;` + SKY + VAPOUR + `
  void main(){
    vec3 d=normalize(cF+cR*(v.x-shift.x)*lens.x+cU*(v.y-shift.y)*lens.y);
    vec3 c=air(d);float T=1.,far=90.;
    if(lab<.985){
      float e=eye.y+alt,t0,t1;
      if(abs(d.y)<1e-4)d.y=1e-4;
      float a=(LO-e)/d.y,b=(HI-e)/d.y;t0=max(min(a,b),0.);t1=max(a,b);
      if(t1>0.&&t0<150.){
        t1=min(t1,t0+70.);
        const int N=${small ? 18 : 26};
        float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+frame*.61803399),len=t1-t0,t,sun=dot(d,sunD),sumT=0.,sumA=0.;vec3 L=vec3(0.);
        vec3 haze=air(normalize(vec3(d.x,.015,d.z)));
        for(int i=0;i<N;i++){
          float k0=(float(i)+jit)/float(N);t=t0+len*k0*mix(k0,1.,.35);float dt=len/float(N)*mix(2.*k0,1.,.35);
          vec3 p=vec3(eye.x,e,eye.z)+d*t;float k=dens(p,1.);
          if(k>.008){
            float od=k*.18+dens(p+sunD*.45,0.)*.75+dens(p+sunD*1.5,0.)*1.7${small ? '' : '+dens(p+sunD*3.8,0.)*2.4'};
            float h=clamp((p.y-LO)/(HI-LO),0.,1.),deep=smoothstep(0.,.5,k)*(1.-h);
            vec3 q=sunC*scatter(od*1.25,sun)*mix(1.,1.-exp(-k*3.-.35),.55)*(.45+.55*h)*.80;
            q+=mix(shade,mid,.22)*(.35+1.05*h)*mix(1.,.45,deep);          // light from the sky above
            q+=hor*.07*(1.-h);                                            // and a little from the haze below
            q=mix(haze,q,exp(-t*.014));
            float A=1.-exp(-k*dt*2.5);L+=T*A*q;sumT+=T*A*t;sumA+=T*A;T*=1.-A;if(T<.015)break;
          }
        }
        c=c*T+L;if(sumA>.02)far=sumT/sumA;
      }
      if(d.y<0.){float k=smoothstep(-.055,.0,d.y)*.9;c=mix(c,air(vec3(d.x,.012,d.z)),k);}
    }
    // the lab: a dark studio with a pool of light on the backdrop
    float pool=dot(v-shift,v-shift);
    c=mix(c,vec3(.0045,.0055,.0075)+vec3(.030,.035,.046)*exp(-pool*1.5),lab);
    vec4 now=vec4(min(c,vec3(40.)),T);
    // blend with the same bit of cloud from earlier frames, which removes the grain
    vec4 w=vpWas*vec4(eye+d*far+vec3(slid,alt-altWas,0.),1.);vec2 u=w.xy/w.w*.5+.5;
    float ok=keep*step(0.,w.w)*step(0.,min(u.x,u.y))*step(max(u.x,u.y),1.);
    o=mix(now,texture(hist,u),ok);
  }`;

  // everything around the aircraft in one small picture; its blurred copies are the reflections
  const ENV = HEAD + `in vec2 v;out vec4 o;` + SKY + VAPOUR + `
  float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b;return 1.-smoothstep(-r,r,max(q.x,q.y));}
  void main(){
    float a=v.x*3.14159265,b=v.y*1.57079633;vec3 d=vec3(cos(b)*cos(a),sin(b),cos(b)*sin(a)),c=air(vec3(d.x,max(d.y,-.02),d.z));
    if(d.y<-.02&&lab<.985){
      float t0=max((HI-max(alt,HI))/d.y,0.),t1=(LO-alt)/d.y,T=1.;t1=min(t1,t0+46.);vec3 L=vec3(0.);
      for(int i=0;i<9;i++){float t=mix(t0,t1,(float(i)+.5)/9.);vec3 p=vec3(0.,alt,0.)+d*t;float k=dens(p,0.);
        if(k>.01){float h=(p.y-LO)/(HI-LO);vec3 q=sunC*scatter(dens(p+sunD*.9,0.)*2.2,dot(d,sunD))*(.45+.55*h)*.8+mix(shade,mid,.22)*(.35+h);
          q=mix(c,q,exp(-t*.014));float A=1.-exp(-k*(t1-t0)/9.*2.);L+=T*A*q;T*=1.-A;}}
      c=mix(shade*1.2+hor*.05,c,smoothstep(-.35,-.02,d.y))*T+L;
    }
    // studio softboxes for the lab
    vec3 s=vec3(.010,.012,.016)*(1.+d.y*.6);
    s+=vec3(1.,1.02,1.07)*6.5*box(vec2(d.x*.8+.1,d.z),vec2(.62,.17),.05)*smoothstep(.35,.6,d.y);
    s+=vec3(.62,.80,1.)*4.2*box(vec2(d.x-.25,d.y-.20),vec2(.36,.13),.04)*smoothstep(.2,.4,d.z);
    s+=vec3(1.,.86,.70)*3.*box(vec2(d.x+.35,d.y-.32),vec2(.26,.05),.03)*smoothstep(.2,.4,-d.z);
    o=vec4(min(mix(c,s,lab),vec3(30.)),1.);
  }`;

  // full-size background: soft clouds, with a sharp sun and stars behind them
  const COPY = HEAD + `in vec2 v;out vec4 o;uniform sampler2D img;uniform vec3 cR,cU,cF;uniform vec2 lens,shift;` + SKY + `
  void main(){vec2 p=v*.5+.5,h=.55/vec2(textureSize(img,0));
    vec4 c=texture(img,p)*.32+(texture(img,p+h*vec2(1.,.4))+texture(img,p+h*vec2(-1.,-.4))+texture(img,p+h*vec2(-.4,1.))+texture(img,p+h*vec2(.4,-1.)))*.17;
    vec3 d=normalize(cF+cR*(v.x-shift.x)*lens.x+cU*(v.y-shift.y)*lens.y),k=c.rgb;float T=c.a*(1.-lab);
    float disc=mix(.99955,.99985,night);k+=sunC*smoothstep(disc,mix(disc,1.,.35),dot(d,sunD))*mix(14.,9.,night)*smoothstep(-.012,.010,d.y)*T;
    if(night>.01){
      vec2 g=vec2(atan(d.z,d.x)*95.,asin(d.y)*110.);vec2 id=floor(g);float r=hash(id);
      vec2 f=fract(g)-.5-(vec2(hash(id+3.),hash(id+7.))-.5)*.7;
      k+=vec3(.80,.90,1.)*step(.93,r)*smoothstep(.075,.0,length(f))*(.25+2.6*fract(r*91.))*smoothstep(.0,.25,d.y)*night*(.75+.25*sin(time*2.+r*400.))*T;
    }
    o=vec4(k,1.);}`;

  // god rays: light spreads from the sun and is blocked by cloud and aircraft
  const MASK = HEAD + `in vec2 v;out vec4 o;uniform sampler2D img;uniform vec3 sunP;uniform float asp;
  void main(){vec2 k=(v-sunP.xy)*vec2(asp,1.);float r=length(k);o=vec4(vec3(texture(img,v*.5+.5).a*(exp(-r*r*26.)+.16*exp(-r*2.6))),1.);}`;
  const DARK_F = HEAD + 'centroid in vec3 q;uniform float sweep;out vec4 o;void main(){if(q.x>sweep)discard;o=vec4(0.,0.,0.,1.);}';
  const RAYS = HEAD + `in vec2 v;out vec4 o;uniform sampler2D img;uniform vec3 sunP;uniform float asp,time;
  void main(){vec2 p=v*.5+.5,s=(sunP.xy*.5+.5-p)*.94/${small ? 28 : 44}.;float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),w=1.,a=0.;p+=s*j;
    for(int i=0;i<${small ? 28 : 44};i++){vec2 e=step(vec2(0.),p)*step(p,vec2(1.));a+=texture(img,p).r*w*e.x*e.y;w*=${small ? '.955' : '.971'};p+=s;}
    // unseen cloud near the sun breaks the light into shafts
    vec2 k=(v-sunP.xy)*vec2(asp,1.);float an=atan(k.y,k.x),m=0.;for(int i=1;i<5;i++){float q=float(i);m+=sin(an*(3.+q*q*3.7)+time*(.05+.03*q)*(i%2==0?1.:-1.)+q*2.1+2.*sin(an*2.+q))/q;}
    float r=length(k);o=vec4(vec3(a/${small ? 28 : 44}.)*mix(1.,smoothstep(-1.6,1.9,m)*1.7,smoothstep(.05,.6,r)),1.);}`;

  // bloom: a stack of smaller and smaller copies, added back together
  const DOWN = HEAD + `in vec2 v;out vec4 o;uniform sampler2D img;void main(){vec2 p=v*.5+.5,h=.5/vec2(textureSize(img,0))*2.;
    o=vec4(min((texture(img,p+h*vec2(1.,1.)).rgb+texture(img,p+h*vec2(-1.,1.)).rgb+texture(img,p+h*vec2(1.,-1.)).rgb+texture(img,p+h*vec2(-1.,-1.)).rgb)*.125+texture(img,p).rgb*.5,vec3(24.)),1.);}`;
  const UP = HEAD + `in vec2 v;out vec4 o;uniform sampler2D img;void main(){vec2 p=v*.5+.5,h=1./vec2(textureSize(img,0));vec3 c=texture(img,p).rgb*4.;
    for(int i=0;i<4;i++){float a=float(i&1)*2.-1.,b=float(i>>1)*2.-1.;c+=texture(img,p+h*vec2(a,b)).rgb;}
    c+=2.*(texture(img,p+vec2(h.x,0.)).rgb+texture(img,p-vec2(h.x,0.)).rgb+texture(img,p+vec2(0.,h.y)).rgb+texture(img,p-vec2(0.,h.y)).rgb);o=vec4(c/16.,1.);}`;
  // the "film": exposure, tone curve, the headline and a little grain
  const FILM = HEAD + `in vec2 v;out vec4 o;uniform sampler2D img,bloom,rays;uniform float shine,glare,time;uniform vec3 sunC;
  vec3 tone(vec3 c){c=max(c,0.)*.72;c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(1./2.2));}
  void main(){vec2 p=v*.5+.5,h=1./vec2(textureSize(rays,0));vec4 s=texture(img,p);vec3 c=mix(s.rgb,texture(bloom,p).rgb,glare);
    float r=(texture(rays,p+h*vec2(.5,1.)).r+texture(rays,p+h*vec2(-1.,.5)).r+texture(rays,p+h*vec2(-.5,-1.)).r+texture(rays,p+h*vec2(1.,-.5)).r)*.25;
    c+=sunC*r*shine;c*=1.-.16*dot(v,v)*.5;
    c=mix(vec3(1.),tone(c),s.a);
    float g=fract(sin(dot(gl_FragCoord.xy+fract(time)*91.,vec2(12.9898,78.233)))*43758.5453);
    o=vec4(c+(g-.5)*.020,1.);}`;
  const TITLE_V = HEAD + 'uniform vec4 box;out vec2 v;void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1);v=vec2(q.x,1.-q.y);gl_Position=vec4(box.xy+q*box.zw,0.,1.);}';
  const TITLE_F = HEAD + 'in vec2 v;out vec4 o;uniform sampler2D img;uniform float a;void main(){float k=texture(img,v).a;o=vec4(vec3(1.),k*a);}';

  const POSE = `uniform mat4 vp;uniform vec3 at;uniform vec3 turn;uniform float explode;
  mat3 body(){float a=turn.x,b=turn.y,c=turn.z;
    mat3 r=mat3(1,0,0,0,cos(a),sin(a),0,-sin(a),cos(a)),p=mat3(cos(b),sin(b),0,-sin(b),cos(b),0,0,0,1),y=mat3(cos(c),0,-sin(c),0,1,0,sin(c),0,cos(c));return y*p*r;}`;
  const JET_V = HEAD + `layout(location=0)in vec3 p;layout(location=1)in vec3 n;layout(location=2)in vec3 off;centroid out vec3 q,w,N,B;` + POSE + `
  void main(){q=p;B=n;mat3 m=body();w=m*(p+off*explode)+at;N=m*n;gl_Position=vp*vec4(w,1.);}`;
  const PBR = `
  vec3 around(vec3 d,float r){return textureLod(envT,vec2(atan(d.z,d.x)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5),r).rgb;}
  vec3 heat(float x){x=clamp(x,0.,1.);return clamp(vec3(1.5)-abs(4.*x-vec3(3.,2.,1.)),0.,1.);}
  // GGX highlight
  float ggx(float nh,float nv,float nl,float r){float a=r*r,a2=a*a,k=nh*nh*(a2-1.)+1.;
    float g=nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2);return a2/(3.14159*k*k)*.5/max(g,1e-4);}
  vec2 split(float nv,float r){vec4 k=r*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);float a=min(k.x*k.x,exp2(-9.28*nv))*k.x+k.y;return vec2(-1.04,1.04)*a+k.zw;}
  vec3 light(vec3 n,vec3 V,vec3 L,vec3 F0,vec3 alb,float r){float nl=max(dot(n,L),0.),nv=max(dot(n,V),1e-3);vec3 H=normalize(V+L);float vh=max(dot(V,H),0.);
    return (alb*.31831+(F0+(1.-F0)*pow(1.-vh,5.))*min(ggx(max(dot(n,H),0.),nv,nl,r),9.)*min(1.,nl*4.))*nl;}
`;
  const JET_F = HEAD + `centroid in vec3 q,w,N,B;out vec4 o;uniform vec3 eye,keyD,keyC,tail;uniform sampler3D vol;uniform sampler2D logo,envT;uniform sampler2DShadow shad;uniform mat4 lvp;uniform float sweep,cfd,burn;` + SKY + `
`+PBR+`  void main(){
    float cut=q.x-sweep+(texture(vol,q*1.7).r-.5)*.10;
    if(cut>0.)discard;
    vec3 n=normalize(N),b=normalize(B),V=normalize(eye-w);if(!gl_FrontFacing){n=-n;b=-b;}
    float core=1.-smoothstep(.215,.235,length(q.yz*vec2(1.,.9))),nozzle=core*smoothstep(-1.085,-1.095,q.x)*step(q.y,.155);
    // cloth: 2x2 twill, laid along the skin
    vec2 cl=abs(b.y)>.72||core<.5?vec2(q.x,abs(b.z)>.75?q.y:q.z):vec2(q.x,atan(q.y,q.z)*.19);
    vec2 tow=cl*62.,id=floor(tow);float warp=step(2.,mod(id.x+id.y,4.)),show=1.-smoothstep(.35,.95,max(fwidth(tow.x),fwidth(tow.y)));
    float round_=(fract(warp>.5?tow.y:tow.x)-.5)*show;
    // paint is never perfectly even
    float grime=texture(vol,q*vec3(.7,1.9,1.9)).r,smear=texture(vol,q*vec3(1.1,5.,5.)+.4).g;
    // panel joints
    vec2 g=abs(fract(vec2(q.x*2.6+.21,q.x*1.3+abs(q.z)*2.1))-.5);
    float joint=smoothstep(.0050,.0016,.5-g.x)*(1.-nozzle);
    float rough=.40+.12*(grime-.5),coat=1.-nozzle,rc=.085+.13*smoothstep(.35,.85,smear)*.8+joint*.3;
    float bend=length(fwidth(n));rc=min(sqrt(rc*rc+bend*bend*.35),1.);rough=min(sqrt(rough*rough+bend*bend*.35),1.);
    vec3 alb=vec3(.017,.018,.020)*(1.+(warp-.5)*.7*show),F0=vec3(.045);
    // bare titanium around the exhaust, coloured by heat
    vec3 ti=mix(vec3(.50,.46,.42),mix(vec3(.62,.44,.26),vec3(.30,.34,.52),smoothstep(-1.19,-1.30,q.x)),smoothstep(-1.10,-1.18,q.x));
    F0=mix(F0,ti,nozzle);alb*=1.-nozzle;rough=mix(rough,.30+.14*smear,nozzle);
    // name on the flank
    vec2 u=vec2((q.x*sign(q.z)+(q.z>0.?-.34:.88))/.54,(q.y+.020)/.108+.5);
    float ink=texture(logo,vec2(u.x,1.-u.y)).a;ink*=step(abs(q.z),.24)*step(abs(n.y),.96)*step(0.,min(u.x,u.y))*step(max(u.x,u.y),1.)*(1.-cfd);
    alb=mix(alb,vec3(.78),ink*.94);
    // simulated surface pressure, printed on the skin
    float cp=.42+1.15*dot(n,vec3(.95,-.34,0.))+.20*smoothstep(.45,-.3,q.x)*step(0.,n.y)-.12+(texture(vol,q*.9).r-.5)*.25;
    vec3 hot=heat(cp);hot=pow(hot,vec3(1.6));hot*=1.-.35*smoothstep(.44,.5,abs(fract(cp*11.)-.5));
    // shadow of the aircraft on itself
    vec4 l=lvp*vec4(w+n*.012,1.);vec3 lp=l.xyz/l.w*.5+.5;float sh=0.;
    for(int i=0;i<4;i++)sh+=texture(shad,vec3(lp.xy+(vec2(i&1,i>>1)-.5)*.0016,lp.z-.0012))*.25;
    // corners hold less light
    float wing=smoothstep(.0,.17,length(q.yz*vec2(1.,.9))-.17),ao=mix(mix(.42,1.,wing),1.,core)*(1.-.35*core*smoothstep(-.02,-.12,q.y)*smoothstep(.50,.3,q.x)*smoothstep(-.9,-.7,q.x));
    vec3 side=warp>.5?normalize(vec3(0.,b.z,-b.y)+1e-4):vec3(1.,0.,0.),nw=normalize(n+side*round_*.55*(1.-nozzle));
    float nv=max(dot(n,V),1e-3);vec3 R=reflect(-V,n),Rw=reflect(-V,nw);
    vec2 ab=split(nv,rough);
    vec3 c=light(nw,V,keyD,F0,alb,rough)*keyC*sh;
    c+=alb*around(n,4.8)*ao+around(Rw,rough*5.5)*(F0*ab.x+ab.y)*ao*mix(.55,1.,nozzle);
    // clear lacquer on top
    float fc=(.04+.96*pow(1.-nv,5.))*coat;
    vec2 ac=split(nv,rc);c*=1.-fc*.6;
    c+=(min(light(n,V,keyD,vec3(.04),vec3(0.),max(rc,.06)),vec3(2.))*keyC*sh+around(R,rc*5.5)*(.04*ac.x+ac.y)*mix(ao,1.,.35))*coat;
    c*=1.-.7*joint;
    // the flame lights what faces it
    vec3 T=tail-w;float td=dot(T,T);c+=light(n,V,T/sqrt(td),F0+.02,alb+.02,rough)*vec3(1.,.46,.18)*burn*.55/(td+.12)*step(q.x,-.4);
    c=mix(c,hot*(.10+.62*nv)*mix(.75,1.,sh)+around(R,1.)*fc*.8,cfd);
    // heat only on the inside of the exhaust, brighter further in
    float inner=smoothstep(.134,.120,length(vec2(q.z/1.12,q.y/.94)))*step(q.x,-1.);
    c=mix(c,vec3(1.,.36,.10)*burn*(.06+5.*pow(smoothstep(-1.34,-1.06,q.x),2.)),inner*min(burn,1.));
    c+=vec3(.35,.70,1.)*smoothstep(.016,.0,-cut)*4.5*step(sweep,1.7);
    // air between the aircraft and the camera
    c=mix(c,air(normalize(vec3(w.x-eye.x,abs(w.y-eye.y)*.3,w.z-eye.z))),(1.-exp(-max(length(w-eye)-6.,0.)*.022))*(1.-lab));
    if(!(c.r+c.g+c.b<1e5))c=vec3(.02);
    o=vec4(min(c,vec3(40.)),1.);
  }`;
  const WIRE_F = HEAD + `centroid in vec3 q,w,N;out vec4 o;uniform float sweep,amount;`+LIN+`
  void main(){float k=smoothstep(-.05,.10,q.x-sweep);o=vec4(lin(vec3(.62,.82,1.)*k*amount*.55),1.);}`;

  const FLAME_V = HEAD + `out vec2 v;uniform vec3 eye;uniform float burn;` + POSE + `
  void main(){vec2 k=vec2(gl_VertexID>>1,(gl_VertexID&1)*2-1);v=k;mat3 m=body();
    vec3 a=m*(vec3(-1.33-k.x*(1.1+burn*1.5),0.,0.)+vec3(-.6,0.,0.)*explode)+at,d=m*vec3(-1.,0.,0.),s=normalize(cross(d,eye-a));
    gl_Position=vp*vec4(a+s*k.y*mix(.24,.34,k.x),1.);}`;
  const FLAME_F = HEAD + `in vec2 v;out vec4 o;uniform float burn,time;`+LIN+`
  void main(){float x=v.x,y=abs(v.y),w=mix(.42,.10,pow(x,.6));
    float core=exp(-pow(y/w,2.)*2.2)*pow(1.-x,1.7),glow=exp(-y*y*7.)*pow(1.-x,2.6);
    float dia=pow(.5+.5*cos(x*44.-.6),5.)*exp(-pow(y/(w*.62),2.)*2.)*exp(-x*3.4);
    float f=.90+.10*sin(time*61.)*sin(time*37.+x*9.);
    vec3 c=vec3(1.,.52,.22)*glow*.55+vec3(.55,.62,1.)*core*.75+vec3(1.,.86,.70)*dia*1.5+vec3(1.,.9,.8)*exp(-x*22.)*exp(-y*y*30.)*2.;
    o=vec4(lin(c*min(burn,1.3)*f*smoothstep(1.,.75,y))*2.4,1.);}`;

  const GLOW_V = HEAD + `out vec2 v;uniform vec3 cR,cU;` + POSE + `
  void main(){v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec3 c=body()*vec3(-1.42,0.,0.)+at;gl_Position=vp*vec4(c+(cR*v.x+cU*v.y)*.62,1.);}`;
  const GLOW_F = HEAD + `in vec2 v;out vec4 o;uniform float burn;`+LIN+`void main(){float r=length(v);o=vec4(lin((vec3(1.,.62,.38)*exp(-r*r*16.)*.75+vec3(.62,.50,.95)*exp(-r*r*5.)*.16)*min(burn,1.2)*smoothstep(1.,.6,r)),1.);}`;

  // avionics hardware: k = material, seed, and a position across the surface
  const PART_V = HEAD + `layout(location=0)in vec3 p;layout(location=1)in vec3 n;layout(location=2)in vec4 k;centroid out vec3 q,w,N;centroid out vec2 u;flat out vec2 m;` + POSE + `
  void main(){q=p;u=k.zw;m=k.xy;mat3 b=body();w=b*p+at;N=b*n;gl_Position=vp*vec4(w,1.);}`;
  const PART_F = HEAD + `centroid in vec3 q,w,N;centroid in vec2 u;flat in vec2 m;out vec4 o;uniform vec3 eye,keyD,keyC;uniform sampler3D vol;uniform sampler2D envT;uniform sampler2DShadow shad;uniform mat4 lvp;uniform float amount;` + SKY + PBR + `
  float rnd(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*4375.85);}
  void main(){
    if(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>amount)discard;
    vec3 n=normalize(N),V=normalize(eye-w),F0=vec3(.04),alb=vec3(.05),glow=vec3(0.);float r=.45,wear=texture(vol,q*4.).r;int id=int(m.x+.5);
    if(id==0){F0=mix(vec3(.13,.14,.155),vec3(.30,.31,.33),m.y);alb=vec3(.012);r=.34+.18*wear;}             // anodised aluminium
    else if(id==1){                                                                                       // circuit board
      vec2 g=u*150.,c=floor(g),f=fract(g)-.5;float a=rnd(floor(c/vec2(5.,1.))+m.y),b=rnd(floor(c/vec2(1.,5.))+m.y+7.);
      float t=max(step(.45,a)*smoothstep(.24,.14,abs(f.y)),step(.62,b)*smoothstep(.24,.14,abs(f.x))),via=step(.86,rnd(c+m.y))*smoothstep(.36,.26,length(f));
      float far=smoothstep(.5,1.2,fwidth(g.x)+fwidth(g.y));t=mix(t,.35,far);via=mix(via,.05,far);
      alb=mix(vec3(.004,.030,.022),vec3(.012,.085,.055),t);r=.28;alb=mix(alb,vec3(.02),via);F0=mix(F0,vec3(.95,.66,.30),via);
      if(abs(n.y)<.5){alb=vec3(.10,.085,.045);}}
    else if(id==2){alb=vec3(.010);r=.52;float l=step(.6,rnd(floor(u*vec2(420.,190.))+m.y))*step(abs(u.y),.007)*step(abs(u.x),.012)*step(.7,n.y);alb+=l*.16*step(fwidth(u.x),.002);} // chip
    else if(id==3){F0=vec3(1.,.72,.33);alb=vec3(0.);r=.24;}                                                // gold contacts
    else if(id==4){                                                                                       // cables
      vec3 c=m.y<.5?vec3(.013):m.y<1.5?vec3(.20,.010,.008):m.y<2.5?vec3(.010,.032,.13):m.y<3.5?vec3(.24,.115,.010):vec3(.17,.175,.18);
      vec2 g=vec2(u.x*170.+u.y*6.,u.x*170.-u.y*6.);float braid=abs(fract(g.x)-.5)+abs(fract(g.y)-.5),on=(1.-smoothstep(.4,1.,fwidth(g.x)))*step(m.y,.5);
      alb=c*mix(1.,.55+braid*.9,on);r=m.y<.5?.55:.36;
      float t=fract(u.x*.9-time*.42+m.y*.31+floor(q.z*9.)*.17);glow=vec3(.20,.55,1.)*smoothstep(.965,.99,t)*smoothstep(1.,.992,t)*.30*step(m.y,.5);}
    else if(id==5){F0=vec3(.56,.57,.58);alb=vec3(0.);r=.22+.2*wear;}                                       // steel
    else if(id==6){float b=.55+.45*step(.5,fract(time*(.7+m.y)+m.y*3.));glow=mix(vec3(.10,1.,.35),vec3(.15,.55,1.),step(.5,m.y))*2.0*b;alb=vec3(.05);} // status light
    else if(id==7){alb=vec3(.020,.021,.023);vec2 g=u*90.;float t=step(2.,mod(floor(g.x)+floor(g.y),4.));alb*=.7+.6*t*(1.-smoothstep(.4,1.,fwidth(g.x)));r=.30;} // carbon frames
    else if(id==8){alb=vec3(.62,.62,.60);r=.5;}                                                           // antenna cover
    else{F0=vec3(.93,.52,.34);alb=vec3(0.);r=.30+.1*sin(u.x*900.)*step(fwidth(u.x),.002);}                 // copper winding
    float bend=length(fwidth(n));r=min(sqrt(r*r+min(bend*bend,.2)*.35),1.);
    vec4 l=lvp*vec4(w+n*.006,1.);vec3 lp=l.xyz/l.w*.5+.5;float sh=0.;
    for(int i=0;i<4;i++)sh+=texture(shad,vec3(lp.xy+(vec2(i&1,i>>1)-.5)*.0011,lp.z-.0010))*.25;
    float nv=max(dot(n,V),1e-3),ao=mix(.30,1.,smoothstep(-.13,.07,q.y))*(.72+.28*n.y);if(abs(q.z)>.2||q.x<-.95)ao=.9;
    vec2 ab=split(nv,r);
    vec3 c=light(n,V,keyD,F0,alb,r)*keyC*1.7*sh+alb*around(n,4.8)*ao*1.5+around(reflect(-V,n),r*5.5)*(F0*ab.x+ab.y)*ao+glow;
    c+=light(n,V,normalize(vec3(-.55,.35,.76)),F0,alb,r)*vec3(.55,.75,1.)*.9;                             // cool fill from the side
    if(!(c.r+c.g+c.b<1e5))c=vec3(.02);
    o=vec4(min(c,vec3(30.)),1.);
  }`;
  // the skin turned to glass: only its edges and reflections stay
  const GHOST_F = HEAD + `centroid in vec3 q,w,N,B;out vec4 o;uniform vec3 eye;uniform sampler2D envT;uniform float amount;` + SKY + PBR + `
  void main(){vec3 n=normalize(N),V=normalize(eye-w);if(dot(n,V)<0.)n=-n;float nv=max(dot(n,V),0.),f=pow(1.-nv,3.2);
    o=vec4((around(reflect(-V,n),1.)*(.012+.16*f)+vec3(.10,.20,.34)*f*.42)*amount,1.);}`;

  const CONE_V = HEAD + `out vec3 q;out vec2 v;uniform float boom;` + POSE + `
  void main(){int s=gl_VertexID/6,c=gl_VertexID%6;vec2 k=vec2(c==1||c==2||c==4,c==2||c==4||c==5);int ring=s%14,seg=s/14;
    float a=(float(seg)+k.y)/64.*6.28319,x=(float(ring)+k.x)/14.;v=vec2(x,a);
    float r=.19+x*(1.05+.25*boom);q=vec3(-.02-x*.80,cos(a)*r,sin(a)*r);gl_Position=vp*vec4(body()*q+at,1.);}`;
  const CONE_F = HEAD + `in vec3 q;in vec2 v;out vec4 o;uniform sampler3D vol;uniform float boom,run;uniform vec3 eye;` + SKY + `
  void main(){float n=texture(vol,vec3(q.x*.8+run*.05,q.y*.55,q.z*.55)).g*.6+texture(vol,vec3(q.x*2.+run*.16,q.yz*1.5)).r*.5;
    vec3 g=cross(dFdx(q),dFdy(q));g/=max(length(g),1e-7);float face=abs(dot(g,normalize(eye-q)));
    float a=smoothstep(0.,.12,v.x)*pow(1.-v.x,1.6)*smoothstep(.20,.70,n)*smoothstep(.0,.55,face)*boom;
    vec3 c=hor*.45+sunC*(.45+.35*q.y);o=vec4(max(c,0.)*1.25,clamp(a,0.,1.)*.85);}`;

  const FLOW_V = HEAD + `layout(location=0)in vec4 seed;out vec2 v;out float hit;uniform vec3 eye;uniform float time,flow,rush,px;uniform mat4 vp;uniform vec3 at;
  vec3 bend(vec3 p){
    float r=length(p.yz),b=.24*smoothstep(1.75,.3,p.x)*smoothstep(-2.6,-1.3,p.x);
    float k=sqrt(r*r+b*b)/max(r,.001);p.yz*=mix(1.,k,flow);
    float wing=smoothstep(1.15,.95,abs(p.z))*exp(-p.y*p.y*9.);
    p.y+=flow*wing*(.075*smoothstep(.7,.0,p.x)*smoothstep(-1.,-.3,p.x)-.17*smoothstep(-.6,-2.4,p.x));
    float tip=abs(p.z)-1.02,q=exp(-(tip*tip+p.y*p.y)*30.)*smoothstep(-.6,-1.2,p.x)*flow,a=q*(p.x+.6)*3.2*sign(p.z);
    vec2 c=vec2(tip,p.y);c=mat2(cos(a),sin(a),-sin(a),cos(a))*c;p.z=sign(p.z)*(1.02+c.x);p.y=c.y;
    return p;}
  void main(){
    float u=float(gl_VertexID>>1)/80.,s=float(gl_VertexID&1)*2.-1.;
    float reach=mix(6.5,3.4,flow),x=reach-u*2.*reach;
    vec3 p=vec3(x,seed.x,seed.y);
    if(rush>.5){p.yz=normalize(seed.xy)*(1.5+length(seed.xy)*4.);}
    vec3 a=rush>.5?p:bend(p),b=rush>.5?p-vec3(.05,0,0):bend(p-vec3(.05,0.,0.));
    vec3 side=normalize(cross(b-a,eye-a));float dist=length(eye-a);
    gl_Position=vp*vec4(a+at+side*s*px*dist*(rush>.5?.9:1.45),1.);
    float head=fract(u*(rush>.5?.5:1.)-time*(rush>.5?1.6:.28)*(.7+.6*seed.z)+seed.w);
    float tail=rush>.5?smoothstep(.80,1.,1.-head)*smoothstep(1.,.97,1.-head):.16+.84*smoothstep(.55,1.,1.-head);
    v=vec2(tail*smoothstep(0.,.1,u)*smoothstep(1.,.85,u)*(rush>.5?1.:smoothstep(-1.80,-1.15,x)),s);
    hit=clamp(length(a.yz-p.yz)*7.+exp(-dot(p.yz,p.yz)*5.)*.35,0.,1.);
  }`;
  const FLOW_F = HEAD + `in vec2 v;in float hit;out vec4 o;uniform float amount,rush;`+LIN+`
  void main(){vec3 c=rush>.5?vec3(1.,.93,.86)*.5:mix(vec3(.10,.30,.75),vec3(1.,.62,.25),hit)*(.35+hit);o=vec4(lin(c*v.x*amount)*(rush>.5?1.2:1.5),1.);}`;

  const GATE_V = HEAD + `uniform mat4 vp;uniform float time,px;uniform vec3 eye;uniform int path;out float a;
  vec3 way(float x){return vec3(x,.030*x*x*sin(x*.16+.4),-.055*x*x*(1.-.022*x));}
  void main(){
    if(path==1){float x=float(gl_VertexID>>1)*.16+1.7,s=float(gl_VertexID&1)*2.-1.;vec3 p=way(x),d=normalize(way(x+.1)-p);
      p+=normalize(cross(d,vec3(0,1,0)))*s*.045;gl_Position=vp*vec4(p,1.);a=(.25+.75*smoothstep(.5,.9,fract(x*.5-time*.9)))*smoothstep(20.,6.,x);return;}
    float x=float(gl_InstanceID)*2.6-fract(time*.42)*2.6-1.;vec3 c=way(max(x,0.)+0.)+vec3(min(x,0.),0,0),d=normalize(way(max(x,0.)+.1)-way(max(x,0.)));
    vec3 r=normalize(cross(d,vec3(0,1,0))),u=cross(r,d);
    int k=(gl_VertexID/2)%8;float t=float(k)*.785398+.392699,R=1.42+float(gl_VertexID&1)*.030;
    gl_Position=vp*vec4(c+(r*cos(t)+u*sin(t))*R,1.);a=smoothstep(20.,9.,x)*smoothstep(-1.,.6,x);
  }`;
  const GATE_F = HEAD + 'in float a;out vec4 o;uniform float amount;'+LIN+'void main(){o=vec4(lin(vec3(.80,.92,1.)*a*amount)*1.5,1.);}';

  // tiling noise for the clouds: soft lumps, cauliflower cells, fine wisps
  const NOISE = HEAD + `in vec2 v;out vec4 o;uniform float slice;
  uvec3 pcg(uvec3 k){k=k*1664525u+1013904223u;k.x+=k.y*k.z;k.y+=k.z*k.x;k.z+=k.x*k.y;k^=k>>16u;k.x+=k.y*k.z;k.y+=k.z*k.x;k.z+=k.x*k.y;return k;}
  vec3 h3(ivec3 c,int n,int s){c=((c%n)+n)%n;return vec3(pcg(uvec3(c+s))>>8u)/16777215.;}
  float val(vec3 p,int n){p*=float(n);ivec3 i=ivec3(floor(p));vec3 f=fract(p);f=f*f*(3.-2.*f);
    #define A(I,J,K) h3(i+ivec3(I,J,K),n,n*7).x
    return mix(mix(mix(A(0,0,0),A(1,0,0),f.x),mix(A(0,1,0),A(1,1,0),f.x),f.y),mix(mix(A(0,0,1),A(1,0,1),f.x),mix(A(0,1,1),A(1,1,1),f.x),f.y),f.z);}
  float cell(vec3 p,int n){p*=float(n);ivec3 i=ivec3(floor(p));vec3 f=fract(p);float m=9.;
    for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int z=-1;z<2;z++){vec3 k=vec3(x,y,z)+h3(i+ivec3(x,y,z),n,n*13)-f;m=min(m,dot(k,k));}return max(1.-sqrt(m),0.);}
  void main(){vec3 p=vec3(v*.5+.5,slice);
    o=vec4(val(p,4)*.55+val(p,8)*.3+val(p,16)*.15,clamp((cell(p,4)*.66+cell(p,8)*.34)*1.35,0.,1.),clamp((cell(p,8)*.5+cell(p,16)*.3+cell(p,32)*.2)*1.4,0.,1.),1.);}`;

  // ---------- programs ----------
  function program(vs, fs) {
    const P = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(P, h);
      if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(h));
    }
    gl.linkProgram(P);
    if (!gl.getProgramParameter(P, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(P)); return null; }
    const u = {}, n = gl.getProgramParameter(P, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(P, i); u[a.name] = [gl.getUniformLocation(P, a.name), a.type]; }
    return { P, u };
  }
  const setters = {
    [gl.FLOAT]: (l, v) => gl.uniform1f(l, v), [gl.FLOAT_VEC2]: (l, v) => gl.uniform2fv(l, v), [gl.FLOAT_VEC3]: (l, v) => gl.uniform3fv(l, v), [gl.FLOAT_VEC4]: (l, v) => gl.uniform4fv(l, v),
    [gl.FLOAT_MAT4]: (l, v) => gl.uniformMatrix4fv(l, false, v), [gl.INT]: (l, v) => gl.uniform1i(l, v), [gl.SAMPLER_2D]: (l, v) => gl.uniform1i(l, v), [gl.SAMPLER_3D]: (l, v) => gl.uniform1i(l, v), [gl.SAMPLER_2D_SHADOW]: (l, v) => gl.uniform1i(l, v)
  };
  function use(pr, vals, more) {
    gl.useProgram(pr.P);
    for (const k in pr.u) { const v = more && k in more ? more[k] : vals[k]; if (v !== undefined) setters[pr.u[k][1]](pr.u[k][0], v); }
  }
  performance.mark('scene-start');
  const pCloud = program(QUAD, CLOUD), pCopy = program(QUAD, COPY), pTitle = program(TITLE_V, TITLE_F), pJet = program(JET_V, JET_F), pWire = program(JET_V, WIRE_F),
    pFlame = program(FLAME_V, FLAME_F), pCone = program(CONE_V, CONE_F), pFlow = program(FLOW_V, FLOW_F), pGate = program(GATE_V, GATE_F), pGlow = program(GLOW_V, GLOW_F), pPart = program(PART_V, PART_F), pGhost = program(JET_V, GHOST_F),
    pEnv = program(QUAD, ENV), pMask = program(QUAD, MASK), pDark = program(JET_V, DARK_F), pRays = program(QUAD, RAYS), pDown = program(QUAD, DOWN), pUp = program(QUAD, UP), pFilm = program(QUAD, FILM), pNoise = program(QUAD, NOISE);
  if (![pCloud, pCopy, pTitle, pJet, pWire, pFlame, pCone, pFlow, pGate, pGlow, pPart, pGhost, pEnv, pMask, pDark, pRays, pDown, pUp, pFilm, pNoise].every(Boolean)) { root.classList.add('no-gl'); return; }

  // ---------- the aircraft ----------
  const verts = [], idx = [], lines = [];
  function patch(nu, nv, f, off) {
    const base = verts.length / 9, P = [];
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) P.push(f(i / nu, j / nv));
    const N = P.map(() => [0, 0, 0]), w = nv + 1;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = i * w + j, b = a + w;
      for (const t of [[a, b, a + 1], [a + 1, b, b + 1]]) {
        const n = cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]]));
        t.forEach(k => { N[k][0] += n[0]; N[k][1] += n[1]; N[k][2] += n[2]; idx.push(base + k); });
      }
    }
    P.forEach((p, k) => verts.push(...p, ...norm(N[k]), ...off));
  }
  const hull = (x, a) => {
    const f = x > .15 ? 1 - Math.pow((x - .15) / 1.5, 1.75) : 1 - .20 * Math.pow((.15 - x) / 1.5, 2);
    const r = .182 * Math.max(f, 0), s = Math.sin(a), c = Math.cos(a);
    const bump = .085 * Math.exp(-Math.pow((x + .02) / .27, 2)) * Math.pow(Math.max(s, 0), 3);
    return [x, s * (r * .94 + bump) + .02 * ss(.3, 1.6, x) * -1, c * r * 1.12];
  };
  const turn = v => v * Math.PI * 2;
  const tube = (x0, x1, off, nu) => patch(nu, 56, (u, v) => hull(mix(x0, x1, u), -turn(v)), off);
  tube(.72, 1.65, [.62, 0, 0], 40); tube(-.70, .72, [0, 0, 0], 44); tube(-1.33, -.70, [-.6, 0, 0], 20);
  patch(10, 48, (u, v) => { const p = hull(-1.33 + .28 * u, turn(v)), k = mix(1, .8, Math.min(u * 4, 1)); return [p[0], p[1] * k, p[2] * k]; }, [-.6, 0, 0]); // inside of the nozzle
  function lift(rl, rt, tl, tt, axis, thick, off) {
    const at = (s, v, side) => {
      const p = [0, 1, 2].map(k => mix(mix(rl[k], rt[k], s), mix(tl[k], tt[k], s), v));
      const cap = v > .94 ? Math.sqrt(Math.max(1 - Math.pow((v - .94) / .06, 2), 0)) : 1;
      p[axis] += side * thick * 4 * Math.pow(s, .72) * (1 - s) * mix(1, .45, v) * cap; return p;
    };
    patch(22, 18, (s, v) => at(s, v, 1), off); patch(22, 18, (s, v) => at(s, 1 - v, -1), off);
    const line = (a, b) => lines.push(...a, 0, 0, 0, ...off, ...b, 0, 0, 0, ...off);
    for (let i = 0; i <= 9; i++) for (let k = 0; k < 12; k++) for (const e of [1, -1]) line(at(k / 12, i / 9 * .95, e), at((k + 1) / 12, i / 9 * .95, e));
    for (const s of [.0, .18, .42, .68, 1]) for (const e of [1, -1]) line(at(s, 0, e), at(s, .95, e));
  }
  for (const z of [1, -1]) {
    lift([.42, -.045, .13 * z], [-.78, -.045, .13 * z], [-.52, -.075, 1.04 * z], [-.84, -.075, 1.04 * z], 1, .026, [-.05, 0, .52 * z]);
    lift([-.88, -.01, .12 * z], [-1.28, -.01, .12 * z], [-1.24, -.03, .52 * z], [-1.42, -.03, .52 * z], 1, .014, [-.62, 0, .34 * z]);
  }
  lift([-.68, .12, 0], [-1.26, .12, 0], [-1.20, .74, 0], [-1.42, .74, 0], 2, .017, [-.42, .46, 0]);
  const partOf = x => x > .72 ? [.62, 0, 0] : x > -.70 ? [0, 0, 0] : [-.6, 0, 0];
  const seg = (a, b, o) => lines.push(...a, 0, 0, 0, ...o, ...b, 0, 0, 0, ...o);
  for (let x = -1.32; x < 1.6; x += .098) for (let k = 0; k < 40; k++) seg(hull(x, turn(k / 40)), hull(x, turn((k + 1) / 40)), partOf(x));
  for (let k = 0; k < 14; k++) for (let i = 0; i < 90; i++) { const x = -1.32 + i * .0325; seg(hull(x, turn(k / 14)), hull(x + .0325, turn(k / 14)), partOf(x + .01)); }

  function vao(data, stride, attrs, elements) {
    const v = gl.createVertexArray(); gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    attrs.forEach(([loc, size, o, div]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, o * 4); if (div) gl.vertexAttribDivisor(loc, 1); });
    if (elements) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(elements), gl.STATIC_DRAW); }
    gl.bindVertexArray(null); return v;
  }
  const layout = [[0, 3, 0], [1, 3, 3], [2, 3, 6]];
  const vJet = vao(verts, 9, layout, idx), vWire = vao(lines, 9, layout), vNone = gl.createVertexArray();
  const FLOWS = small ? 260 : 560, seeds = [];
  for (let i = 0; i < FLOWS; i++) {
    const a = Math.random() * 6.283, r = .05 + Math.pow(Math.random(), .8) * 1.0;
    if (i % 2) seeds.push((Math.random() - .5) * .34, (Math.random() - .5) * 2.5, Math.random(), Math.random());
    else seeds.push(Math.sin(a) * r * .75, Math.cos(a) * r * 1.2, Math.random(), Math.random());
  }
  const vFlow = vao(seeds, 4, [[0, 4, 0, 1]]);

  // avionics hardware. A generic illustration, not a real layout.
  const parts = [], ALU = 0, PCB = 1, CHIP = 2, GOLD = 3, CABLE = 4, STEEL = 5, LED = 6, CARBON = 7, COVER = 8, COPPER = 9;
  const tri = (a, b, c, na, nb, nc, m, sd, ua, ub, uc) => parts.push(...a, ...na, m, sd, ...ua, ...b, ...nb, m, sd, ...ub, ...c, ...nc, m, sd, ...uc);
  const quad = (a, b, c, d, n, m, sd, uv) => { tri(a, b, c, n, n, n, m, sd, uv[0], uv[1], uv[2]); tri(a, c, d, n, n, n, m, sd, uv[0], uv[2], uv[3]); };
  function box(x, y, z, w, h, d, m = ALU, sd = 0, bev = Math.min(w, h, d) * .16) { // half sizes; edges are bevelled so they catch the light
    const c = [x, y, z], e = [w, h, d], at = v => v.map((k, i) => c[i] + k);
    for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
      const b = (a + 1) % 3, g = (a + 2) % 3, n = [0, 0, 0]; n[a] = s;
      const pt = (i, j) => { const v = [0, 0, 0]; v[a] = s * e[a]; v[b] = i * (e[b] - bev); v[g] = j * (e[g] - bev); return v; }, uv = v => a === 1 ? [v[0], v[2]] : a === 0 ? [v[2], v[1]] : [v[0], v[1]];
      const f = [pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1)]; quad(...f.map(at), n, m, sd, f.map(uv));
      for (const t of [1, -1]) { // bevel towards axis b
        const v = (i, j) => { const o = [0, 0, 0]; o[a] = s * (i ? e[a] - bev : e[a]); o[b] = t * (i ? e[b] : e[b] - bev); o[g] = j * (e[g] - bev); return o; }, k = [0, 0, 0]; k[a] = s * .7071; k[b] = t * .7071;
        const q = [v(0, -1), v(0, 1), v(1, 1), v(1, -1)]; quad(...q.map(at), k, m, sd, q.map(uv));
      }
    }
  }
  function pipe(path, r, m = CABLE, sd = 0, sides = 8, steps = 7) { // a round cable through smooth points
    const P = [], n = path.length, pick = i => path[clamp(i, 0, n - 1)];
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < (n > 2 ? steps : 1); k++) {
      const t = k / (n > 2 ? steps : 1), a = pick(i - 1), b = pick(i), c = pick(i + 1), d = pick(i + 2);
      P.push([0, 1, 2].map(j => .5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)));
    }
    P.push(path[n - 1]); let len = 0, last = null;
    P.forEach((p, i) => {
      const d = norm(sub(P[Math.min(i + 1, P.length - 1)], P[Math.max(i - 1, 0)])), a = norm(cross(d, Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), b = cross(a, d); if (i) len += Math.hypot(...sub(p, P[i - 1]));
      const ring = []; for (let k = 0; k <= sides; k++) { const t = k / sides * 6.28319, v = [0, 1, 2].map(j => a[j] * Math.cos(t) + b[j] * Math.sin(t)); ring.push([p.map((x, j) => x + v[j] * r), v, [len, k / sides]]); }
      if (last) for (let k = 0; k < sides; k++) { const A = last[k], B = ring[k], C = ring[k + 1], D = last[k + 1]; tri(A[0], B[0], C[0], A[1], B[1], C[1], m, sd, A[2], B[2], C[2]); tri(A[0], C[0], D[0], A[1], C[1], D[1], m, sd, A[2], C[2], D[2]); }
      last = ring;
    });
  }
  function can(a, b, r, m, sd = 0, sides = 18) { // cylinder with flat ends
    pipe([a, b], r, m, sd, sides); const d = norm(sub(b, a)), u = norm(cross(d, Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), v = cross(u, d);
    for (const [c, s] of [[a, -1], [b, 1]]) for (let k = 0; k < sides; k++) { const e = t => { const x = t / sides * 6.28319; return c.map((q, j) => q + (u[j] * Math.cos(x) + v[j] * Math.sin(x)) * r); }, n = d.map(q => q * s); tri(c, e(k), e(k + 1), n, n, n, m, sd, [0, 0], [r, 0], [0, r]); }
  }
  const screw = (x, y, z, r = .0045) => can([x, y, z], [x, y + .004, z], r, STEEL, 0, 8);
  const plug = (x, y, z, s) => { can([x, y, z], [x + .020 * s, y, z], .0125, STEEL, 0, 14); can([x + .018 * s, y, z], [x + .030 * s, y, z], .0095, GOLD, 0, 12); can([x + .028 * s, y, z], [x + .050 * s, y, z], .0088, CABLE, 0, 10); };
  function board(x, y, z, w, d, seed) { // circuit board with parts on it
    box(x, y, z, w, .0022, d, PCB, seed, .0006); let r = seed * 97 + 1; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647, top = y + .0022;
    box(x + w * .12, top + .005, z, .024, .005, .024, CHIP, seed); box(x - w * .48, top + .004, z + d * .36, .015, .004, .011, CHIP, seed + .3); box(x - w * .48, top + .004, z - d * .34, .015, .004, .015, CHIP, seed + .6); box(x + w * .62, top + .0035, z - d * .42, .011, .0035, .008, CHIP, seed + .8);
    for (const s of [1, -1]) for (let k = -5; k < 6; k++) { box(x + w * .12 + k * .004, top + .0012, z + s * .0268, .0009, .0012, .0034, GOLD, 0, .0002); box(x + w * .12 + s * .0268, top + .0012, z + k * .004, .0034, .0012, .0009, GOLD, 0, .0002); }
    for (let k = 0; k < 26; k++) { const a = x + (rnd() * 2 - 1) * w * .9, b = z + (rnd() * 2 - 1) * d * .88; if (Math.abs(a - x - w * .12) < .034 && Math.abs(b - z) < .034) continue; box(a, top + .0018, b, rnd() > .5 ? .0036 : .0019, .0018, .0019, rnd() > .45 ? COVER : COPPER, 0, .0004); }
    box(x - w * .93, top + .006, z, .006, .006, d * .5, COVER, 0); for (let k = -4; k < 5; k++) box(x - w * .93, top + .0125, z + k * d * .105, .0016, .0016, .0016, GOLD, 0, .0002);
    for (const i of [-1, 1]) for (const j of [-1, 1]) { screw(x + i * w * .92, top, z + j * d * .9); can([x + i * w * .92, y - .030, z + j * d * .9], [x + i * w * .92, y, z + j * d * .9], .0036, GOLD, 0, 8); }
  }
  function finned(x, y, z, w, h, d, fins, tint) { // metal case with cooling fins, screws and a light
    box(x, y, z, w, h, d, ALU, tint, .006);
    for (let k = 0; k < fins; k++) box(x - w * .72 + k * (w * 1.44 / (fins - 1)), y + h + .009, z, w * .30 / fins, .011, d * .84, ALU, tint, .0008);
    for (const i of [-1, 1]) for (const j of [-1, 1]) screw(x + i * w * .90, y + h, z + j * d * .88);
    box(x - w * .5, y + h * .3, z + d + .001, .004, .003, .0016, LED, 0, .0004); box(x - w * .36, y + h * .3, z + d + .001, .004, .003, .0016, LED, .6, .0004);
    box(x + w * .22, y, z + d + .0012, w * .42, h * .44, .0012, COVER, 0, .0004);
  }
  // structure: frames, rails and a tray
  for (const x of [1.02, .665, .235, -.225, -.695, -1.04]) for (let k = 0; k < 44; k++) {
    const f = (t, g, dx) => { const q = hull(x, t / 44 * 6.28319); return [x + dx, q[1] * g, q[2] * g]; }, n0 = t => { const q = hull(x, t / 44 * 6.28319); return norm([0, q[1], q[2]]); }, a = n0(k), b = n0(k + 1), L = k * .025;
    for (const s of [1, -1]) quad(f(k, .95, .008 * s), f(k + 1, .95, .008 * s), f(k + 1, .83, .008 * s), f(k, .83, .008 * s), [s, 0, 0], CARBON, 0, [[L, 0], [L + .025, 0], [L + .025, .03], [L, .03]]);
    for (const [g, s] of [[.95, 1], [.83, -1]]) { const A = a.map(v => v * s), B = b.map(v => v * s), p = [f(k, g, -.008), f(k + 1, g, -.008), f(k + 1, g, .008), f(k, g, .008)]; tri(p[0], p[1], p[2], A, B, B, CARBON, 0, [L, 0], [L + .025, 0], [L + .025, .016]); tri(p[0], p[2], p[3], A, B, A, CARBON, 0, [L, 0], [L + .025, .016], [L, .016]); }
  }
  for (const z of [.088, -.088]) box(.07, -.088, z, .79, .006, .007, ALU, 1);
  box(.07, -.084, 0, .78, .0025, .082, CARBON, 0, .0008);
  // nose sensor and probe
  finned(.83, -.045, 0, .062, .026, .048, 5, .9); can([1.05, -.012, 0], [1.10, -.014, 0], .040, ALU, .5); can([1.10, -.014, 0], [1.40, -.018, 0], .009, STEEL); can([1.40, -.018, 0], [1.72, -.02, 0], .0045, STEEL);
  // open flight computer: two boards, one with a cooler
  board(.45, -.045, 0, .135, .074, 1); board(.45, .012, 0, .135, .074, 2); for (let k = -4; k < 5; k++) box(.466 + k * .0056, .034, 0, .0011, .011, .024, ALU, 1, .0003);
  for (const i of [-1, 1]) for (const j of [-1, 1]) can([.45 + i * .124, -.045, j * .067], [.45 + i * .124, .012, j * .067], .0036, GOLD, 0, 8);
  // main computer and radio
  finned(.005, -.028, 0, .150, .044, .078, 13, .15); box(.02, .16, 0, .035, .009, .035, COVER, 0, .004); can([.02, .13, 0], [.02, .152, 0], .008, STEEL);
  // power unit
  box(-.46, -.050, 0, .160, .028, .078, ALU, .15, .006); board(-.46, -.014, 0, .150, .070, 3);
  for (const [x, z, r] of [[-.56, .035, .017], [-.56, -.035, .017], [-.515, .038, .013], [-.515, -.038, .013]]) { can([x, -.010, z], [x, .040, z], r, CABLE, 2); can([x, .040, z], [x, .0415, z], r * .9, STEEL); }
  for (const x of [-.385, -.340]) { for (let k = 0; k < 14; k++) { const t = k / 14 * 6.28319, c = Math.cos(t), q = Math.sin(t); pipe([[x + c * .010, -.002, q * .010], [x + c * .010, .016, q * .010], [x + c * .021, .016, q * .021], [x + c * .021, -.002, q * .021]], .0021, COPPER, 0, 5, 3); } }
  // harness: thick sleeves, thin coloured wires, ties
  for (const z of [.050, -.050, 0]) {
    plug(.892, -.045, z * .7, 1); plug(.768, -.045, z * .7, -1); plug(.155, -.025, z, 1); plug(-.145, -.025, z, -1);
    pipe([[.94, -.045, z * .7], [1.0, -.04, z * .5], [1.06, -.02, z * .3]], .0062); pipe([[.72, -.045, z * .7], [.66, -.04, z * .9], [.60, -.03, z], [.578, -.032, z]], .0062);
    pipe([[.32, -.03, z], [.27, -.03, z * 1.1], [.20, -.025, z]], .0066); pipe([[-.19, -.025, z], [-.235, -.02, z * 1.15], [-.29, -.012, z], [-.315, -.008, z]], .0066);
  }
  [1, 2, 3, 4].forEach((c, k) => { for (const s of [1, -1]) {
    const z = s * (.098 + (k % 2) * .008), y = -.045 + (k >> 1) * .010;
    pipe([[.90, -.05, s * .05], [.80, y, s * (.07 + k * .004)], [.62, y, z], [.42, y + .004, z + s * .004], [.20, y, z], [.0, y - .004, z + s * .003], [-.22, y, z], [-.46, y + .004, z + s * .002], [-.68, y, z * .92], [-.90, y * .6, z * .9], [-1.05, -.004 + k * .002, s * .15], [-1.13, -.012, s * (.25 + k * .003)], [-1.185, -.016, s * (.330 + k * .003)]], .0027, CABLE, c, 6);
  } });
  for (const x of [.70, .60, .30, .12, -.10, -.27, -.60, -.80]) for (const s of [1, -1]) box(x, -.040, s * (x < -.7 ? .083 : .103), .0035, .014, .013, CHIP, 0, .003);
  // wings: cables, servos and lamps at the tips
  for (const s of [1, -1]) {
    // one sleeve runs to the tip; servo wires leave it halfway, held by clips
    const run = [[-.02, -.045, .105 * s], [-.09, -.050, .20 * s], [-.24, -.056, .42 * s], [-.43, -.062, .66 * s], [-.58, -.067, .86 * s], [-.645, -.068, .938 * s]];
    pipe(run, .0050, CABLE, 0, 8); for (const k of [1, 2, 3, 4]) box(...run[k], .009, .0068, .0045, CHIP, 0, .002);
    [0, 1, 2].forEach(c => pipe([[-.03 - c * .006, -.045, .105 * s], [-.10 - c * .006, -.050, .20 * s], [-.22 - c * .006, -.055, .37 * s], [-.33, -.057, (.468 + c * .005) * s], [-.45, -.058, (.492 + c * .006) * s], [-.556, -.058, (.494 + c * .006) * s]], .0020, CABLE, [1, 0, 2][c], 6));
    box(-.60, -.058, .50 * s, .045, .011, .024, ALU, .15, .003); can([-.63, -.047, .50 * s], [-.63, -.041, .50 * s], .010, STEEL); box(-.665, -.043, .50 * s, .040, .002, .004, ALU, 1, .0008);
    box(-.66, -.068, .95 * s, .016, .006, .010, LED, s > 0 ? .9 : .1, .002);
    pipe([[-1.0, 0, .09 * s], [-1.06, -.006, .16 * s], [-1.14, -.012, .26 * s], [-1.20, -.016, .34 * s]], .0042, CABLE, 0, 6); box(-1.20, -.016, .35 * s, .030, .008, .018, ALU, .15, .002);
  }
  pipe([[-.62, -.01, 0], [-.78, .05, 0], [-.92, .13, 0], [-1.06, .28, 0], [-1.19, .46, 0], [-1.29, .60, 0], [-1.31, .648, 0]], .0046, CABLE, 0, 7); box(-1.20, .30, 0, .034, .024, .009, ALU, .15, .002); pipe([[-1.06, .28, 0], [-1.11, .305, 0], [-1.168, .30, 0]], .0026, CABLE, 1, 6); box(-1.31, .66, 0, .012, .016, .007, LED, .9, .002);
  pipe([[.15, .02, 0], [.12, .08, 0], [.05, .12, 0], [.02, .135, 0]], .0045, CABLE, 0, 6);
  const vPart = vao(parts, 10, [[0, 3, 0], [1, 3, 3], [2, 4, 6]]);

  // ---------- textures ----------
  const NV = small ? 64 : 96, bind = (unit, t, kind = gl.TEXTURE_2D) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, t); };
  (function volume() {
    const t = gl.createTexture(), f = gl.createFramebuffer(); bind(0, t, gl.TEXTURE_3D);
    gl.texStorage3D(gl.TEXTURE_3D, 5, gl.RGBA8, NV, NV, NV);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, NV, NV); gl.bindVertexArray(vNone);
    for (let z = 0; z < NV; z++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, z); use(pNoise, { slice: (z + .5) / NV }); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f);
  })();
  // a picture to draw into
  function target(w, h, was, levels) {
    if (was) { gl.deleteTexture(was.t); gl.deleteFramebuffer(was.f); }
    const t = gl.createTexture(), f = gl.createFramebuffer(); bind(9, t);
    gl.texStorage2D(gl.TEXTURE_2D, levels || 1, FMT, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, levels ? gl.REPEAT : gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { t, f, w, h };
  }
  const into = r => { gl.bindFramebuffer(gl.FRAMEBUFFER, r ? r.f : null); gl.viewport(0, 0, r ? r.w : canvas.width, r ? r.h : canvas.height); };
  const env = target(128, 64, null, 7), SH = small ? 768 : 1536, shadow = { t: gl.createTexture(), f: gl.createFramebuffer(), w: SH, h: SH };
  bind(5, shadow.t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SH, SH);
  for (const [k, x] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow.t, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  function flat(unit) {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    for (const [k, x] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    return t;
  }
  const tTitle = flat(2), tLogo = flat(3);
  const logo = new Image(); logo.src = 'img/naveria.svg';
  logo.decode().then(() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 205; c.getContext('2d').drawImage(logo, 0, 0, 1024, 205);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tLogo); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); ask();
  }, () => {});

  // the headline is drawn inside the scene, so the aircraft can pass in front of it
  let titleBox = null;
  function drawTitle() {
    const r = title.getBoundingClientRect(), cs = getComputedStyle(title), size = parseFloat(cs.fontSize), d = Math.min(devicePixelRatio || 1, 2), pad = size * .25;
    const c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = Math.ceil((r.width + pad * 2) * d); c.height = Math.ceil((r.height + pad * 2) * d); x.scale(d, d); x.fillStyle = '#fff'; x.textBaseline = 'alphabetic';
        title.querySelectorAll('span').forEach(line => {
      const lr = line.getBoundingClientRect(), st = getComputedStyle(line); x.font = `${st.fontStyle} ${st.fontWeight} ${size}px "Space Grotesk",sans-serif`;
      let px = lr.left - r.left + pad; const py = lr.top - r.top + pad + lr.height * .5 + size * .33;
      for (const ch of line.textContent) { x.fillText(ch, px, py); px += x.measureText(ch).width - size * .04; }
    });
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tTitle); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    titleBox = { x: r.left - pad, y: r.top - title.closest('.panel').getBoundingClientRect().top - pad, w: r.width + pad * 2, h: r.height + pad * 2 };
  }

  // ---------- light and camera for each scene ----------
  const DAWN = { zen: [.008, .022, .105], mid: [.100, .070, .230], hor: [1.08, .34, .13], sunC: [1.70, .68, .30], shade: [.055, .050, .135], sunD: norm([-.66, -.008, -.75]) };
  const DAY = { zen: [.018, .085, .33], mid: [.10, .28, .66], hor: [.60, .78, 1.0], sunC: [1.55, 1.38, 1.15], shade: [.16, .25, .44], sunD: norm([.35, .55, -.60]) };
  const DUSK = { zen: [.003, .010, .050], mid: [.014, .050, .19], hor: [.085, .19, .46], sunC: [.50, .66, 1.05], shade: [.006, .018, .065], sunD: norm([.80, .12, .60]) };
  const NIGHT = { zen: [.0025, .004, .011], mid: [.008, .014, .036], hor: [.045, .075, .16], sunC: [.20, .27, .42], shade: [.010, .014, .030], sunD: norm([.5, .24, -.75]) };
  //        az    el   dist  x     y    fov roll  pitch lab night explode sweep cfd flow gate boom alt burn veil text-light
  const K = [
    { az: 38, el: 5, d: 4.7, sx: .06, sy: -.26, fov: 34, roll: -.16, pitch: .05, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 0, burn: .55, day: 0, veil: 0 },
    { az: 112, el: 2, d: 4.6, sx: .10, sy: .16, fov: 40, roll: .06, pitch: .10, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 1, alt: 0, burn: 1.2, day: 0, veil: 0 },
    { az: 52, el: 27, d: 7.2, sx: .36, sy: .04, fov: 32, roll: 0, pitch: 0, lab: 1, ex: 1, sw: -.32, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 0, burn: 0, day: 0, veil: 0 },
    { az: 63, el: 33, d: 4.15, sx: .345, sy: .03, fov: 32, roll: .10, pitch: 0, lab: 1, ex: 0, sw: -1.65, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 0, burn: 0, day: 1, veil: 0 },
    { az: 58, el: 19, d: 5.9, sx: .36, sy: .02, fov: 32, roll: 0, pitch: .04, lab: 1, ex: 0, sw: 3, cfd: 1, fl: 1, gate: 0, boom: 0, alt: 0, burn: 0, day: 1, veil: 0 },
    { az: 194, el: 15, d: 4.9, sx: .24, sy: -.10, fov: 46, roll: .42, pitch: .03, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 1, boom: 0, alt: 0, burn: .8, day: 1, veil: 0 },
    { az: 170, el: 22, d: 5.4, sx: 0, sy: .0, fov: 50, roll: 0, pitch: -.34, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 0, alt: -5.6, burn: .5, day: 1, veil: 1 }
  ];
  const LAST = { az: 146, el: -8, d: 6.8, sx: .30, sy: .50, fov: 40, roll: -.22, pitch: .16, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 2.5, burn: 1.1, day: 0, veil: 0 };
  const SUN_UP = [norm([-.745, -.008, -.667]), DAWN.sunD, norm([.776, .30, -.616]), NIGHT.sunD]; // upright screens are narrow, so the sun moves inwards
  const blend = (a, b, t) => { const o = {}; for (const k in a) o[k] = mix(a[k], b[k], t); return o; };

  // ---------- frame ----------
  let W = 0, H = 0, dpr = 1, bw = 0, bh = 0, soft = .5, slow = 0, last = 0, t0 = 0, raf = 0, pos = null, end = 0, mx = 0, my = 0, tx = 0, ty = 0, run = 0, live = true, ready = false;
  let full = null, fresh = true, was = null, frame = 0, settle = 0, fine = 1, cloud = [], blooms = [], mask = null, ray = null;
  function size() {
    dpr = Math.min(devicePixelRatio || 1, 1.5) * fine; W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.max(Math.round(W * dpr), 2); canvas.height = Math.max(Math.round(H * dpr), 2); settle = 16;
    const w = canvas.width, h = canvas.height, old = full;
    if (old) { gl.deleteFramebuffer(old.f); gl.deleteRenderbuffer(old.c); gl.deleteRenderbuffer(old.z); }
    // edges are smoothed four times over, then flattened into a texture
    const many = gl.getInternalformatParameter(gl.RENDERBUFFER, FMT, gl.SAMPLES), n = many && many.length ? Math.min(many[0], 4) : 0;
    full = { f: gl.createFramebuffer(), c: gl.createRenderbuffer(), z: gl.createRenderbuffer(), w, h, flat: target(w, h, old && old.flat) };
    gl.bindFramebuffer(gl.FRAMEBUFFER, full.f);
    gl.bindRenderbuffer(gl.RENDERBUFFER, full.c); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, FMT, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, full.c);
    gl.bindRenderbuffer(gl.RENDERBUFFER, full.z); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, full.z);
    const keep = blooms; blooms = [];
    for (let i = 0; i < 6; i++) blooms.push(target(Math.max(w >> i + 1, 2), Math.max(h >> i + 1, 2), keep[i]));
    mask = target(Math.max(w >> 2, 2), Math.max(h >> 2, 2), mask); ray = target(Math.max(w >> 2, 2), Math.max(h >> 2, 2), ray);
    back(); drawTitle();
  }
  function back() {
    bw = Math.max(Math.round(W * soft), 2); bh = Math.max(Math.round(H * soft), 2); fresh = true;
    cloud = [target(bw, bh, cloud[0]), target(bw, bh, cloud[1])];
  }
  function where() { // chapters are the .leg elements; the finale is the contact section
    const legs = flight.querySelectorAll('.leg'), h = innerHeight; let p = 0;
    for (let i = 0; i < legs.length - 1; i++) { const r = legs[i].getBoundingClientRect(); p = i + clamp(-r.top / r.height); if (-r.top < r.height) break; }
    return [p, contact.getBoundingClientRect().top < h];
  }
  function draw(now) {
    raf = 0; if (!t0) { t0 = now; last = now - 16; }
    if (canvas.clientWidth !== W || canvas.clientHeight !== H) size(); // phones grow the page after load, so always match it
    const gap = now - last, dt = Math.min(gap / 1000, .05); last = now;
    slow = gap > 21 && gap < 400 ? slow + 1 : Math.max(slow - 1, 0);
    if (slow > 24 && (soft > .34 || (fine > .7 && gap > 24))) { slow = 0; if (soft > .34) { soft = Math.max(soft * .85, .34); back(); } else { fine *= .85; size(); } }
    if (slow > 40 && gap > 90) { live = false; root.classList.remove('gl'); root.classList.add('no-gl'); return; } // far too slow here: show the photo instead
    const time = still ? 6 : (now - t0) / 1000, [goal, over] = where(), out = flight.getBoundingClientRect().bottom < 0;
    pos = pos === null || still ? goal : pos + (goal - pos) * (1 - Math.exp(-dt * 7));
    tx += (mx - tx) * (1 - Math.exp(-dt * 4)); ty += (my - ty) * (1 - Math.exp(-dt * 4));
    const i = Math.min(Math.floor(pos), K.length - 2), f = pos - i, e = over && out;
    const s = e ? { ...LAST } : blend(K[i], K[i + 1], ss(.26, .92, f));
    s.net = 0;
    if (!e) { // moments that need their own timing; the avionics chapter sits between 2 and 3
      const late = pos < 3 ? Math.min(pos, 2) : pos - 1;
      s.net = ss(2.45, 2.9, pos) * (1 - ss(3.35, 3.65, pos));
      s.boom = Math.exp(-Math.pow((pos - .92) * 3.4, 2)); s.lab = ss(1.30, 1.62, pos) * (1 - ss(3.42, 3.72, late));
      s.gate = ss(3.62, 3.95, late) * (1 - ss(4.42, 4.66, late)); s.fl = s.cfd = ss(2.5, 2.9, late) * (1 - ss(3.34, 3.56, late));
      s.day = ss(1.7, 2, pos) + ss(4.44, 4.78, late); s.veil = ss(4.62, 4.92, late); s.sw = pos < 1.4 || pos > 3.75 ? 3 : pos < 2 ? mix(1.9, -.32, ss(1.5, 1.95, pos)) : pos < 3 ? mix(-.32, -1.65, ss(2.3, 2.8, pos)) : mix(-1.65, 1.9, ss(3.3, 3.72, pos));
    }
    const tall = W / H < .85; if (tall) { s.d *= e ? 1.35 : mix(1.72, 2.0, ss(0, 1, pos)); s.sx = s.sx * .1; s.sy = mix(s.sy, .30, pos > .5 || e ? .9 : .0); }
    run += dt * (3.2 + s.boom * 9);

    // arrival: out of the sunrise, towards the camera
    const a = still || e ? 1 : clamp(time / 2.9), ease = 1 - Math.pow(1 - a, 4), hush = still ? 0 : 1;
    const at = [-46 * (1 - ease), 2.2 * (1 - ease) + Math.sin(time * .8) * .022 * hush, -9 * (1 - ease)];
    const shake = (Math.exp(-Math.pow((time - 2.5) * 2.2, 2)) * (pos < .3 ? .010 : 0) + s.boom * .007) * hush;
    const az = (s.az + tx * 7 + (s.lab > .5 ? Math.sin(time * .22) * 7 * hush : 0)) * Math.PI / 180, el = (s.el + ty * 4) * Math.PI / 180;
    const eye = [s.d * Math.cos(el) * Math.cos(az) + Math.sin(time * 71) * shake, s.d * Math.sin(el) + Math.sin(time * 83) * shake, s.d * Math.cos(el) * Math.sin(az)];
    const F = norm(sub([0, 0, 0], eye)), R = norm(cross(F, [0, 1, 0])), U = cross(R, F);
    const g = 1 / Math.tan((s.fov + s.boom * 5) * Math.PI / 360), asp = W / H, n = .05, far = 200;
    const px0 = g / asp, V = [R[0], U[0], -F[0], 0, R[1], U[1], -F[1], 0, R[2], U[2], -F[2], 0, -dot(R, eye), -dot(U, eye), dot(F, eye), 1];
    const P = [px0, 0, 0, 0, 0, g, 0, 0, -s.sx, -s.sy, -(far + n) / (far - n), -1, 0, 0, -2 * far * n / (far - n), 0], vp = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) vp[c * 4 + r] = P[r] * V[c * 4] + P[4 + r] * V[c * 4 + 1] + P[8 + r] * V[c * 4 + 2] + P[12 + r] * V[c * 4 + 3];
    DAWN.sunD = tall ? SUN_UP[0] : SUN_UP[1]; NIGHT.sunD = tall ? SUN_UP[2] : SUN_UP[3];
    const pal = e ? NIGHT : { ...(s.day < 1 ? blendPal(DAWN, DUSK, s.day) : blendPal(DUSK, DAY, s.day - 1)) };
    const all = {
      ...pal, lab: s.lab, night: e ? 1 : 0, time, vol: 0, cR: R, cU: U, cF: F, eye, lens: [1 / px0, 1 / g], shift: [s.sx, s.sy], alt: s.alt, run, vp, at,
      turn: [s.roll + Math.sin(time * .5) * .035 * hush - (1 - ease) * 1.5, s.pitch + Math.sin(time * .37) * .012 * hush, 0], explode: s.ex * (1 + Math.sin(time * .9) * .035 * hush), sweep: s.sw, cfd: s.cfd, burn: s.burn, seen: 1, logo: 3, boom: s.boom, flow: 1, rush: 0, px: 1.15 / H / g * (small ? 1.3 : 1), amount: 1, path: 0
    };

    // the main light: the sun outside, a softbox in the lab. Shadows follow it
    const lamp = s.lab > .5, KD = lamp ? norm([.30, .88, .36]) : pal.sunD, KC = lamp ? [2.3, 2.4, 2.6].map(x => x * ss(.5, 1, s.lab)) : pal.sunC.map(x => x * (e ? 7 : 2.7) * (1 - ss(0, .5, s.lab)));
    const lr = norm(cross(KD, Math.abs(KD[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), lu = cross(lr, KD), S = 1 / (2.0 + s.ex * .7), D = 1 / 4;
    const lvp = new Float32Array([lr[0] * S, lu[0] * S, -KD[0] * D, 0, lr[1] * S, lu[1] * S, -KD[1] * D, 0, lr[2] * S, lu[2] * S, -KD[2] * D, 0, -dot(lr, at) * S, -dot(lu, at) * S, dot(KD, at) * D, 1]);
    const sd = pal.sunD, sw = dot(F, sd), sunP = [vp[0] * sd[0] + vp[4] * sd[1] + vp[8] * sd[2], vp[1] * sd[0] + vp[5] * sd[1] + vp[9] * sd[2], 0].map(x => x / Math.max(sw, .05));
    const shine = sw < .1 ? 0 : (1 - s.lab) * (1 - ss(1.1, 2.1, Math.max(Math.abs(sunP[0]), Math.abs(sunP[1])))) * ss(.1, .4, sw) * (e ? 1.05 : mix(.72, .80, clamp(s.day))) * (tall ? .55 : 1);
    const tz = all.turn, ca = Math.cos(tz[1]), sa = Math.sin(tz[1]);
    if (!was || was.e !== e) fresh = true;
    Object.assign(all, { frame: frame % 64, keep: fresh ? 0 : Math.exp(-Math.max(dt, .008) * 7.5), slid: run - (was ? was.run : run), altWas: was ? was.alt : s.alt, vpWas: was ? was.vp : vp, keyD: KD, keyC: KC, lvp, envT: 4, shad: 5, hist: 1, sunP, asp,
      tail: [at[0] - 1.46 * ca, at[1] - 1.46 * sa, at[2]], shine, glare: mix(.055, .06, s.lab), bloom: 7, rays: 8, img: 6 });
    was = { e, run, alt: s.alt, vp }; fresh = false; frame++;

    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(vNone);
    bind(1, cloud[0].t); into(cloud[1]); use(pCloud, all); gl.drawArrays(gl.TRIANGLES, 0, 3); cloud.reverse(); bind(1, cloud[0].t);
    if (frame % 2 || frame < 4 || still) { into(env); use(pEnv, all); gl.drawArrays(gl.TRIANGLES, 0, 3); bind(4, env.t); gl.generateMipmap(gl.TEXTURE_2D); } // reflections change slowly
    gl.bindVertexArray(vJet); gl.enable(gl.DEPTH_TEST); into(shadow); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    use(pDark, all, { vp: lvp }); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0); if (s.net > .01) { gl.bindVertexArray(vPart); use(pDark, all, { vp: lvp, sweep: 9, explode: 0 }); gl.drawArrays(gl.TRIANGLES, 0, parts.length / 10); } gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.DEPTH_TEST);
    if (shine > .01) {
      gl.bindVertexArray(vNone); into(mask); use(pMask, all, { img: 1 }); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(vJet); use(pDark, all); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(vNone); into(ray); bind(6, mask.t); use(pRays, all); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindVertexArray(vNone); into(full); gl.clear(gl.DEPTH_BUFFER_BIT);
    use(pCopy, all, { img: 1 }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    if (titleBox && !e && scrollY < H) {
      gl.blendFuncSeparate(gl.ZERO, gl.ONE, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA); const y = titleBox.y - scrollY + (1 - ss(.9, 2.3, time)) * 40;
      use(pTitle, all, { img: 2, a: ss(.9, 2.1, time) * (1 - ss(.35, .8, scrollY / H)), box: [titleBox.x / W * 2 - 1, 1 - (y + titleBox.h) / H * 2, titleBox.w / W * 2, titleBox.h / H * 2] }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const add = () => gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); // alpha carries the headline, so light leaves it alone
    if (!e && s.lab < .5 && s.gate < .5 && s.veil < .5) { // air rushing past
      add(); gl.bindVertexArray(vFlow); use(pFlow, all, { rush: 1, amount: (.10 + s.boom * .9 + ss(.2, .6, pos) * .15) * clamp(1 - s.day) * clamp(1 - s.lab * 2) }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 162, small ? 60 : 120);
    }
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.bindVertexArray(vJet); use(pJet, all); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
    if (s.net > .01) { gl.bindVertexArray(vPart); use(pPart, all, { amount: s.net }); gl.drawArrays(gl.TRIANGLES, 0, parts.length / 10); }
    gl.enable(gl.BLEND); gl.depthMask(false); add();
    if (s.sw < 1.8) { gl.bindVertexArray(vWire); use(pWire, all, { amount: 1 - s.net * .80 }); gl.drawArrays(gl.LINES, 0, lines.length / 9); }
if (s.net > .01) { gl.enable(gl.CULL_FACE); gl.bindVertexArray(vJet); use(pGhost, all, { amount: s.net }); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0); gl.disable(gl.CULL_FACE); }
    if (s.fl > .01) { gl.bindVertexArray(vFlow); use(pFlow, all, { amount: s.fl * .62 }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 162, FLOWS); }
    gl.bindVertexArray(vNone);
    if (s.gate > .01) { use(pGate, all, { amount: s.gate * .8 }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 18, 9); use(pGate, all, { path: 1, amount: s.gate * .6 }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 220); }
    if (s.burn > .02) { use(pFlame, all); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); use(pGlow, all); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    if (s.boom > .02) { gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); use(pCone, all); gl.drawArrays(gl.TRIANGLES, 0, 64 * 14 * 6); }
    gl.depthMask(true); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(vNone);
    // flatten, bloom, then the film pass
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, full.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, full.flat.f); gl.blitFramebuffer(0, 0, full.w, full.h, 0, 0, full.w, full.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    blooms.forEach((b, k) => { bind(6, k ? blooms[k - 1].t : full.flat.t); into(b); use(pDown, all); gl.drawArrays(gl.TRIANGLES, 0, 3); });
    gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, .55); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    for (let k = blooms.length - 2; k >= 0; k--) { bind(6, blooms[k + 1].t); into(blooms[k]); use(pUp, all); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.disable(gl.BLEND); into(null); bind(6, full.flat.t); bind(7, blooms[0].t); bind(8, ray.t); use(pFilm, all); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    veil.style.opacity = e ? 0 : s.veil.toFixed(3);
    if (!ready) { ready = true; performance.mark('scene-first-frame'); root.classList.add('gl'); }
    if (!still || settle-- > 0) ask(); // with reduced motion, a few extra frames clear the grain, then it rests
  }
  const blendPal = (a, b, t) => { const o = {}; for (const k in a) o[k] = a[k].map((v, i) => mix(v, b[k][i], t)); o.sunD = norm(o.sunD); return o; };
  const ask = () => { if (!raf && live && !document.hidden) raf = requestAnimationFrame(draw); };

  const seen = new Set(), io = new IntersectionObserver(es => { es.forEach(e => e.isIntersecting ? seen.add(e.target) : seen.delete(e.target)); live = seen.size > 0; canvas.style.visibility = live ? '' : 'hidden'; ask(); });
  size(); io.observe(flight); io.observe(contact);
  (document.fonts ? Promise.all([document.fonts.load('700 40px "Space Grotesk"'), document.fonts.load('italic 500 40px "Space Grotesk"')]) : Promise.resolve()).then(() => { drawTitle(); ask(); }, () => {});
  addEventListener('resize', ask);
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; } }, { passive: true });
  if (still) addEventListener('scroll', () => { settle = 16; ask(); }, { passive: true });
  document.addEventListener('visibilitychange', ask);
  canvas.addEventListener('webglcontextlost', () => { live = false; root.classList.remove('gl'); root.classList.add('no-gl'); });
})();
