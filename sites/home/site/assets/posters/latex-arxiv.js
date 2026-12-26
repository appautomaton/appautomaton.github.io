// latex-arxiv-SKILL. The last line of a real review paper and the first page of its
// references, printed letterpress on one folded sheet and seen through a loupe. Every
// citation is tied to its source by a thread that grows out of its closing bracket.
//
// latex-arxiv.bin holds the glyph outlines and positions of the typeset PDF, pages 9 and 10
// of example/v0.5-sqlite-multi-SKILLs/video-world-simulators-3d4d-review/main.pdf. It keeps
// only the glyphs that this camera can see.

export const type = {
  family: 'Zodiak',
  weight: 400,
  size: .8,
  spacing: '-0.025em',
  ink: {day: '#0b0b0c', night: '#f6f6f4'},
}

// The sheet is measured in printer's points. a runs along the last line of the paper from
// its first citation, b runs up the page, and the fold is at a = FOLD. The left page bends
// down into the fold and the right page, which carries the references, rises out of it.
const FOLD = 98, BEND = 36, DIP = .55, RISE = .984, FALL = .42, SPREAD = 230
const TRIM = 30, LINE = 260.1, SOURCE = 628
const EYE = [-10.04, -10.22, 26.78], AIM = [24.09, -.33, 0], ROLL = .955, ZOOM = 344, MARGIN = 1.2

const HEAD = '#version 300 es\nprecision highp float;precision highp int;\n'

const SHEET = `
const float FOLD=${FOLD}., BEND=${BEND}., RISE=${RISE}, FALL=${FALL}, SPREAD=${SPREAD}.;
const float R1=BEND/${DIP}, R2=SPREAD/(RISE-FALL);
const vec2 GUTTER=vec2(FOLD-BEND+R1*${Math.sin(DIP)}, R1*(${Math.cos(DIP)}-1.));
float slope(float a){ return a<FOLD ? -max(a-FOLD+BEND,0.)/R1 : RISE-min(a-FOLD,SPREAD)/R2; }
vec3 sheet(vec2 s){
  float t=slope(s.x);
  if(s.x<FOLD) return vec3(min(s.x,FOLD-BEND)-R1*sin(t), s.y, R1*(cos(t)-1.));
  vec2 q=GUTTER+R2*vec2(sin(RISE)-sin(t),cos(t)-cos(RISE))+max(s.x-FOLD-SPREAD,0.)*vec2(cos(t),sin(t));
  return vec3(q.x,s.y,q.y);
}
float ground(float x){
  if(x<GUTTER.x) return R1*(sqrt(1.-pow(clamp((x-FOLD+BEND)/R1,0.,1.),2.))-1.);
  float s=max(sin(RISE)-(x-GUTTER.x)/R2,sin(FALL));
  return GUTTER.y+R2*(sqrt(1.-s*s)-cos(RISE))+max(x-GUTTER.x-R2*(sin(RISE)-sin(FALL)),0.)*tan(FALL);
}`

const COMMON = `
uniform float night;
vec3 tone(vec3 x){ return mix(x,.78+.22*tanh((x-.78)/.22),step(.78,x)); }
vec3 srgb(vec3 c){ c=max(c,0.); return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }`

// The plane of focus is tilted so that the citations and their sources are both sharp.
const FOCUS = `
uniform vec4 focus; uniform vec2 blur;
float lens(vec3 w, float depth){ return min(blur.x*abs(dot(w,focus.xyz)-focus.w)/depth,blur.y); }`

const FULL = HEAD + 'out vec2 uv;void main(){vec2 p=vec2(gl_VertexID&1,gl_VertexID>>1)*2.;uv=p;gl_Position=vec4(p*2.-1.,0,1);}'
const FILL = HEAD + 'out vec4 o;uniform vec2 c;void main(){o=vec4(c,0,1);}'
const COPY = HEAD + 'in vec2 uv;out vec4 o;uniform sampler2D t;uniform float k;void main(){o=texture(t,uv)*k;}'

const GLYPH = HEAD + SHEET + `
layout(location=0) in vec2 p; layout(location=1) in vec3 at; uniform mat4 rest; uniform vec2 jitter;
void main(){ gl_Position=rest*vec4(sheet(at.xy+p*at.z),1); gl_Position.xy+=jitter*gl_Position.w; }`

const PAGE = HEAD + SHEET + `
layout(location=0) in vec2 s; uniform mat4 view, rest;
out vec2 v_s; out vec3 v_w; out vec4 v_r;
void main(){ v_s=s; v_w=sheet(s); v_r=rest*vec4(v_w,1); gl_Position=view*vec4(v_w,1); }`

// Blurring the inked type with three widths, measured on the sheet, gives the steep wall of
// the impression, its rounded lip and the soft sag of the cotton around each word.
const BITE = HEAD + `
in vec2 v_s; in vec3 v_w; in vec4 v_r; out vec4 o; uniform sampler2D ink; uniform vec2 size;
void main(){
  vec2 uv=v_r.xy/v_r.w*.5+.5, g=vec2(0); float h=0., wide=0.;
  mat2 I=inverse(mat2(dFdx(v_s),dFdy(v_s))); float px=sqrt(abs(determinant(I)));
  for(int k=0;k<3;k++){
    float sd=k==0?.085:k==1?.26:.85, amp=k==0?.135:k==1?.23:.175, lod=max(log2(sd*px*.45),0.), sw=0., sh=0.; vec2 sg=vec2(0);
    for(int i=0;i<44;i++){
      float r=sqrt((float(i)+.5)/44.)*2.5, t=float(i)*2.399963, w=exp(-r*r*.5);
      vec2 d=r*sd*vec2(cos(t),sin(t)), c=textureLod(ink,uv+I*d/size,lod).rg; float m=min(c.r+c.g,1.)*w;
      sw+=w; sh+=m; sg+=m*d/(sd*sd);
    }
    g-=amp*sg/sw; h-=amp*sh/sw; wide=sh/sw;
  }
  o=vec4(g,h,wide);
}`

const PRINT = HEAD + SHEET + COMMON + FOCUS + `
in vec2 v_s; in vec3 v_w; in vec4 v_r; out vec4 o;
uniform sampler2D ink, bite, stock; uniform vec3 eye, axis, lamp, red; uniform vec2 size, level; uniform vec4 glow[GLOW];
void main(){
  vec2 uv=v_r.xy/v_r.w*.5+.5, off=abs(uv-.5);
  float t=slope(v_s.x), inside=step(max(off.x,off.y),.5);
  vec3 T=vec3(cos(t),0,sin(t)), N=vec3(-sin(t),0,cos(t)), B=vec3(0,1,0);
  vec2 c=textureLod(ink,uv,0.).rg*inside; vec4 b=texture(bite,uv)*inside;
  float print=min(c.r+c.g,1.), accent=c.g/max(print,.001);
  vec4 f1=texture(stock,v_s/19.), f2=texture(stock,mat2(.8,.6,-.6,.8)*v_s/67.);
  vec2 g=b.xy+((f1.xy-.5)*.5+(f2.xy-.5)*.16)*mix(1.,.35,print)*(1.+.9*night);
  vec3 n=normalize(N-T*g.x-B*g.y), L=lamp-v_w, V=normalize(eye-v_w); float far=length(L); L/=far;

  // The lamp is low, so the walls of the impression throw their own shadows.
  vec2 dir=inverse(mat2(dFdx(v_s),dFdy(v_s)))*vec2(dot(L,T),L.y)/max(dot(L,N),.05)/size; float shade=0.;
  for(int i=1;i<=5;i++){ float k=float(i)*.05; shade=max(shade,(texture(bite,uv+dir*k).z*inside-b.z-k)*7.); }
  float key=max(dot(n,L),0.)*(1.-clamp(shade,0.,1.))/(1.+far*far/40000.);
  float sky=(.5+.5*dot(n,vec3(-.188,.282,.941)))*(1.-.35*b.w*(1.-print));
  float d=abs(v_s.x-FOLD), fold=1.-mix(.66,.8,night)*exp(-d/(v_s.x<FOLD?16.:27.))-.2*exp(-d/60.);
  vec3 light=(vec3(1,.985,.96)*key*level.x+vec3(.98,1,1.03)*sky*level.y)*fold;

  // Ink never quite fills the tooth of the paper, and it is thinner at the rim of a letter.
  float salt=smoothstep(.62,.80,f1.z*.6+f2.z*.45), rim=smoothstep(-.52,-.25,b.z);
  vec3 paper=mix(vec3(.955,.952,.945)*(.96+.08*f2.z),vec3(.0085,.0085,.0095)*(.6+.8*f2.z),night);
  vec3 text=mix(vec3(.0105,.010,.0105)+.05*salt,vec3(.80,.80,.785)*(1.-.4*salt),night);
  vec3 col=mix(paper,mix(text,red*(1.+.35*salt)*mix(1.,.72,rim),accent),print)*light;
  float nh=max(dot(n,normalize(L+V)),0.), a=mix(.12,.3,night);
  col+=mix(print*.007,.016,night)*a*a/pow(nh*nh*(a*a-1.)+1.,2.)*key*fold;

  // A citation that has just been checked is lit from within and colours the stock around it.
  float lit=0.; for(int i=0;i<GLOW;i++){ vec2 q=(v_s-glow[i].xy)/glow[i].w; lit+=glow[i].z*exp(-dot(q,q)); }
  col+=lit*red*mix(paper*mix(.55,9.,night)*(1.-print)+.25*night*print,vec3(mix(.45,1.5,night)),print*accent);
  o=vec4(max(col,0.),lens(v_w,dot(v_w-eye,axis)));
}`

const LENS = HEAD + COMMON + `
in vec2 uv; out vec4 o; uniform sampler2D scene; uniform vec2 size;
void main(){
  vec4 c=textureLod(scene,uv,0.); float r=c.a; vec3 sum=c.rgb;
  if(r>.6){
    float lod=max(log2(r*.42),0.); sum=vec3(0);
    for(int i=0;i<24;i++){ float q=sqrt((float(i)+.5)/24.)*r, t=float(i)*2.399963; sum+=textureLod(scene,uv+q*vec2(cos(t),sin(t))/size,lod).rgb; }
    sum=mix(c.rgb,sum/24.,smoothstep(.6,1.4,r));
  }
  float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  o=vec4(srgb(tone(sum))+grain/255.,1);
}`

const STEPS = 72
const CURVE = `
layout(location=0) in vec3 p0; layout(location=1) in vec3 p1; layout(location=2) in vec3 p2; layout(location=3) in vec3 p3;
layout(location=4) in vec4 how; layout(location=5) in float tip;
uniform mat4 view; uniform vec2 size; uniform vec3 eye, axis; uniform float scale;
vec3 curve(float t){ float u=1.-t; return u*u*u*p0+3.*u*u*t*p1+3.*u*t*t*p2+t*t*t*p3; }
float along(){ return mix(how.x,how.y,float(gl_VertexID>>1)/${STEPS}.); }
float side(){ return float(gl_VertexID&1)*2.-1.; }
vec4 ribbon(vec3 w, vec3 a, vec3 b, float reach){
  vec4 c=view*vec4(w,1), p=view*vec4(a,1), q=view*vec4(b,1);
  vec2 d=normalize((q.xy/q.w-p.xy/p.w)*size+1e-6); c.xy+=side()*reach*vec2(-d.y,d.x)/size*2.*c.w; return c;
}`

const LINE_V = HEAD + 'uniform float night;' + FOCUS + CURVE + `
out float v_d, v_halo, v_tip; out vec3 v_k;
void main(){
  float t=along(); vec3 w=curve(t); float depth=dot(w-eye,axis), px=scale/depth;
  float wide=mix(mix(.3,.76*how.z,exp(-t*26.)),.76*how.w,exp((t-1.)*40.))*px, thin=max(wide,1.1), r=lens(w,depth)+.8;
  float reach=thin*.5+r+1.+night*1.6*px;
  v_d=side()*reach; v_k=vec3(thin,r,wide/thin*min((how.y-how.x)*50.,1.)); v_halo=1.6*px;
  v_tip=tip*exp(-pow((t-how.y)*mix(7.,14.,step(t,how.y)),2.));
  gl_Position=ribbon(w,curve(t-.004),curve(t+.004),reach);
}`

const LINE_F = HEAD + COMMON + `
in float v_d, v_halo, v_tip; in vec3 v_k; out vec4 o; uniform vec3 red;
void main(){
  float w=v_k.x*.5, r=v_k.y, n=clamp(v_d/w,-1.,1.), cov=(smoothstep(-r,r,v_d+w)-smoothstep(-r,r,v_d-w))*v_k.z;
  vec3 day=red*(1.15-.55*n*n-.25*n)+vec3(1,.8,.75)*.35*pow(max(1.-abs(n+.35),0.),6.)/(1.+r);
  vec3 dark=red*1.5+vec3(.35,.10,.05)*(1.-n*n);
  o=vec4(srgb(tone(mix(day,dark,night)+v_tip*mix(red*.5,vec3(1,.45,.3),night))),1)*cov;
  o.rgb+=night*(1.-cov)*srgb(red*(.10+.5*v_tip))*exp(-3.*abs(v_d)/v_halo)*.6*max(1.-abs(v_d)/(w+r+v_halo),0.);
}`

// By day a thread casts a shadow on the page, by night it casts its own light.
const CAST_V = HEAD + 'uniform float night; uniform vec3 lamp;' + SHEET + CURVE + `
out float v_d; out vec3 v_k;
vec3 cast_(float t){
  vec3 p=curve(t), L=normalize(lamp-p); float s=0., d=6.;
  for(int i=0;i<40;i++){ vec3 q=p-L*(s+d); if(q.z<ground(q.x)) d*=.5; else s+=d; }
  return p-L*s;
}
void main(){
  float t=along(); vec3 p=curve(t), w=cast_(t), a=cast_(t-.004), b=cast_(t+.004);
  float px=scale/dot(w-eye,axis), far=distance(p,w), jump=distance(a,b)/distance(curve(t-.004),curve(t+.004));
  float r=mix(.1+far*.07,1.6+far*.22,night)*px+.8, wide=mix(.2,.6,night)*px, reach=wide+r+1.;
  v_d=side()*reach; v_k=vec3(wide,r,mix(.8,1./(1.+far*.05),night)*smoothstep(3.,30.,abs(w.x-GUTTER.x))/(1.+max(jump-6.,0.)));
  gl_Position=ribbon(w,a,b,reach);
}`
const CAST_F = HEAD + `
in float v_d; in vec3 v_k; out vec4 o; uniform float night; uniform vec3 red;
void main(){ float w=v_k.x,r=v_k.y; o=vec4(red*.05*night,1.-night)*v_k.z*(smoothstep(-r,r,v_d+w)-smoothstep(-r,r,v_d-w)); }`

const sub = (a, b) => a.map((v, i) => v - b[i])
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l) }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const clamp = v => Math.min(Math.max(v, 0), 1)
const ease = t => (t = clamp(t), t * t * (3 - 2 * t))
const flash = t => t < 0 ? 0 : Math.min(t * 6, 1) * Math.exp(-t * 1.1)

function camera(eye, fx, fy) {
  const f = unit(sub(AIM, eye)), r = unit(cross(f, [0, 0, 1])), u = cross(r, f), c = Math.cos(ROLL), s = Math.sin(ROLL)
  const row = (v, k) => [...v.map(x => x * k), -dot(v, eye) * k], W = row(f, 1)
  const X = row(r.map((v, i) => v * c + u[i] * s), fx), Y = row(u.map((v, i) => v * c - r[i] * s), fy)
  const Z = W.map((v, i) => v * 1.0027 - (i === 3 ? 8.011 : 0))
  return {axis: f, matrix: new Float32Array([0, 1, 2, 3].flatMap(i => [X[i], Y[i], Z[i], W[i]]))}
}

// A point on the sheet, or h points above it.
function sheet(a, b, h = 0) {
  const R1 = BEND / DIP, R2 = SPREAD / (RISE - FALL), l = a - FOLD, t = l < 0 ? -Math.max(l + BEND, 0) / R1 : RISE - Math.min(l, SPREAD) / R2
  const x = l < 0 ? Math.min(a, FOLD - BEND) - R1 * Math.sin(t) : FOLD - BEND + R1 * Math.sin(DIP) + R2 * (Math.sin(RISE) - Math.sin(t))
  const z = l < 0 ? R1 * (Math.cos(t) - 1) : R1 * (Math.cos(DIP) - 1) + R2 * (Math.cos(t) - Math.cos(RISE))
  return [x - Math.sin(t) * h, b, z + Math.cos(t) * h]
}

// Cotton stock as a tiling normal map: soft tooth with a few long fibres in it.
function cotton(n) {
  const h = new Float32Array(n * n), f = new Float32Array(n * n), m = n - 1, out = new Uint8Array(n * n * 4)
  let s = 7; const rnd = () => (s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0, ((s ^ s >>> 13) >>> 0) / 4294967296)
  const soft = t => t * t * (3 - 2 * t)
  for (const [cells, amp] of [[8, .5], [16, .9], [32, 1.1], [64, .8], [128, .3]]) {
    const g = Float32Array.from({length: cells * cells}, rnd), k = cells / n
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = x * k | 0, j = y * k | 0, u = soft(x * k - i), v = soft(y * k - j), I = (i + 1) % cells, J = (j + 1) % cells * cells, r = j * cells
      h[y * n + x] += amp * ((g[r + i] * (1 - u) + g[r + I] * u) * (1 - v) + (g[J + i] * (1 - u) + g[J + I] * u) * v)
    }
  }
  for (let i = 0; i < 700; i++) {
    let x = rnd() * n, y = rnd() * n, t = rnd() * 6.28, bend = (rnd() - .5) * .05; const steps = 40 + rnd() * 110, up = .5 + rnd()
    for (let j = 0; j < steps; j++) {
      const a = up * Math.sin(Math.PI * j / steps), X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y
      for (const [p, q, w] of [[0, 0, (1 - u) * (1 - v)], [1, 0, u * (1 - v)], [0, 1, (1 - u) * v], [1, 1, u * v]]) f[(Y + q & m) * n + (X + p & m)] += a * w
      t += bend; x += Math.cos(t); y += Math.sin(t); if (rnd() < .03) bend = (rnd() - .5) * .08
    }
  }
  const near = [-2, -1, 0, 1, 2].flatMap(j => [-2, -1, 0, 1, 2].map(i => [i, j, .075 * Math.exp(-(i * i + j * j) / 2)]))
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (const [i, j, w] of near) h[y * n + x] += f[(y + j & m) * n + (x + i & m)] * w
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const at = (i, j) => h[(y + j & m) * n + (x + i & m)]
    out.set([128 + 90 * (at(1, 0) - at(-1, 0)), 128 + 90 * (at(0, 1) - at(0, -1)), 60 * at(0, 0), 255], (y * n + x) * 4)
  }
  return out
}

function unpack(file) {
  const n = new DataView(file).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, n))), g = head.glyphs
  let at = 4 + n; const take = (T, k) => new T(file.slice(at, at += k * T.BYTES_PER_ELEMENT))
  return {...head, path: take(Int16Array, head.outline), x: take(Uint16Array, g), y: take(Uint16Array, g), shape: take(Uint8Array, g), size: take(Uint8Array, g), page: take(Uint8Array, g), cited: take(Uint8Array, g)}
}

// The outlines are cubic curves. They become triangle fans, which the stencil turns into letters.
function flatten({shapes, path}) {
  const points = [], ranges = []
  for (let s = 0, i = 0; s < shapes; s++) {
    const first = points.length / 2
    for (let contours = path[i++]; contours--;) {
      let left = path[i++], x = path[i++], y = path[i++]; const line = [[x, y]]
      while (left--) {
        if (path[i++]) {
          const [a, b, c, d, e, f] = path.subarray(i, i += 6)
          for (let k = 1; k < 10; k++) { const t = k / 9, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; line.push([dot(w, [x, a, c, e]), dot(w, [y, b, d, f])]) }
          x = e; y = f
        } else line.push([x = path[i++], y = path[i++]])
      }
      for (let k = 1; k + 1 < line.length; k++) for (const p of [line[0], line[k], line[k + 1]]) points.push(p[0] / 1000, p[1] / 1000)
    }
    ranges.push([first, points.length / 2 - first])
  }
  return {points, ranges}
}

const text = (x, y) => [x - 492, LINE - y], source = (x, y) => [FOLD + x - TRIM, SOURCE - y]

// Each thread leaves the top of a closing bracket and lands on the opening bracket of its source.
function tie({cites, sources}) {
  const threads = [], landing = Object.fromEntries(sources.map(([n, x0, x1, y, s]) => [n, {to: source(x0 + .126 * s, y - .655 * s), end: source((x0 + x1 + 3) / 2, y - 2.5), thick: s / 9.96}]))
  for (const [n, x0, x1, y, s] of cites) {
    const {to: [a, b], ...rest} = landing[n], p = sheet(...text(x1 + .207 * s, y - .655 * s)), q = sheet(a, b), far = Math.hypot(...sub(q, p)), m = sheet(a, b, far * .2)
    const [up, lift, over] = n === 15 ? [.2, .1, .06] : [.3, .14, .16]
    // The source of [24] is far up the page, so its thread joins the others in the fold.
    const bend = n === 24 ? [[p[0] + 4, p[1] + 14, p[2] + 24], sheet(FOLD + 3, 40, 14), sheet(FOLD + 3, 230, 8)]
      : [[p[0], p[1] + far * up, p[2] + far * lift], [m[0] - far * .1, m[1] + far * over, m[2]], q]
    threads.push({...rest, path: [p, ...bend], start: text((x0 + x1 + 3) / 2, y - 3), root: s / 9.96})
  }
  // The other sources in view are cited on earlier pages. Their threads come down the fold.
  for (const n of [11, 12, 13, 14, 17, 18, 19]) {
    const {to: [a, b], ...rest} = landing[n], l = FOLD + 17 - (n - 11) * 1.5
    threads.push({...rest, path: [sheet(l, 260, 9), sheet(l, b + 60, 9), sheet(l, b + 10, 9), sheet(a, b)], start: [0, -9e3], root: .4})
  }
  return threads
}

export async function poster({canvas, base, seed}) {
  const gl = canvas.getContext('webgl2', {antialias: false, alpha: false})
  gl.getExtension('EXT_color_buffer_float')
  const [file, sharp] = [await (await fetch(new URL('latex-arxiv.bin', base))).arrayBuffer(), gl.getExtension('EXT_texture_filter_anisotropic')]
  const data = unpack(file), {points, ranges} = flatten(data), threads = tie(data)
  // From cinnabar to madder, a little different for each visit.
  const red = mix([.84, .026, .008], [.76, .010, .020], seed)

  const program = (vertex, fragment) => {
    const p = gl.createProgram(), u = {}
    for (const [kind, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(kind); gl.shaderSource(s, code.replaceAll('GLOW', threads.length * 2)); gl.compileShader(s); gl.attachShader(p, s)
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p))
    const send = {[gl.FLOAT]: 'uniform1f', [gl.FLOAT_VEC2]: 'uniform2fv', [gl.FLOAT_VEC3]: 'uniform3fv', [gl.FLOAT_VEC4]: 'uniform4fv', [gl.SAMPLER_2D]: 'uniform1i'}
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) {
      const {name, type} = gl.getActiveUniform(p, i), at = gl.getUniformLocation(p, name)
      u[name.replace('[0]', '')] = type === gl.FLOAT_MAT4 ? v => gl.uniformMatrix4fv(at, false, v) : v => gl[send[type]](at, v)
    }
    return values => { gl.useProgram(p); for (const k in u) u[k](values[k]) }
  }
  const use = {
    glyph: program(GLYPH, FILL), fill: program(FULL, FILL), copy: program(FULL, COPY), bite: program(PAGE, BITE),
    print: program(PAGE, PRINT), cast: program(CAST_V, CAST_F), lens: program(FULL, LENS), line: program(LINE_V, LINE_F),
  }

  const buffer = (values, kind = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, values, gl.STATIC_DRAW); return b }
  const attribute = (i, n, stride = 0, offset = 0, each = 0) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, offset); gl.vertexAttribDivisor(i, each) }
  const layout = fill => { const v = gl.createVertexArray(); gl.bindVertexArray(v); fill?.(); return v }
  const plain = layout()

  // All copies of one letter are drawn together, first the black forme and then the red one.
  const formes = [[], []], spots = []
  for (const cited of [0, 1]) for (let s = 0; s < data.shapes; s++) {
    const first = spots.length / 3
    for (let i = 0; i < data.glyphs; i++) if (data.shape[i] === s && data.cited[i] === cited) spots.push(...(data.page[i] ? source : text)(data.x[i] / 100, data.y[i] / 80), data.sizes[data.size[i]])
    if (spots.length / 3 > first) formes[cited].push([...ranges[s], first * 12, spots.length / 3 - first])
  }
  let spot; const letters = layout(() => { buffer(new Float32Array(points)); attribute(0, 2); spot = buffer(new Float32Array(spots)); attribute(1, 3, 0, 0, 1) })

  // Drawn from the far side to the near side, so the bend of the left page hides the fold.
  const grid = [], faces = [], ROWS = 40
  for (const [from, to] of [[FOLD + 640, FOLD], [FOLD - .001, -420]]) {
    const o = grid.length / 2
    for (let i = 0; i <= 90; i++) for (let j = 0; j <= ROWS; j++) grid.push(from + (to - from) * i / 90, -300 + 1900 * j / ROWS)
    for (let i = 0; i < 90; i++) for (let j = 0; j < ROWS; j++) { const q = o + i * (ROWS + 1) + j, r = q + ROWS + 1; faces.push(q, r, q + 1, q + 1, r, r + 1) }
  }
  const pages = layout(() => { buffer(new Float32Array(grid)); attribute(0, 2); buffer(new Uint16Array(faces), gl.ELEMENT_ARRAY_BUFFER) })

  const state = new Float32Array(threads.flatMap(t => [0, 1, t.root, t.thick, 0])), glow = new Float32Array(threads.length * 8)
  let live; const wires = layout(() => {
    buffer(new Float32Array(threads.flatMap(t => t.path.flat()))); for (let i = 0; i < 4; i++) attribute(i, 3, 48, i * 12, 1)
    live = buffer(state); attribute(4, 4, 20, 0, 1); attribute(5, 1, 20, 16, 1)
  })

  const texture = (w, h, format, levels) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texStorage2D(gl.TEXTURE_2D, levels ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, format, w, h)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    return t
  }
  const target = (w, h, format, levels) => {
    const t = texture(w, h, format, levels), f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return {t, f}
  }
  const bind = (...all) => all.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t) })
  const cover = () => { gl.bindVertexArray(plain); gl.drawArrays(gl.TRIANGLES, 0, 3) }
  const fold = () => { gl.bindVertexArray(pages); gl.drawElements(gl.TRIANGLES, faces.length, gl.UNSIGNED_SHORT, 0) }
  const string = () => { gl.bindVertexArray(wires); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, STEPS * 2 + 2, threads.length) }

  const stock = texture(512, 512, gl.RGBA8, true)
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 512, gl.RGBA, gl.UNSIGNED_BYTE, cotton(512)); gl.generateMipmap(gl.TEXTURE_2D)
  if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)

  let W, H, D, zoom, rest, inked, made = {}

  // The type is inked once, already in the camera's perspective, so it is as sharp as the
  // screen near the lens and costs nothing far away. A frame only looks it up again.
  function size(width, height, density) {
    for (const {t, f} of Object.values(made)) { gl.deleteTexture(t); gl.deleteFramebuffer(f) }
    W = canvas.width = Math.round(width * density); H = canvas.height = Math.round(height * density); D = density
    // A wide canvas is cropped on the wall and a narrow one is not, so they frame alike.
    zoom = ZOOM * height / (375 + 105 * clamp((width / height - 1.25) / .4))
    rest = camera(EYE, 2 * zoom / width / MARGIN, 2 * zoom / height / MARGIN).matrix
    const w = Math.round(W * MARGIN), h = Math.round(H * MARGIN); inked = [w, h]
    made = {ink: target(w, h, gl.RG8, true), bite: target(w, h, gl.RGBA16F), scene: target(W, H, gl.RGBA16F, true)}
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0)

    const once = target(w, h, gl.RG8), press = gl.createFramebuffer(), store = [[gl.RG8, gl.COLOR_ATTACHMENT0], [gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]].map(([format, at]) => {
      const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, w, h)
      gl.bindFramebuffer(gl.FRAMEBUFFER, press); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r); return r
    })
    gl.bindFramebuffer(gl.FRAMEBUFFER, made.ink.f); gl.clear(gl.COLOR_BUFFER_BIT)
    for (let j = 0; j < 5; j++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, press); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.STENCIL_TEST)
      formes.forEach((forme, red) => {
        gl.clear(gl.STENCIL_BUFFER_BIT); gl.colorMask(false, false, false, false); gl.stencilFunc(gl.ALWAYS, 0, 255); gl.stencilOp(gl.INVERT, gl.INVERT, gl.INVERT)
        use.glyph({rest, jitter: [(j - 2) * .4 / w, (j * 2 % 5 - 2) * .4 / h], c: [0, 0]}); gl.bindVertexArray(letters); gl.bindBuffer(gl.ARRAY_BUFFER, spot)
        for (const [first, count, at, copies] of forme) { attribute(1, 3, 0, at, 1); gl.drawArraysInstanced(gl.TRIANGLES, first, count, copies) }
        gl.colorMask(true, true, true, true); gl.stencilFunc(gl.NOTEQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
        use.fill({c: [1 - red, red]}); cover()
      })
      gl.disable(gl.STENCIL_TEST)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, once.f); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, made.ink.f); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); bind(once.t); use.copy({t: 0, k: .2}); cover(); gl.disable(gl.BLEND)
    }
    store.forEach(r => gl.deleteRenderbuffer(r)); gl.deleteFramebuffer(press); gl.deleteFramebuffer(once.f); gl.deleteTexture(once.t)
    bind(made.ink.t); gl.generateMipmap(gl.TEXTURE_2D)
    gl.bindFramebuffer(gl.FRAMEBUFFER, made.bite.f); gl.clear(gl.COLOR_BUFFER_BIT); use.bite({rest, view: rest, ink: 0, size: inked}); fold()
  }

  // At rest every source is tied. While the poster is alive one thread after another slips
  // out and is drawn again, and both of its numbers light up. Leaving completes them all.
  function play(time, near, night) {
    threads.forEach((thread, i) => {
      const u = time % 10.5 - .3 - i * .7, on = time > .3 + i * .7 ? near : 0, drawn = u > .45 && u < 1.65 ? ease((u - .45) / 1.2) : 1, dim = night ? i < 3 ? .24 : .1 : 0
      state[i * 5] = u > 0 && u < .45 ? ease(u / .45) ** 1.6 * on : 0; state[i * 5 + 1] = 1 + (drawn - 1) * on; state[i * 5 + 4] = drawn < 1 ? on : 0
      glow.set([...thread.start, dim + flash(u - .3) * on, 7.5, ...thread.end, dim + flash(u - 1.5) * on, 7], i * 8)
    })
    gl.bindBuffer(gl.ARRAY_BUFFER, live); gl.bufferSubData(gl.ARRAY_BUFFER, 0, state)
  }

  // The lamp stands low at the upper left. The pointer swings it around the page and raises it.
  function light(x, y) {
    const turn = 2.41 - x * .6, up = .4 - y * .1, lamp = [Math.cos(turn) * Math.cos(up), Math.sin(turn) * Math.cos(up), Math.sin(up)].map(v => v * 215)
    const d = sub(lamp, [20, 0, 0]), l = Math.hypot(...d); return {lamp, falls: d[2] / l / (1 + l * l / 40000)}
  }
  const usual = light(0, 0).falls

  function draw({time, near, x, y, night}) {
    const eye = [EYE[0] + x * 1.8, EYE[1] + y * 1.4, EYE[2] - y * 1.2], view = camera(eye, 2 * zoom * D / W, 2 * zoom * D / H), {axis} = view
    const {lamp, falls} = light(x + Math.sin(time * .6) * .35 * near, y)
    // Moving left keeps the citations sharp and lets the sources go, moving right does the reverse.
    const cited = sheet(20, 3), listed = sheet(...source(55, 605)), along = unit(sub(listed, cited)), pull = x * .7 - y * .3
    const tilt = unit(mix(unit(sub(axis, along.map(v => v * dot(axis, along)))), axis, Math.abs(pull) * .28)), pivot = pull < 0 ? cited : listed
    const all = {
      view: view.matrix, rest, eye, axis, lamp, red, glow, night: +night, size: [W, H], scale: zoom * D, ink: 0, bite: 1, stock: 2, scene: 0,
      focus: [...tilt, dot(tilt, pivot)], blur: [(night ? 6.75 : 9) * D * zoom / 400, 60 * D],
      level: night ? [3.6 * usual / falls, .16] : [2.8 * usual / falls, .53],
    }
    play(time, near, night)
    gl.viewport(0, 0, W, H); gl.bindFramebuffer(gl.FRAMEBUFFER, made.scene.f)
    bind(made.ink.t, made.bite.t, stock); use.print({...all, size: inked}); fold()
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); use.cast(all); string(); gl.disable(gl.BLEND)
    bind(made.scene.t); gl.generateMipmap(gl.TEXTURE_2D)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); use.lens(all); cover()
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); use.line(all); string(); gl.disable(gl.BLEND)
  }
  return {size, draw}
}
