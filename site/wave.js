// The wave: a flowing mass of light drawn in monospace characters, green at its crest and red underneath.
// Three passes. stir: a small texture that remembers where the pointer and the scroll pushed. field: one texel per
// character cell, brightness and heat, eased over time so characters don't flip back and forth. glyph: picks and tints
// a character per cell. The website and the desktop app both use this file.
const RAMP = ' .:/+%$#@', SW = 80, SH = 48;

const VERT = `#version 300 es
void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0,1);}`;

const STIR = `#version 300 es
precision highp float;uniform sampler2D prev;uniform vec2 ptr,vel;uniform float aspect,push,dt;out vec4 o;
void main(){
  vec2 uv=gl_FragCoord.xy/vec2(${SW},${SH});
  vec2 v=texture(prev,uv).xy;
  vec4 s=texture(prev,uv-v*dt);                       // carried along by its own flow
  vec2 d=(uv-ptr)*vec2(aspect,1.);
  v=s.xy*exp(-dt*1.6)+vel*exp(-dot(d,d)*34.)*min(1.,dt*14.);
  v.y+=push*dt;
  vec2 off=(s.zw+v*dt)*exp(-dt*.9);                   // how far this spot has been dragged; it springs back
  o=vec4(clamp(v,-2.,2.),clamp(off,-.6,.6));
}`;

const FIELD = `#version 300 es
precision highp float;uniform sampler2D stir,prev;uniform vec2 cells;uniform float t,flow,aspect,rev,rise,ease;
uniform vec4 shape,text[8];uniform float dim,hush;out vec4 o;      // shape: centre x, crest y, width, height
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){return .55*n(p)+.3*n(p*2.03+7.1)+.15*n(p*4.1+3.7);}
void main(){
  vec2 uv=gl_FragCoord.xy/cells;
  uv-=texture(stir,uv).zw;
  vec2 p=vec2(uv.x*aspect,uv.y);
  vec2 w=vec2(fbm(p*1.6+vec2(t*.09,-t*.05)),fbm(p*1.6+vec2(5.2-t*.07,t*.06)))-.5;
  // the crest rolls: two long sines and some noise
  float crest=shape.y+.085*sin(uv.x*8.6-t*.42+.6)+.05*sin(uv.x*4.1+t*.27)+.16*(fbm(vec2(p.x*1.3-t*.11,t*.08))-.5);
  crest-=(1.-rise)*(shape.y+.3);
  float d=(crest-uv.y+w.y*.16)/shape.w;               // 0 at the crest, 1 at the bottom of the mass
  float x=(uv.x-shape.x+w.x*.22)/shape.z;
  float body=exp(-x*x*1.5),arm=.3*exp(-pow((uv.x-shape.x+.66)/.2,2.));
  float edge=smoothstep(-.015,.16,d),foot=1.-smoothstep(.55,1.3,d+w.x*.5);
  // speed must never scale a coordinate: the noise would jump to another place each time the speed changed. It only
  // moves the flow along faster
  float grain=fbm(vec2(p.x*3.,p.y*3.+flow)+w*1.4);
  float b=(body*foot+arm*(1.-smoothstep(.1,.75,d)))*edge*(.5+.85*grain);
  // it parts around text: each rect is left, bottom, right, top
  for(int i=0;i<8;i++){vec4 r=text[i];vec2 q=gl_FragCoord.xy/cells,
    s=smoothstep(r.xy-vec2(.05/aspect,.05),r.xy,q)*(1.-smoothstep(r.zw,r.zw+vec2(.05/aspect,.05),q));b*=1.-hush*s.x*s.y;}
  float heat=d*.98+(grain-.5)*.22+rev*.22;
  vec2 now=clamp(vec2(b*dim,heat),0.,1.);
  o=vec4(mix(texelFetch(prev,ivec2(gl_FragCoord.xy),0).xy,now,ease),0,1);
}`;

const GLYPH = `#version 300 es
precision highp float;uniform sampler2D field,atlas;uniform ivec2 cell;uniform float count,ink;uniform vec3 bg;out vec4 o;
vec3 ramp(float h){
  vec3 a=vec3(.46,.86,.25),b=vec3(.80,.88,.24),c=vec3(.98,.64,.18),d=vec3(1.,.23,.12),e=vec3(.62,.07,.06);
  return h<.28?mix(a,b,h/.28):h<.5?mix(b,c,(h-.28)/.22):h<.68?mix(c,d,(h-.5)/.18):mix(d,e,(h-.68)/.32);
}
void main(){
  ivec2 px=ivec2(gl_FragCoord.xy),id=px/cell,in_=px-id*cell;
  vec2 f=texelFetch(field,id,0).xy;
  float g=floor(pow(f.x,.62)*(count-.01));
  float a=texelFetch(atlas,ivec2(int(g)*cell.x+in_.x,in_.y),0).r*min(1.,f.x*1.05+.05)*ink;
  o=vec4(mix(bg,ramp(f.y)*(bg.r>.5?.8:1.),a),1);
}`;

/** Returns { shape(x, crest, width, height, dim), rev(-1..1), avoid(rects), paint(bg, ink) } or null without WebGL2.
 *  fps caps the frame rate (0: every frame); bg and ink: the background's grey and how strong the characters are. */
export function startWave(canvas, { still = false, fps = 0, bg = .043, ink = 1 } = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
  let P, A, B, field, back, atlas, cw, ch, cols, rows, raf = 0, last = 0, t = 20, flow = 0, fresh = true, rise = still ? 1 : 0;
  const now = [.74, .84, .32, .78, 1], to = [...now], ptr = [.5, .5], vel = [0, 0];
  const text = new Float32Array(32);
  let rev = 0, revTo = 0;

  const prog = (src) => {
    const p = gl.createProgram();
    for (const [k, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, src]]) {
      const o = gl.createShader(k);
      gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(o));
    }
    gl.linkProgram(p);
    return new Proxy({ p, loc: {} }, { get: (o, k) => (k === 'p' ? p : (o.loc[k] ??= gl.getUniformLocation(p, k))) });
  };
  const tex = (w, h, inner, type, filter) => {
    const x = gl.createTexture(), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, x);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, gl.RGBA, type, null);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0);
    return { x, f, w, h };
  };
  function size() {
    const dpr = Math.min(devicePixelRatio || 1, 2), small = innerWidth < 640;
    cw = Math.round((small ? 8 : 10) * dpr); ch = Math.round((small ? 12 : 15) * dpr);
    canvas.width = Math.ceil(canvas.clientWidth * dpr); canvas.height = Math.ceil(canvas.clientHeight * dpr); // without the scrollbar
    cols = Math.ceil(canvas.width / cw); rows = Math.ceil(canvas.height / ch);
    if (field) { for (const f of [field, back]) { gl.deleteTexture(f.x); gl.deleteFramebuffer(f.f); } gl.deleteTexture(atlas); }
    [field, back] = [0, 1].map(() => tex(cols, rows, gl.RGBA16F, gl.HALF_FLOAT, gl.NEAREST));
    fresh = true; // nothing to ease from
    // glyphs are drawn at the exact cell size, so they stay sharp at any pixel ratio
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = cw * RAMP.length; c.height = ch;
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `500 ${Math.round(ch * .86)}px "Plex Mono", monospace`;
    [...RAMP].forEach((s, i) => g.fillText(s, (i + .5) * cw, ch * .54));
    atlas = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, atlas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
  }
  function init() {
    gl.getExtension('EXT_color_buffer_float'); // again after a lost context
    P = { stir: prog(STIR), field: prog(FIELD), glyph: prog(GLYPH) };
    gl.bindVertexArray(gl.createVertexArray());
    A = tex(SW, SH, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR); B = tex(SW, SH, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR);
    field = null;
    size();
  }
  const bind = (unit, x) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, x); };
  const pass = (p, target, w, h) => { gl.useProgram(p.p); gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, w, h); };
  function draw(dt) {
    const aspect = innerWidth / innerHeight;
    t += dt * (.75 + Math.abs(rev) * .9);
    flow += dt * (.12 + Math.abs(rev) * .35);
    rise += (1 - rise) * Math.min(1, dt * 2.2);
    rev += (revTo - rev) * Math.min(1, dt * (Math.abs(revTo) > Math.abs(rev) ? 4 : 1.8)); // revs up, winds down slowly
    for (let i = 0; i < 5; i++) now[i] += (to[i] - now[i]) * Math.min(1, dt * 3.5);
    let p = P.stir;
    pass(p, B.f, SW, SH); bind(0, A.x);
    gl.uniform1i(p.prev, 0); gl.uniform2fv(p.ptr, ptr); gl.uniform2fv(p.vel, vel); gl.uniform1f(p.aspect, aspect);
    gl.uniform1f(p.push, rev * .3); gl.uniform1f(p.dt, dt);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    [A, B] = [B, A]; vel[0] *= Math.exp(-dt * 9); vel[1] *= Math.exp(-dt * 9);
    p = P.field;
    pass(p, back.f, cols, rows); bind(0, A.x); bind(1, field.x);
    gl.uniform1i(p.prev, 1); gl.uniform1f(p.ease, fresh ? 1 : 1 - Math.exp(-dt * 9)); gl.uniform1f(p.flow, flow);
    gl.uniform1i(p.stir, 0); gl.uniform2f(p.cells, cols, rows); gl.uniform1f(p.t, t); gl.uniform1f(p.aspect, aspect);
    gl.uniform1f(p.rev, Math.abs(rev)); gl.uniform1f(p.rise, rise); gl.uniform4f(p.shape, ...now.slice(0, 4)); gl.uniform1f(p.dim, now[4]);
    gl.uniform4fv(p.text, text); gl.uniform1f(p.hush, .86);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    [field, back] = [back, field]; fresh = false;
    p = P.glyph;
    pass(p, null, canvas.width, canvas.height); bind(0, field.x); bind(1, atlas);
    gl.uniform1i(p.field, 0); gl.uniform1i(p.atlas, 1); gl.uniform2i(p.cell, cw, ch); gl.uniform1f(p.count, RAMP.length);
    gl.uniform3f(p.bg, bg, bg, bg); gl.uniform1f(p.ink, ink);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const loop = (at) => { raf = requestAnimationFrame(loop); if (fps && at - last < 1000 / fps - 4) return; const dt = Math.min((at - last) / 1000, fps ? .2 : .05); last = at; draw(dt); };
  const go = () => {
    cancelAnimationFrame(raf); raf = 0;
    if (gl.isContextLost() || document.hidden) return;
    if (still) { now.splice(0, 5, ...to); fresh = true; draw(0); } else { last = performance.now(); raf = requestAnimationFrame(loop); }
  };

  init();
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => { init(); go(); });
  document.addEventListener('visibilitychange', go);
  addEventListener('resize', () => { size(); if (still) go(); });
  let at = null;
  addEventListener('pointermove', (e) => {
    const x = e.clientX / innerWidth, y = 1 - e.clientY / innerHeight;
    if (at) { vel[0] += (x - at[0]) * 9; vel[1] += (y - at[1]) * 9; }
    at = [x, y]; ptr[0] = x; ptr[1] = y;
  }, { passive: true });
  document.fonts.load('500 16px "Plex Mono"').then(() => { size(); if (still) go(); });
  go();
  return {
    shape(...s) { if (s.some((v, i) => v !== to[i])) { to.splice(0, 5, ...s); if (still) go(); } },
    rev(v) { revTo = v; },
    paint(grey, strength) { bg = grey; ink = strength; if (still) go(); },
    /** DOMRects to keep clear. */
    avoid(rects) { text.fill(-1); rects.slice(0, 8).forEach((r, i) => text.set([r.left / canvas.clientWidth, 1 - r.bottom / innerHeight, r.right / canvas.clientWidth, 1 - r.top / innerHeight], i * 4)); },
  };
}
