// One continuous flight behind the page. Raw WebGL2, no libraries.
// The aircraft is a stylised shape made in this file, not product geometry.
(() => {
  const root = document.documentElement, canvas = document.getElementById('sky'), veil = document.getElementById('veil');
  const flight = document.getElementById('flight'), contact = document.getElementById('contact'), title = document.querySelector('h1');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) { root.classList.add('no-gl'); return; }

  // ---------- small maths ----------
  const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b), mix = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

  // ---------- shared shader code ----------
  const SKY = `
  uniform vec3 zen,mid,hor,sunC,shade,sunD;uniform float lab,night,time;
  float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
  vec3 air(vec3 d){
    float h=max(d.y,0.);
    vec3 c=mix(hor,mid,smoothstep(0.,.15,h));c=mix(c,zen,smoothstep(.08,.62,h));
    c=mix(c,shade*1.5+hor*.10,smoothstep(-.015,-.30,d.y));   // dark ground far below
    float s=max(dot(d,sunD),0.);
    return c+sunC*(pow(s,8.)*.10+pow(s,64.)*.45)*(1.-night*.8);
  }
  vec3 tone(vec3 c){c=max(c,0.)*.72;c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(1./2.2));}
  `;
  const HEAD = '#version 300 es\nprecision highp float;precision highp sampler3D;\n';
  const QUAD = HEAD + 'out vec2 v;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);v=p;gl_Position=vec4(p,0.,1.);}';

  const CLOUD = HEAD + `in vec2 v;out vec4 o;uniform sampler3D vol;
  uniform vec3 cR,cU,cF,eye;uniform vec2 lens,shift;uniform float alt,run;` + SKY + `
  const float LO=-7.2,HI=-3.1;
  float dens(vec3 p,float fine){
    float h=(p.y-LO)/(HI-LO);
    vec3 q=vec3(p.x+run,p.y*1.25,p.z);
    vec4 a=texture(vol,q*.034),b=texture(vol,q*.125+.3);
    float shape=a.g*.62+a.r*.38;
    float top=mix(.22,1.05,smoothstep(.28,.72,texture(vol,vec3(q.x*.016,.5,q.z*.016)).r));
    float cover=smoothstep(0.,.16,h)*smoothstep(top,top-.42,h);
    float d=shape*cover-.24-(1.-b.g)*.26*(.35+h);
    if(fine>.5)d-=(1.-texture(vol,q*.43).g)*.085;
    return clamp(d*4.6,0.,1.);
  }
  void main(){
    vec3 d=normalize(cF+cR*(v.x-shift.x)*lens.x+cU*(v.y-shift.y)*lens.y);
    vec3 c=air(d);
    float sun=dot(d,sunD);
    c+=sunC*smoothstep(.99955,.9998,sun)*5.*(1.-night)*smoothstep(-.012,.012,d.y);
    if(night>.01){
      vec2 g=vec2(atan(d.z,d.x)*95.,asin(d.y)*110.);vec2 id=floor(g);float r=hash(id);
      vec2 f=fract(g)-.5-(vec2(hash(id+3.),hash(id+7.))-.5)*.7;
      c+=vec3(.85,.92,1.)*step(.93,r)*smoothstep(.09,.0,length(f))*(.35+2.*fract(r*91.))*smoothstep(.0,.25,d.y)*night*(.75+.25*sin(time*2.+r*400.));
    }
    if(lab<.985){
      float e=eye.y+alt,t0,t1;
      if(abs(d.y)<1e-4)d.y=1e-4;
      float a=(LO-e)/d.y,b=(HI-e)/d.y;t0=max(min(a,b),0.);t1=max(a,b);
      if(t1>0.&&t0<150.){
        t1=min(t1,t0+70.);
        const int N=34;float jit=hash(gl_FragCoord.xy),len=t1-t0,t,T=1.;vec3 L=vec3(0.);
        for(int i=0;i<N;i++){
          float k0=(float(i)+jit)/float(N);t=t0+len*k0*mix(k0,1.,.35);float dt=len/float(N)*mix(2.*k0,1.,.35);
          vec3 p=vec3(eye.x,e,eye.z)+d*t;float k=dens(p,1.);
          if(k>.01){
            float s=dens(p+sunD*.75,0.)+dens(p+sunD*1.9,0.)*.8;
            float lit=exp(-s*2.6),h=clamp((p.y-LO)/(HI-LO),0.,1.);
            float fwd=.75+1.6*pow(max(sun,0.),7.);
            vec3 q=shade*(.25+.95*h)+sunC*lit*fwd*(.30+.70*h)*.8;
            q=mix(air(normalize(vec3(d.x,.015,d.z))),q,exp(-t*.014));
            float A=1.-exp(-k*dt*2.3);L+=T*A*q;T*=1.-A;if(T<.02)break;
          }
        }
        c=c*T+L;
      }
      if(d.y<0.){c=mix(c,air(vec3(d.x,.012,d.z)),smoothstep(-.055,.0,d.y)*.9);}
    }
    // the lab: a dark room with a faint pool of light
    vec3 room=vec3(.0055,.0065,.0085)+vec3(.030,.034,.042)*exp(-dot(v-shift,v-shift)*1.4);
    c=mix(c,room,lab);
    o=vec4(tone(c),1.);
  }`;
  const COPY = HEAD + `in vec2 v;out vec4 o;uniform sampler2D img;uniform float time;
  void main(){vec2 p=v*.5+.5,h=.9/vec2(textureSize(img,0));   // small blur hides the ray-march grain
    vec3 c=texture(img,p).rgb*.28+(texture(img,p+h*vec2(1.,.4)).rgb+texture(img,p+h*vec2(-1.,-.4)).rgb+texture(img,p+h*vec2(-.4,1.)).rgb+texture(img,p+h*vec2(.4,-1.)).rgb)*.18;
    float g=fract(sin(dot(gl_FragCoord.xy+fract(time)*91.,vec2(12.9898,78.233)))*43758.5453);
    o=vec4(c+(g-.5)*.022,1.);}`;
  const TITLE_V = HEAD + 'uniform vec4 box;out vec2 v;void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1);v=vec2(q.x,1.-q.y);gl_Position=vec4(box.xy+q*box.zw,0.,1.);}';
  const TITLE_F = HEAD + 'in vec2 v;out vec4 o;uniform sampler2D img;uniform float a;void main(){float k=texture(img,v).a;o=vec4(vec3(1.),k*a);}';

  const POSE = `uniform mat4 vp;uniform vec3 at;uniform vec3 turn;uniform float explode;
  mat3 body(){float a=turn.x,b=turn.y,c=turn.z;
    mat3 r=mat3(1,0,0,0,cos(a),sin(a),0,-sin(a),cos(a)),p=mat3(cos(b),sin(b),0,-sin(b),cos(b),0,0,0,1),y=mat3(cos(c),0,-sin(c),0,1,0,sin(c),0,cos(c));return y*p*r;}`;
  const JET_V = HEAD + `layout(location=0)in vec3 p;layout(location=1)in vec3 n;layout(location=2)in vec3 off;out vec3 q,w,N;` + POSE + `
  void main(){q=p;mat3 m=body();w=m*(p+off*explode)+at;N=m*n;gl_Position=vp*vec4(w,1.);}`;
  const JET_F = HEAD + `in vec3 q,w,N;out vec4 o;uniform vec3 eye;uniform sampler3D vol;uniform sampler2D logo;uniform float sweep,cfd,run,burn,seen;` + SKY + `
  vec3 env(vec3 d){
    vec3 c=air(vec3(d.x,abs(d.y),d.z));
    if(d.y<.12){float k=texture(vol,vec3(d.xz*1.1+vec2(run*.03,0.),.3)).g;
      vec3 deck=mix(shade*.8,shade+sunC*.62,smoothstep(.25,.8,k));c=mix(c,deck,smoothstep(.12,-.18,d.y));}
    // softboxes for the lab
    float a=smoothstep(.55,.72,d.y)*smoothstep(.62,.25,abs(d.z)),b=smoothstep(.78,.86,d.z)*smoothstep(.5,.2,abs(d.y-.15)),r=smoothstep(.80,.88,-d.z)*smoothstep(.4,.1,abs(d.y-.25));
    vec3 s=vec3(.012,.014,.018)+vec3(1.,1.02,1.08)*a*1.5+vec3(.7,.82,1.)*b*1.3+vec3(1.,.90,.78)*r*1.1;
    return mix(c,s,lab);
  }
  vec3 heat(float x){x=clamp(x,0.,1.);return clamp(vec3(1.5)-abs(4.*x-vec3(3.,2.,1.)),0.,1.);}
  void main(){
    float cut=q.x-sweep+(texture(vol,q*1.7).r-.5)*.10;
    if(cut>0.)discard;
    vec3 n=normalize(N),V=normalize(eye-w);if(!gl_FrontFacing)n=-n;
    float nv=max(dot(n,V),0.),nl=max(dot(n,sunD),0.),fr=.045+.955*pow(1.-nv,5.);
    vec3 R=reflect(-V,n);
    // satin black: a sharp and a soft reflection
    vec3 c=env(R)*fr*.95+env(normalize(R+n*.9))*.030;
    vec3 H=normalize(V+sunD);float nh=max(dot(n,H),0.);
    c+=sunC*nl*(pow(nh,90.)*1.5+pow(nh,14.)*.10+.030)*(1.-lab);
    c+=mix(shade,vec3(.1),lab)*.030;
    // panel joints
    vec2 g=abs(fract(vec2(q.x*2.6+.21,q.x*1.3+abs(q.z)*2.1))-.5);
    float line=smoothstep(.0045,.0015,.5-g.x)*.8;
    c*=1.-.65*line;
    // name on the flank
    vec2 u=vec2((q.x*sign(q.z)+(q.z>0.?-.34:.88))/.54,(q.y+.020)/.108+.5);
    float ink=texture(logo,vec2(u.x,1.-u.y)).a;
    if(abs(q.z)<.24&&abs(normalize(N).y)<.96&&u.x>0.&&u.x<1.&&u.y>0.&&u.y<1.)c=mix(c,vec3(.82)*(.25+.75*max(nl,lab*.7))+sunC*.10,ink*.92*(1.-cfd));
    // simulated surface pressure
    float cp=.34+1.15*dot(normalize(N),vec3(.95,-.34,0.))+.20*smoothstep(.45,-.3,q.x)*step(0.,N.y)-.12+(texture(vol,q*.9).r-.5)*.25;
    vec3 hot=heat(cp)*(.22+.55*nv);hot*=1.-.35*smoothstep(.44,.5,abs(fract(cp*11.)-.5));
    c=mix(c,hot+env(R)*fr*.4,cfd);
    // heat only on the inside of the exhaust, brighter further in
    float inner=smoothstep(.134,.120,length(vec2(q.z/1.12,q.y/.94)))*step(q.x,-1.);
    c=mix(c,vec3(1.,.50,.24)*burn*(.10+1.5*smoothstep(-1.34,-1.08,q.x)),inner*min(burn,1.));
    c+=vec3(.65,.85,1.)*smoothstep(.016,.0,-cut)*2.2*step(sweep,1.7);
    o=vec4(tone(c),seen);
  }`;
  const WIRE_F = HEAD + `in vec3 q,w,N;out vec4 o;uniform float sweep,amount;
  void main(){float k=smoothstep(-.05,.10,q.x-sweep);o=vec4(vec3(.72,.86,1.)*k*amount*.55,1.);}`;

  const FLAME_V = HEAD + `out vec2 v;uniform vec3 eye;uniform float burn;` + POSE + `
  void main(){vec2 k=vec2(gl_VertexID>>1,(gl_VertexID&1)*2-1);v=k;mat3 m=body();
    vec3 a=m*(vec3(-1.33-k.x*(1.1+burn*1.5),0.,0.)+vec3(-.6,0.,0.)*explode)+at,d=m*vec3(-1.,0.,0.),s=normalize(cross(d,eye-a));
    gl_Position=vp*vec4(a+s*k.y*mix(.24,.34,k.x),1.);}`;
  const FLAME_F = HEAD + `in vec2 v;out vec4 o;uniform float burn,time;
  void main(){float x=v.x,y=abs(v.y),w=mix(.42,.10,pow(x,.6));
    float core=exp(-pow(y/w,2.)*2.2)*pow(1.-x,1.7),glow=exp(-y*y*7.)*pow(1.-x,2.6);
    float dia=pow(.5+.5*cos(x*44.-.6),5.)*exp(-pow(y/(w*.62),2.)*2.)*exp(-x*3.4);
    float f=.90+.10*sin(time*61.)*sin(time*37.+x*9.);
    vec3 c=vec3(1.,.52,.22)*glow*.55+vec3(.55,.62,1.)*core*.75+vec3(1.,.86,.70)*dia*1.5+vec3(1.,.9,.8)*exp(-x*22.)*exp(-y*y*30.)*2.;
    o=vec4(c*burn*f*smoothstep(1.,.75,y),1.);}`;

  const GLOW_V = HEAD + `out vec2 v;uniform vec3 cR,cU;` + POSE + `
  void main(){v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec3 c=body()*vec3(-1.42,0.,0.)+at;gl_Position=vp*vec4(c+(cR*v.x+cU*v.y)*.62,1.);}`;
  const GLOW_F = HEAD + `in vec2 v;out vec4 o;uniform float burn;void main(){float r=length(v);o=vec4((vec3(1.,.62,.38)*exp(-r*r*16.)*.75+vec3(.62,.50,.95)*exp(-r*r*5.)*.16)*burn*smoothstep(1.,.6,r),1.);}`;

  // wiring: every piece is a ribbon that faces the camera, with pulses running along it
  const NET_V = HEAD + `layout(location=0)in vec3 a;layout(location=1)in vec3 b;layout(location=2)in vec4 k;out vec3 v;uniform vec3 eye;uniform float px;` + POSE + `
  void main(){mat3 m=body();vec3 A=m*a+at,B=m*b+at,p=k.y>.5?B:A;vec3 s=normalize(cross(B-A,eye-p));
    gl_Position=vp*vec4(p+s*k.x*px*length(eye-p)*4.5,1.);v=vec3(k.x,k.z,k.w);}`;
  const NET_F = HEAD + `in vec3 v;out vec4 o;uniform float amount,time;
  void main(){float y=abs(v.x),line=smoothstep(.34,.18,y),halo=exp(-y*y*6.)*.30;
    float f=fract(v.y*1.1-time*.55+v.z*.37),pulse=v.z<0.?0.:smoothstep(.80,.97,f)*smoothstep(1.,.985,f);
    vec3 c=vec3(.16,.62,1.)*(line*.75+halo)*(v.z<0.?1.5:.7)+vec3(1.,.82,.52)*pulse*(line*2.6+halo*4.);
    o=vec4(c*amount,1.);}`;

  const CONE_V = HEAD + `out vec3 q;out vec2 v;uniform float boom;` + POSE + `
  void main(){int s=gl_VertexID/6,c=gl_VertexID%6;vec2 k=vec2(c==1||c==2||c==4,c==2||c==4||c==5);int ring=s%14,seg=s/14;
    float a=(float(seg)+k.y)/64.*6.28319,x=(float(ring)+k.x)/14.;v=vec2(x,a);
    float r=.19+x*(1.05+.25*boom);q=vec3(-.02-x*.80,cos(a)*r,sin(a)*r);gl_Position=vp*vec4(body()*q+at,1.);}`;
  const CONE_F = HEAD + `in vec3 q;in vec2 v;out vec4 o;uniform sampler3D vol;uniform float boom,run;uniform vec3 eye;` + SKY + `
  void main(){float n=texture(vol,vec3(q.x*.8+run*.05,q.y*.55,q.z*.55)).g*.6+texture(vol,vec3(q.x*2.+run*.16,q.yz*1.5)).r*.5;
    vec3 g=normalize(cross(dFdx(q),dFdy(q)));float face=abs(dot(g,normalize(eye-q)));
    float a=smoothstep(0.,.12,v.x)*pow(1.-v.x,1.6)*smoothstep(.20,.70,n)*smoothstep(.0,.55,face)*boom;
    vec3 c=hor*.45+sunC*(.45+.35*q.y);o=vec4(tone(c*1.25),a*.85);}`;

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
  const FLOW_F = HEAD + `in vec2 v;in float hit;out vec4 o;uniform float amount,rush;
  void main(){vec3 c=rush>.5?vec3(1.,.93,.86)*.5:mix(vec3(.10,.30,.75),vec3(1.,.62,.25),hit)*(.35+hit);o=vec4(c*v.x*amount,1.);}`;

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
  const GATE_F = HEAD + 'in float a;out vec4 o;uniform float amount;void main(){o=vec4(vec3(1.)*a*amount*.9,1.);}';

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
    [gl.FLOAT_MAT4]: (l, v) => gl.uniformMatrix4fv(l, false, v), [gl.INT]: (l, v) => gl.uniform1i(l, v), [gl.SAMPLER_2D]: (l, v) => gl.uniform1i(l, v), [gl.SAMPLER_3D]: (l, v) => gl.uniform1i(l, v)
  };
  function use(pr, vals, more) {
    gl.useProgram(pr.P);
    for (const k in pr.u) { const v = more && k in more ? more[k] : vals[k]; if (v !== undefined) setters[pr.u[k][1]](pr.u[k][0], v); }
  }
  performance.mark('scene-start');
  const pCloud = program(QUAD, CLOUD), pCopy = program(QUAD, COPY), pTitle = program(TITLE_V, TITLE_F), pJet = program(JET_V, JET_F), pWire = program(JET_V, WIRE_F),
    pFlame = program(FLAME_V, FLAME_F), pCone = program(CONE_V, CONE_F), pFlow = program(FLOW_V, FLOW_F), pGate = program(GATE_V, GATE_F), pGlow = program(GLOW_V, GLOW_F), pNet = program(NET_V, NET_F);
  if (![pCloud, pCopy, pTitle, pJet, pWire, pFlame, pCone, pFlow, pGate, pGlow, pNet].every(Boolean)) { root.classList.add('no-gl'); return; }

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
  const small = Math.min(innerWidth, innerHeight) < 600, FLOWS = small ? 260 : 560, seeds = [];
  for (let i = 0; i < FLOWS; i++) {
    const a = Math.random() * 6.283, r = .05 + Math.pow(Math.random(), .8) * 1.0;
    if (i % 2) seeds.push((Math.random() - .5) * .34, (Math.random() - .5) * 2.5, Math.random(), Math.random());
    else seeds.push(Math.sin(a) * r * .75, Math.cos(a) * r * 1.2, Math.random(), Math.random());
  }
  const vFlow = vao(seeds, 4, [[0, 4, 0, 1]]);

  // a schematic of avionics: boxes, harness, sensors. Illustration only.
  const net = [];
  function wire(points, id) {
    let len = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1], l = Math.hypot(...sub(b, a));
      for (const [s, e] of [[-1, 0], [1, 0], [-1, 1], [-1, 1], [1, 0], [1, 1]]) net.push(...a, ...b, s, e, len + l * e, id);
      len += l;
    }
  }
  const boxAt = (x, y, z, w, h, d) => {
    for (const j of [-1, 1]) wire([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([i, k]) => [x + i * w, y + j * h, z + k * d]), -1);
    for (const [i, k] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) wire([[x + i * w, y - h, z + k * d], [x + i * w, y + h, z + k * d]], -1);
    for (let n = -2; n < 3; n++) wire([[x + n * w * .36, y + h, z - d * .7], [x + n * w * .36, y + h, z + d * .7]], -1);
  };
  boxAt(.82, 0, 0, .085, .035, .06); boxAt(.44, 0, 0, .13, .05, .085); boxAt(.02, .02, 0, .15, .06, .095); boxAt(-.50, 0, 0, .10, .045, .08);
  let id = 1;
  for (const z of [-.05, 0, .05]) {
    wire([[1.42, -.01, z * .2], [1.12, 0, z], [.905, 0, z]], id++); wire([[.735, 0, z], [.57, 0, z]], id++); wire([[.31, 0, z], [.17, 0, z]], id++);
    wire([[-.13, 0, z], [-.40, 0, z]], id++); wire([[-.60, 0, z], [-.95, 0, z * 1.3], [-1.18, 0, z * 1.6]], id++);
  }
  for (const s of [1, -1]) for (let n = 0; n < 4; n++) {
    const x = .10 - n * .055, z = .24 + n * .17;
    wire([[x, 0, .10 * s], [x, -.04, .17 * s], [x - .30 - n * .09, -.055, z * s], [-.66 - n * .035, -.06, (z + .06) * s]], id++);
    if (n < 2) wire([[-.60, 0, (.03 + n * .03) * s], [-.92, -.01, (.10 + n * .03) * s], [-1.16 - n * .05, -.02, (.28 + n * .12) * s]], id++);
  }
  for (let n = 0; n < 3; n++) wire([[-.60, .03, 0], [-.86 - n * .05, .10, 0], [-1.12 - n * .035, .34 + n * .14, 0], [-1.24 - n * .02, .36 + n * .14, 0]], id++);
  wire([[.02, .08, 0], [.02, .235, 0]], id++); wire([[.44, .05, 0], [.24, .12, 0], [.06, .235, 0]], id++);
  for (const [x, y, z] of [[1.42, -.01, 0], [.02, .235, 0], [-.765, -.06, .81], [-.765, -.06, -.81], [-1.28, .64, 0], [-1.21, -.02, .40], [-1.21, -.02, -.40]]) { const r = .028; wire([[x - r, y, z], [x, y + r, z], [x + r, y, z], [x, y - r, z], [x - r, y, z]], -1); wire([[x, y, z - r], [x, y + r, z], [x, y, z + r], [x, y - r, z], [x, y, z - r]], -1); }
  const vNet = vao(net, 10, [[0, 3, 0], [1, 3, 3], [2, 4, 6]]);

  // ---------- textures ----------
  const NV = 48;
  (function volume() {
    const out = new Uint8Array(NV ** 3 * 4), lat = n => Float32Array.from({ length: n ** 3 }, Math.random);
    const val = (g, n, x, y, z) => {
      const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), s = t => t * t * (3 - 2 * t), fx = s(x - X), fy = s(y - Y), fz = s(z - Z);
      const at = (i, j, k) => g[((X + i) % n) + ((Y + j) % n) * n + ((Z + k) % n) * n * n];
      return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), fx), mix(at(0, 1, 0), at(1, 1, 0), fx), fy), mix(mix(at(0, 0, 1), at(1, 0, 1), fx), mix(at(0, 1, 1), at(1, 1, 1), fx), fy), fz);
    };
    const cells = n => ({ n, p: Float32Array.from({ length: n ** 3 * 3 }, Math.random) });
    const worley = (c, x, y, z) => {
      const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), n = c.n; let m = 9;
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
        const o = (((X + i + n) % n) + ((Y + j + n) % n) * n + ((Z + k + n) % n) * n * n) * 3;
        const a = X + i + c.p[o] - x, b = Y + j + c.p[o + 1] - y, d = Z + k + c.p[o + 2] - z, q = a * a + b * b + d * d; if (q < m) m = q;
      }
      return Math.max(1 - Math.sqrt(m), 0);
    };
    const g4 = lat(4), g8 = lat(8), g16 = lat(16), c4 = cells(4), c9 = cells(8);
    for (let z = 0, i = 0; z < NV; z++) for (let y = 0; y < NV; y++) for (let x = 0; x < NV; x++, i += 4) {
      const a = x / NV, b = y / NV, c = z / NV;
      out[i] = 255 * (val(g4, 4, a * 4, b * 4, c * 4) * .55 + val(g8, 8, a * 8, b * 8, c * 8) * .3 + val(g16, 16, a * 16, b * 16, c * 16) * .15);
      out[i + 1] = 255 * clamp((worley(c4, a * 4, b * 4, c * 4) * .66 + worley(c9, a * 8, b * 8, c * 8) * .34) * 1.35);
      out[i + 3] = 255;
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, NV, NV, NV, 0, gl.RGBA, gl.UNSIGNED_BYTE, out); gl.generateMipmap(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  })();
  function flat(unit) {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    for (const [k, x] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    return t;
  }
  const tBack = flat(1), tTitle = flat(2), tLogo = flat(3), fbo = gl.createFramebuffer();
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
  const DAWN = { zen: [.012, .030, .125], mid: [.115, .105, .27], hor: [1.08, .34, .13], sunC: [1.70, .68, .30], shade: [.055, .050, .135], sunD: norm([-.66, -.008, -.75]) };
  const DAY = { zen: [.018, .085, .33], mid: [.10, .28, .66], hor: [.60, .78, 1.0], sunC: [1.55, 1.38, 1.15], shade: [.16, .25, .44], sunD: norm([.35, .55, -.60]) };
  const DUSK = { zen: [.003, .010, .050], mid: [.014, .050, .19], hor: [.085, .19, .46], sunC: [.42, .60, 1.05], shade: [.006, .018, .065], sunD: norm([.62, .20, -.55]) };
  const NIGHT = { zen: [.0025, .004, .011], mid: [.008, .014, .036], hor: [.045, .075, .16], sunC: [.20, .27, .42], shade: [.010, .014, .030], sunD: norm([.5, .35, -.75]) };
  //        az    el   dist  x     y    fov roll  pitch lab night explode sweep cfd flow gate boom alt burn veil text-light
  const K = [
    { az: 38, el: 5, d: 4.7, sx: .06, sy: -.26, fov: 34, roll: -.16, pitch: .05, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 0, burn: .55, day: 0, veil: 0 },
    { az: 112, el: 2, d: 4.6, sx: .10, sy: .16, fov: 40, roll: .06, pitch: .10, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 1, alt: 0, burn: 1.2, day: 0, veil: 0 },
    { az: 52, el: 27, d: 7.2, sx: .36, sy: .04, fov: 32, roll: 0, pitch: 0, lab: 1, ex: 1, sw: -.32, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 0, burn: 0, day: 0, veil: 0 },
    { az: 66, el: 31, d: 5.4, sx: .34, sy: .02, fov: 32, roll: .10, pitch: 0, lab: 1, ex: 0, sw: -1.65, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 0, burn: 0, day: 1, veil: 0 },
    { az: 58, el: 19, d: 5.9, sx: .36, sy: .02, fov: 32, roll: 0, pitch: .04, lab: 1, ex: 0, sw: 3, cfd: 1, fl: 1, gate: 0, boom: 0, alt: 0, burn: 0, day: 1, veil: 0 },
    { az: 194, el: 15, d: 4.9, sx: .24, sy: -.10, fov: 46, roll: .42, pitch: .03, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 1, boom: 0, alt: 0, burn: .8, day: 1, veil: 0 },
    { az: 170, el: 22, d: 5.4, sx: 0, sy: .0, fov: 50, roll: 0, pitch: -.34, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 0, alt: -5.6, burn: .5, day: 1, veil: 1 }
  ];
  const LAST = { az: 146, el: -8, d: 6.8, sx: .30, sy: .50, fov: 40, roll: -.22, pitch: .16, lab: 0, ex: 0, sw: 3, cfd: 0, fl: 0, gate: 0, boom: 0, alt: 2.5, burn: 1.1, day: 0, veil: 0 };
  const blend = (a, b, t) => { const o = {}; for (const k in a) o[k] = mix(a[k], b[k], t); return o; };

  // ---------- frame ----------
  let W = 0, H = 0, dpr = 1, bw = 0, bh = 0, soft = small ? .5 : .5, slow = 0, last = 0, t0 = 0, raf = 0, pos = null, end = 0, mx = 0, my = 0, tx = 0, ty = 0, run = 0, live = true, ready = false;
  function size() {
    dpr = Math.min(devicePixelRatio || 1, 1.5); W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr; back(); drawTitle();
  }
  function back() {
    bw = Math.max(Math.round(W * soft), 2); bh = Math.max(Math.round(H * soft), 2);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tBack); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tBack, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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
    slow = gap > 30 && gap < 400 ? slow + 1 : Math.max(slow - 1, 0);
    if (slow > 24 && soft > .3) { soft = Math.max(soft * .8, .3); slow = 0; back(); }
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
    const pal = e ? NIGHT : { ...(s.day < 1 ? blendPal(DAWN, DUSK, s.day) : blendPal(DUSK, DAY, s.day - 1)) };
    const all = {
      ...pal, lab: s.lab, night: e ? 1 : 0, time, vol: 0, cR: R, cU: U, cF: F, eye, lens: [1 / px0, 1 / g], shift: [s.sx, s.sy], alt: s.alt, run, vp, at,
      turn: [s.roll + Math.sin(time * .5) * .035 * hush - (1 - ease) * 1.5, s.pitch + Math.sin(time * .37) * .012 * hush, 0], explode: s.ex * (1 + Math.sin(time * .9) * .035 * hush), sweep: s.sw, cfd: s.cfd, burn: s.burn, seen: 1, logo: 3, boom: s.boom, flow: 1, rush: 0, px: 1.15 / H / g * (small ? 1.3 : 1), amount: 1, path: 0
    };

    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(vNone);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, bw, bh); use(pCloud, all); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.DEPTH_BUFFER_BIT);
    use(pCopy, all, { img: 1 }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    if (titleBox && !e && scrollY < H) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); const y = titleBox.y - scrollY + (1 - ss(.9, 2.3, time)) * 40;
      use(pTitle, all, { img: 2, a: ss(.9, 2.1, time) * (1 - ss(.35, .8, scrollY / H)), box: [titleBox.x / W * 2 - 1, 1 - (y + titleBox.h) / H * 2, titleBox.w / W * 2, titleBox.h / H * 2] }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const add = () => gl.blendFunc(gl.ONE, gl.ONE);
    if (!e && s.lab < .5 && s.gate < .5 && s.veil < .5) { // air rushing past
      add(); gl.bindVertexArray(vFlow); use(pFlow, all, { rush: 1, amount: (.10 + s.boom * .9 + ss(.2, .6, pos) * .15) * clamp(1 - s.day) * clamp(1 - s.lab * 2) }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 162, small ? 60 : 120);
    }
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.bindVertexArray(vJet); use(pJet, all); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
    gl.enable(gl.BLEND); gl.depthMask(false); add();
    if (s.sw < 1.8) { gl.bindVertexArray(vWire); use(pWire, all, { amount: 1 - s.net * .62 }); gl.drawArrays(gl.LINES, 0, lines.length / 9); }
    if (s.net > .01) { gl.bindVertexArray(vNet); use(pNet, all, { amount: s.net }); gl.drawArrays(gl.TRIANGLES, 0, net.length / 10); }
    if (s.fl > .01) { gl.bindVertexArray(vFlow); use(pFlow, all, { amount: s.fl * .62 }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 162, FLOWS); }
    gl.bindVertexArray(vNone);
    if (s.gate > .01) { use(pGate, all, { amount: s.gate * .8 }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 18, 9); use(pGate, all, { path: 1, amount: s.gate * .6 }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 220); }
    if (s.burn > .02) { use(pFlame, all); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); use(pGlow, all); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    if (s.boom > .02) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); use(pCone, all); gl.drawArrays(gl.TRIANGLES, 0, 64 * 14 * 6); }
    gl.depthMask(true); gl.bindVertexArray(null);
    veil.style.opacity = e ? 0 : s.veil.toFixed(3);
    if (!ready) { ready = true; performance.mark('scene-first-frame'); root.classList.add('gl'); }
    if (!still) ask();
  }
  const blendPal = (a, b, t) => { const o = {}; for (const k in a) o[k] = a[k].map((v, i) => mix(v, b[k][i], t)); o.sunD = norm(o.sunD); return o; };
  const ask = () => { if (!raf && live && !document.hidden) raf = requestAnimationFrame(draw); };

  const seen = new Set(), io = new IntersectionObserver(es => { es.forEach(e => e.isIntersecting ? seen.add(e.target) : seen.delete(e.target)); live = seen.size > 0; canvas.style.visibility = live ? '' : 'hidden'; ask(); });
  size(); io.observe(flight); io.observe(contact);
  (document.fonts ? Promise.all([document.fonts.load('700 40px "Space Grotesk"'), document.fonts.load('italic 500 40px "Space Grotesk"')]) : Promise.resolve()).then(() => { drawTitle(); ask(); }, () => {});
  addEventListener('resize', ask);
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; } }, { passive: true });
  if (still) addEventListener('scroll', ask, { passive: true });
  document.addEventListener('visibilitychange', ask);
  canvas.addEventListener('webglcontextlost', () => { live = false; root.classList.remove('gl'); root.classList.add('no-gl'); });
})();
