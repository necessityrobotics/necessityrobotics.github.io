// The robot's view, drawn by one WebGL shader (soft edges, per-pixel blends). 12-20 v5.
// Source: one stacked video, 640 x 400 per band: 0 left eye, 1 objects, 2 depth, 3 right eye.
// The transition from the back of the OAK-D Lite to the robot's view: the two eyes meet at a seam and open like doors onto depth.
// After the transition (t = 1): depth -> objects -> camera, by soft sweeps.
const FS = `precision highp float;
uniform sampler2D uTex; uniform vec2 uRes; uniform vec2 uL; uniform vec2 uR;
uniform float uRad, uRim, uT, uMode, uW1, uW2, uDpr, uBand, uOpen;
uniform vec4 uPlace;
const vec3 BONE = vec3(0.91, 0.878, 0.812);
vec3 band(float k, vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  return texture2D(uTex, vec2(uv.x, (k + uv.y) / 4.0)).rgb;
}
float ss(float a, float b, float x) { return smoothstep(a, b, x); }
float ring(float d, float r, float w) { float x = (d - r) / w; return exp(-x * x); }
void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = (px - uPlace.xy) / uPlace.zw;
  vec3 col; float alpha;
  if (uT >= 1.0) {                                   // after the transition: depth -> objects -> camera
    float x = uv.x;
    col = x > uW1 ? band(2.0, uv) : (x > uW2 ? band(1.0, uv) : band(0.0, uv));
    float e = min(abs(x - uW1) * (uW1 > 0.002 && uW1 < 0.998 ? 1.0 : 1e3), abs(x - uW2) * (uW2 > 0.002 && uW2 < 0.998 ? 1.0 : 1e3));
    col = mix(col, BONE, 0.9 * (1.0 - ss(0.0, 1.4 * uDpr / uPlace.z, e)) * step(0.0, uv.y) * step(uv.y, 1.0));
    alpha = 1.0;
  } else {
    // The two eyes. t 0-0.25: the lenses open on the camera face, each on its own eye's whole frame.
    // 0.25-0.5: each lens changes shape, circle -> rounded panel -> its own half, with a fine outline that follows it.
    // 0.5-0.62: hold on the stereo pair at a straight seam. 0.62-1: the halves open like doors (ease-out) onto depth.
    float f = 1.2 * uDpr;
    vec3 dep = band(2.0, uv);
    float mid = 0.5 * (uL.x + uR.x);
    float g0 = clamp((uT - 0.25) / 0.25, 0.0, 1.0);
    float g = g0 * g0 * g0 * (g0 * (g0 * 6.0 - 15.0) + 10.0);     // smootherstep
    float x = ss(0.62, 1.0, uT), e = 1.0 - pow(1.0 - clamp((uT - 0.62) / 0.38, 0.0, 1.0), 3.0);
    float d = e * (uRes.x * 0.5 + 8.0);
    vec2 yr = uBand > 0.5 ? vec2(0.0, uRes.y) : vec2(uPlace.y, uPlace.y + uPlace.w);   // panel height: screen, or the picture band
    vec2 hsT = vec2(0.5 * mid, 0.5 * (yr.y - yr.x));
    vec2 cLT = vec2(0.5 * mid, 0.5 * (yr.x + yr.y)), cRT = vec2(mid + 0.5 * (uRes.x - mid), cLT.y);
    vec2 hs = mix(vec2(uRad), vec2(mix(uRad, hsT.x, g), mix(uRad, hsT.y, g)), 1.0);
    float rc = mix(uRad, 0.0, g);
    vec2 cL = mix(uL, cLT, g), cR = mix(uR, cRT, g);
    vec2 pl = px + vec2(d, 0.0), pr = px - vec2(d, 0.0);
    vec2 qL = abs(pl - cL) - hs + rc, qR = abs(pr - cR) - hs + rc;
    float sdL = length(max(qL, 0.0)) + min(max(qL.x, qL.y), 0.0) - rc;
    float sdR = length(max(qR, 0.0)) + min(max(qR.x, qR.y), 0.0) - rc;
    float mL = 1.0 - ss(-f, f, sdL), mR = 1.0 - ss(-f, f, sdR);
    // content: the eye's whole frame fitted to the shape, easing into the screen placement (one continuous street)
    vec2 fitL = vec2(640.0, 400.0) * max(2.0 * hs.x / 640.0, 2.0 * hs.y / 400.0);
    vec2 uvl = (pl - uPlace.xy) / uPlace.zw, uvr = (pr - uPlace.xy) / uPlace.zw;
    vec3 eL = band(0.0, mix((pl - cL) / fitL + 0.5, uvl, g)), eR = band(3.0, mix((pr - cR) / fitL + 0.5, uvr, g));
    float sideL = 1.0 - ss(-f, f, px.x - (mid - d)), sideR = ss(-f, f, px.x - (mid + d));
    float inBand = step(yr.x, px.y) * step(px.y, yr.y);
    float gap = (1.0 - sideL) * (1.0 - sideR) * ss(0.0, 2.0 * uDpr, d) * (uBand > 0.5 ? 1.0 : inBand);
    vec3 behind = dep * mix(0.25, 1.0, ss(0.0, 0.6, x));   // depth brightens as the doors open
    col = (eL * mL + eR * mR) * uOpen + behind * gap;
    alpha = max(max(mL, mR) * uOpen, gap);
    // a fine outline that follows each shape and fades as it becomes a half; then one fine line on each door edge
    float rimA = 0.7 * uOpen * (1.0 - ss(0.55, 0.95, g));
    float rims = max(ring(sdL, 0.0, 0.7 * uDpr), ring(sdR, 0.0, 0.7 * uDpr)) * rimA;
    float edgeA = ss(0.45, 0.55, uT) * (1.0 - ss(0.75, 0.97, uT)) * 0.75;
    float edge = (exp(-pow((px.x - (mid - d)) / (0.8 * uDpr), 2.0)) + exp(-pow((px.x - (mid + d)) / (0.8 * uDpr), 2.0))) * edgeA * inBand;
    col += BONE * (rims + edge); alpha = max(alpha, min(1.0, rims + edge));
  }
  if (uBand > 0.5) col *= 1.0 - 0.8 * ss(0.5, 1.0, px.y / uRes.y);   // an even dark band under the captions
  gl_FragColor = vec4(col, alpha);
}`;
const VS = `attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

export function makePov(canvas, video, poster) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false });
  if (!gl) return null;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  gl.useProgram(prog);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aA = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(aA); gl.vertexAttribPointer(aA, 2, gl.FLOAT, false, 0, 0);
  const U = {}; for (const n of ['uTex', 'uRes', 'uL', 'uR', 'uRad', 'uRim', 'uT', 'uMode', 'uW1', 'uW2', 'uDpr', 'uBand', 'uOpen', 'uPlace']) U[n] = gl.getUniformLocation(prog, n);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  let have = false, lastTime = -1;

  function upload() {
    if (video.readyState >= 2) {
      if (video.currentTime !== lastTime) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video); lastTime = video.currentTime; have = true; }
    } else if (!have && poster.complete && poster.naturalHeight) {
      gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, poster); have = true;
    }
    return have;
  }

  // s: { t, mode, L, R, rad, open, w1, w2, dpr, place:[x,y,w,h], band }
  return function draw(s) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!upload()) return;
    gl.uniform1i(U.uTex, 0);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform2f(U.uL, s.L[0], s.L[1]); gl.uniform2f(U.uR, s.R[0], s.R[1]);
    gl.uniform1f(U.uRad, s.rad); gl.uniform1f(U.uRim, s.rim); gl.uniform1f(U.uT, s.t); gl.uniform1f(U.uMode, s.mode);
    gl.uniform1f(U.uW1, s.w1); gl.uniform1f(U.uW2, s.w2); gl.uniform1f(U.uDpr, s.dpr);
    gl.uniform1f(U.uBand, s.band); gl.uniform1f(U.uOpen, s.open);
    gl.uniform4f(U.uPlace, s.place[0], s.place[1], s.place[2], s.place[3]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}
