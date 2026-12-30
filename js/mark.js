// Closing logo: points gather into the mark on scroll and part around the pointer. Falls back to the <img>.
(() => {
  const box = document.getElementById('mark'), img = box.querySelector('img'), canvas = box.querySelector('canvas');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const gl = canvas.getContext('webgl', { antialias: false });
  if (!gl) return;
  const VS = `attribute vec4 a;uniform vec2 res,m;uniform vec4 rect;uniform float open,t,push,size;varying float o;
  void main(){
    vec2 p=rect.xy+a.xy*rect.zw;
    float k=smoothstep(a.z*.45,a.z*.45+.55,open);
    vec2 far=vec2(a.w-.5,fract(a.w*37.7)-.5)*vec2(res.x*1.1,res.y*1.3)+vec2(sin(t*.4+a.w*40.),cos(t*.3+a.z*40.))*14.;
    p=mix(res*.5+far,p,k);
    vec2 d=p-m;float l=length(d)+.001,r=res.x*.075;
    p+=d/l*exp(-l*l/(r*r))*r*.75*push*(.5+a.w);
    o=mix(.25,1.,k);
    gl_Position=vec4(p/res*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);gl_PointSize=size*mix(.7,1.,k);
  }`;
  const FS = 'precision mediump float;varying float o;void main(){gl_FragColor=vec4(o);}';
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const P = gl.createProgram();
  gl.attachShader(P, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(P, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(P);
  if (!gl.getProgramParameter(P, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(P)); return; }
  gl.useProgram(P);
  const U = {}; ['res', 'm', 'rect', 'open', 't', 'push', 'size'].forEach(k => U[k] = gl.getUniformLocation(P, k));
  let count = 0, cols = 0, open = 0, push = 0, want = 0, mx = -1e4, my = -1e4, seen = false, raf = 0, last = 0;
  function sample() {
    cols = innerWidth < 700 ? 340 : 620;
    const rows = Math.round(cols * 260 / 1301), c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = cols; c.height = rows; x.drawImage(img, 0, 0, cols, rows);
    const px = x.getImageData(0, 0, cols, rows).data, out = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) if (px[(j * cols + i) * 4 + 3] > 120) out.push((i + .5) / cols, (j + .5) / rows, Math.random(), Math.random());
    count = out.length / 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(P, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0);
  }
  function draw(now) {
    raf = 0;
    const dt = Math.min((now - last) / 1000, .1); last = now;
    const d = Math.min(devicePixelRatio || 1, 2), w = box.clientWidth, h = box.clientHeight;
    if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
    gl.viewport(0, 0, canvas.width, canvas.height);
    const top = box.getBoundingClientRect().top;
    const goal = Math.min(Math.max((innerHeight - top) / (h * .95), 0), 1);
    open += (goal - open) * (1 - Math.exp(-dt * 4.5)); push += (want - push) * (1 - Math.exp(-dt * 5));
    gl.uniform2f(U.res, w, h); gl.uniform2f(U.m, mx, my); gl.uniform4f(U.rect, img.offsetLeft, img.offsetTop, img.offsetWidth, img.offsetHeight);
    gl.uniform1f(U.open, open); gl.uniform1f(U.t, now / 1000); gl.uniform1f(U.push, push);
    gl.uniform1f(U.size, Math.ceil(img.offsetWidth / cols * d)); // no gaps once settled
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.POINTS, 0, count);
    box.classList.add('gl-on');
    box.classList.toggle('settled', open > .998 && push < .01); // crisp vector once the points are home
    kick();
  }
  const kick = () => { if (!raf && seen && !document.hidden) raf = requestAnimationFrame(draw); };
  img.decode().then(() => {
    sample();
    new IntersectionObserver(([e]) => { seen = e.isIntersecting; kick(); }).observe(box);
    document.addEventListener('visibilitychange', kick);
    box.addEventListener('pointermove', e => { const b = box.getBoundingClientRect(); mx = e.clientX - b.left; my = e.clientY - b.top; want = 1; });
    box.addEventListener('pointerleave', () => { want = 0; });
    canvas.addEventListener('webglcontextlost', () => { seen = false; box.classList.remove('gl-on'); });
  }, () => {});
})();
