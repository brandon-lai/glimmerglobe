// GLSL for every pass. Hash from Dave Hoskins, "Hash without Sine" (MIT);
// tone curve from Krzysztof Narkowicz's ACES fit (CC0). See CREDITS.md.

export const CONST = /* glsl */ `
const float PI = 3.14159265;
const float R_OUT = 1.0;
const float R_IN = 0.955;
const float N_GLASS = 1.5;
const float N_WATER = 1.333;
const float WATER_Y = 0.84;
const float COLLAR_Y = -0.795;
const float TABLE_Y = -1.4;
const float TABLE_BACK = -3.2;

float hash13(vec3 p3) {
  p3 = fract(p3 * .1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float vnoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1,0)), f.x), mix(hash12(i + vec2(0,1)), hash12(i + vec2(1,1)), f.x), f.y);
}
`

export const COMMON = /* glsl */ `
${CONST}
uniform sampler2D uEnv;
uniform vec3 uSH[9];
uniform float uRoom;

vec2 equirect(vec3 d) {
  return vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}
vec3 envL(vec3 d, float lod) { return textureLod(uEnv, equirect(d), lod).rgb * uRoom; }
vec3 shIrr(vec3 n) {
  vec3 r = uSH[0] * 0.282095 + uSH[1] * 0.488603 * n.y + uSH[2] * 0.488603 * n.z + uSH[3] * 0.488603 * n.x
    + uSH[4] * 1.092548 * n.x * n.y + uSH[5] * 1.092548 * n.y * n.z + uSH[6] * 0.315392 * (3.0 * n.z * n.z - 1.0)
    + uSH[7] * 1.092548 * n.x * n.z + uSH[8] * 0.546274 * (n.x * n.x - n.y * n.y);
  return max(r, vec3(0.0)) * uRoom;
}
float fresnel(float c, float f0) { return f0 + (1.0 - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }
`

/** Point lights shared by every lit pass: pairs of (pos, -) and (colour * power, -). */
export const LIGHTS = /* glsl */ `
uniform vec4 uLights[32];
uniform int uNL;
uniform vec3 uKeyDir;
uniform vec3 uKeyCol;
`

export const LENS = /* glsl */ `
uniform highp sampler2D uLens;
uniform vec3 uEye;
uniform vec3 uC;
uniform mat3 uRot;
uniform mat4 uVP;
vec2 lensAt(vec2 uv) {
  vec2 x = uv * vec2(127.0, 255.0);
  ivec2 i0 = clamp(ivec2(floor(x)), ivec2(0), ivec2(126, 254));
  vec2 f = x - vec2(i0);
  vec2 a = texelFetch(uLens, i0, 0).xy, b = texelFetch(uLens, i0 + ivec2(1, 0), 0).xy;
  vec2 c = texelFetch(uLens, i0 + ivec2(0, 1), 0).xy, d = texelFetch(uLens, i0 + ivec2(1, 1), 0).xy;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// Moves a point inside the water onto the camera ray that actually sees it
// through the glass shell and the water, at its apparent depth.
vec3 lensMap(vec3 P) {
  vec3 e = uEye - uC;
  float D = length(e);
  vec3 ez = e / D;
  vec3 w = P - uC;
  float z = dot(w, ez);
  vec3 perp = w - z * ez;
  float r = length(perp);
  vec3 u = r > 1e-6 ? perp / r : vec3(1.0, 0.0, 0.0);
  float th = atan(r, z);
  vec2 L = lensAt(vec2(clamp(length(w) / R_IN, 0.0, 1.0), th / PI));
  vec3 S = uC + R_OUT * (sin(L.x) * u + cos(L.x) * ez);
  vec3 d = S - uEye;
  float ds = length(d);
  return uEye + d / ds * (ds + L.y);
}
`

/** Reveal and dissolve of a miniature: up to four build intervals (start, length, dissolve, -). */
export const REVEAL = /* glsl */ `
uniform vec4 uIv[4];
uniform vec2 uHR;
uniform float uTime;
float liftDelay(vec3 p) {
  float h = clamp((p.y - uHR.x) / (uHR.y - uHR.x), 0.0, 1.0);
  return 0.9 * (1.0 - h) + 0.12 * (sin(p.x * 23.0 + p.z * 17.0) * 0.5 + 0.5);
}
// x: visible, y: glow from being freshly built or about to lift
vec2 reveal(vec3 L, float key) {
  float n = hash13(floor(L * 240.0));
  float vis = 0.0, glow = 0.0;
  for (int k = 0; k < 4; k++) {
    vec4 iv = uIv[k];
    if (iv.x > 1e8) continue;
    float rt = iv.x + key * iv.y;
    float dt = iv.z + liftDelay(L);
    float on = step(rt + n * 0.3, uTime) * step(uTime, dt + n * 0.2);
    vis = max(vis, on);
    glow = max(glow, on * (exp(-max(uTime - rt, 0.0) * 2.2) + 0.8 * smoothstep(dt - 0.45, dt, uTime)));
  }
  return vec2(vis, glow);
}
`

export const MESH_VS = /* glsl */ `
${CONST}
${LENS}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec3 aCol;
layout(location = 3) in float aMat;
layout(location = 4) in float aKey;
layout(location = 5) in float aAO;
layout(location = 6) in float aSub;
out vec3 vW;
out vec3 vN;
out vec3 vCol;
out vec3 vL;
flat out int vMat;
out float vKey;
out float vAO;
out float vSub;
// 2 draws the scene upside down in a pond's ice; it is still lit where it really stands
uniform int uMode;
uniform float uIceY;
void main() {
  vec3 P = uC + uRot * aPos;
  vW = P;
  vN = uRot * aNrm;
  vCol = aCol;
  vL = aPos;
  vMat = int(aMat + 0.5);
  vKey = aKey;
  vAO = aAO;
  vSub = aSub;
  vec3 Q = aPos;
  if (uMode == 2) Q.y = 2.0 * uIceY - Q.y;
  gl_Position = uVP * vec4(lensMap(uC + uRot * Q), 1.0);
}
`

export const MESH_FS = /* glsl */ `
${COMMON}
${LIGHTS}
${REVEAL}
uniform vec3 uEye;
uniform highp sampler2DShadow uShadow;
uniform mat4 uSVP;
uniform float uLightsOn;
uniform mat3 uRot;
uniform vec3 uC;
// a pond's passes: 0 plain, 1 the ice marking where it shows, 2 its reflection, 3 the ice over it
uniform int uMode;
uniform float uIceY;
in vec3 vW;
in vec3 vN;
in vec3 vCol;
in vec3 vL;
flat in int vMat;
in float vKey;
in float vAO;
in float vSub;
layout(location = 0) out vec4 o;

float shadowAt(vec3 P, vec3 N) {
  vec4 s = uSVP * vec4(P + N * 0.006, 1.0);
  vec3 q = s.xyz / s.w * 0.5 + 0.5;
  if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)))) return 1.0;
  float r = 0.0;
  const vec2 k[4] = vec2[](vec2(-0.7, -0.3), vec2(0.4, -0.8), vec2(0.8, 0.5), vec2(-0.3, 0.9));
  for (int i = 0; i < 4; i++) r += texture(uShadow, vec3(q.xy + k[i] / 1024.0 * 1.6, q.z - 0.0015));
  return r * 0.25;
}

// lumps, crust and grain of settled snow, as height in local units
float snowH(vec3 p) {
  return vnoise3(p * 13.0) * 0.006 + vnoise3(p * 47.0) * 0.0017 + vnoise3(p * 160.0) * 0.00045;
}

// one layer of loose flakes against the glass: x how far inside its flake (below 0 in the gap round it),
// y the flake's own random, zw its cell; off is where this point sits from the flake's centre
vec4 flakeCells(vec2 p, float per, out vec2 off) {
  vec2 ip = floor(p), fp = fract(p);
  float d1 = 8.0, d2 = 8.0;
  vec2 c1 = vec2(0.0);
  off = vec2(0.0);
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 c = ip + g;
      c.x = mod(c.x, per);
      vec2 r = g + vec2(hash12(c), hash12(c + 17.31)) * 0.9 + 0.05 - fp;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; c1 = c; off = -r; }
      else if (d < d2) d2 = d;
    }
  // some flakes lie loose, smaller than their cell, so the pile shows gaps here and there
  float h = hash12(c1 + 9.3);
  return vec4(sqrt(d2) - sqrt(d1) - (h < 0.4 ? 0.04 + 0.4 * h : -0.2), hash12(c1 + 5.17), c1);
}

void main() {
  vec2 rv = reveal(vL, vKey);
  if (rv.x < 0.5) discard;
  bool mirror = uMode == 2;
  // what lies under the ice is never in its reflection
  if (mirror && vL.y < uIceY) discard;
  vec3 eye = uEye;
  if (mirror) {
    vec3 el = transpose(uRot) * (uEye - uC);
    el.y = 2.0 * uIceY - el.y;
    eye = uC + uRot * el;
  }
  if (uMode == 1) {
    // where nothing stands behind the pond it shows the room overhead, until the reflection covers it
    vec3 Vi = normalize(uEye - vW);
    o = vec4(envL(reflect(-Vi, uRot * vec3(0.0, 1.0, 0.0)), 2.5) * 0.9, 1.0);
    return;
  }
  vec3 N = normalize(vN);
  // needles are lit as a volume of foliage, so their normals are not flipped per side; and a mirror
  // turns every triangle over
  if (gl_FrontFacing == mirror && vMat != 6) N = -N;
  if (vMat == 0) {
    const float e = 0.0012;
    float h0 = snowH(vL);
    vec3 g = vec3(snowH(vL + vec3(e, 0.0, 0.0)), snowH(vL + vec3(0.0, e, 0.0)), snowH(vL + vec3(0.0, 0.0, e))) - h0;
    g = uRot * (g / e);
    N = normalize(N - (g - N * dot(g, N)));
  }
  float packed = 0.0, pile = 1.0, flakeId = 0.5;
  if (vMat == 0 && vSub > 0.0) {
    // below the drift line the snow is seen side-on through the glass: a loose pile of single flakes,
    // the nearest pressed to the glass, the layer behind showing through their gaps, and shade deeper in
    packed = smoothstep(0.0, 0.012, vSub);
    float ang = atan(vL.x, vL.z) / (2.0 * PI);
    vec2 wob = (vec2(vnoise3(vL * 47.0), vnoise3(vL * 47.0 + 7.0)) - 0.5) * 0.7;
    // whole numbers of flakes round the wall, so each layer closes without a seam
    vec2 oa, ob;
    vec4 fa = flakeCells(vec2(ang * 240.0, vL.y / 0.02) + wob, 240.0, oa);
    vec4 fb = flakeCells(vec2(ang * 200.0 + 0.5, vL.y / 0.024 + 0.37) - wob, 200.0, ob);
    float na = smoothstep(0.0, 0.08, fa.x), nb = smoothstep(0.0, 0.08, fb.x);
    bool inA = na > 0.5;
    vec2 own = inA ? fa.zw : fb.zw + 63.1;
    flakeId = inA ? fa.y : fb.y;
    vec3 tilt = vec3(hash12(own + 2.3), hash12(own + 7.9), hash12(own + 4.1)) - 0.5;
    // each flake catches the light along its upper edge and shades its own lower edge
    float edge = dot(inA ? oa : ob, normalize(vec2(tilt.x * 1.2, 1.0)));
    pile = mix(1.0, mix(mix(0.4, 0.72, nb), 1.0, na) * clamp(1.0 + 0.42 * edge, 0.72, 1.2), packed);
    N = normalize(N + uRot * tilt * 0.6 * packed);
  }
  vec3 V = normalize(eye - vW);
  vec3 alb = vCol;
  float rough = 0.85, f0 = 0.03, metal = 0.0, sparkle = 0.0, frost = 0.0;
  vec3 emit = vec3(0.0);
  int m = vMat;
  if (m == 0) {
    alb *= 0.86 + 0.14 * vnoise3(vL * 70.0);
    sparkle = 1.0;
    rough = mix(0.6, 0.32, packed);
  } else if (m == 1) {
    float f = fract(vL.y / 0.0185);
    float grain = vnoise3(vL * vec3(9.0, 120.0, 9.0));
    alb *= mix(0.4, 1.0, smoothstep(0.0, 0.1, f)) * (0.82 + 0.3 * grain);
    rough = 0.7;
  } else if (m == 2) {
    alb *= 0.8 + 0.4 * vnoise3(vL * 160.0);
  } else if (m == 3) {
    vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0), N) + 1e-4);
    float row = vL.y / 0.0115;
    float col = dot(vL, t) / 0.026 + 0.5 * floor(row);
    float mortar = min(smoothstep(0.0, 0.1, fract(row)) * smoothstep(1.0, 0.9, fract(row)), smoothstep(0.0, 0.06, fract(col)) * smoothstep(1.0, 0.94, fract(col)));
    alb = mix(vec3(0.42, 0.4, 0.37), alb * (0.75 + 0.5 * hash13(floor(vec3(col, row, 0.0)))), mortar);
  } else if (m == 4) {
    rough = 0.45; f0 = 0.04;
  } else if (m == 5) {
    float fl = 0.85 + 0.15 * vnoise3(vL * 30.0 + uTime * 0.3);
    emit = vCol * vec3(1.0, 0.8, 0.567) * 1.5 * fl * uLightsOn;
    alb *= 0.2;
  } else if (m == 6) {
    alb *= 0.6 + 0.8 * vnoise3(vL * 210.0);
    rough = 0.6; f0 = 0.035;
  } else if (m == 7) {
    alb *= 0.7 + 0.5 * vnoise3(vL * vec3(40.0, 200.0, 40.0));
  } else if (m == 8) {
    rough = 0.12; f0 = 0.5; metal = 0.65;
  } else if (m == 9) {
    emit = vCol * 3.6 * uLightsOn;
  } else if (m == 10) {
    emit = vCol * 3.2 * uLightsOn;
    metal = 1.0; rough = 0.3; f0 = 0.8;
  } else if (m == 11) {
    rough = 0.35; f0 = 0.04;
  } else if (m == 12) {
    rough = 0.45; f0 = 0.3; metal = 0.6;
  } else if (m == 13) {
    alb *= 0.6 + 0.6 * vnoise3(vL * 45.0) * vnoise3(vL * 9.0 + 3.0);
  } else if (m == 14) {
    rough = 0.08; f0 = 0.04;
    emit = vec3(0.05, 0.06, 0.07);
  } else if (m == 15) {
    emit = vCol * 3.5 * uLightsOn;
  } else if (m == 16) {
    rough = 0.4; f0 = 0.04;
  } else if (m == 17) {
    float fl = 0.75 + 0.4 * vnoise3(vec3(vL.xz * 37.0, uTime * 4.0));
    emit = vCol * 4.6 * fl * uLightsOn;
    alb *= 0.1;
  } else if (m == 18) {
    // black ice, frosted along the shore and scored with pale skate marks
    float e = vSub + 0.07 * (vnoise3(vL * 40.0) - 0.5);
    float n = vnoise3(vL * vec3(14.0, 1.0, 14.0) + 4.0);
    float marks = (1.0 - smoothstep(0.0, 0.025, abs(n - 0.5))) * smoothstep(0.95, 0.75, e);
    frost = max(smoothstep(0.9, 1.0, e), 0.25 * marks);
    alb = mix(vec3(0.05, 0.075, 0.1) * vCol, vec3(0.82, 0.86, 0.92), frost);
    rough = mix(0.04, 0.5, frost);
    f0 = 0.02;
  }

  // light
  float ao = vAO;
  vec3 diff = (m == 0 ? mix(shIrr(N), shIrr(vec3(0.0, 1.0, 0.0)), 0.4) : shIrr(N)) * ao;
  vec3 cell = floor(vL * 420.0);
  float glintOn = sparkle * step(0.9, hash13(cell)) * (1.0 - 0.6 * packed);
  vec3 fn = normalize(vec3(hash13(cell + 1.7), hash13(cell + 3.1), hash13(cell + 5.3)) * 2.0 - 1.0 + N * 1.2);
  vec3 glint = vec3(0.0);
  vec3 spec = vec3(0.0);
  vec3 F0 = mix(vec3(f0), alb, metal);
  float a2 = max(rough * rough, 0.004);
  float sh = shadowAt(vW, N);
  {
    vec3 Ld = normalize(uKeyDir);
    float nl = dot(N, Ld);
    float wrap = m == 0 ? (nl + 0.25) / 1.25 : nl;
    diff += uKeyCol * max(wrap, 0.0) * sh / PI;
    vec3 H = normalize(Ld + V);
    float nh = max(dot(N, H), 0.0);
    float D = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
    spec += uKeyCol * D * 0.25 * max(nl, 0.0) * sh;
  }
  vec3 sss = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uNL) break;
    vec3 lp = uLights[i * 2].xyz;
    vec3 lc = uLights[i * 2 + 1].rgb;
    vec3 dl = lp - vW;
    float d2 = dot(dl, dl);
    vec3 Ld = dl * inversesqrt(d2);
    float nl = dot(N, Ld);
    float wrap = m == 0 || m == 6 ? (nl + 0.35) / 1.35 : nl;
    vec3 E = lc / (d2 + 0.0015);
    diff += E * max(wrap, 0.0) * mix(1.0, ao, 0.5);
    vec3 H = normalize(Ld + V);
    float nh = max(dot(N, H), 0.0);
    float D = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
    spec += E * D * 0.25 * max(nl, 0.0);
    glint += E * pow(max(dot(reflect(-V, fn), Ld), 0.0), 90.0);
    // windows and lamps glow through the pile from the snow they light, broad and soft
    if (packed > 0.0) sss += lc / (d2 + 0.05) * exp(-1.5 * sqrt(d2));
  }
  float nv = max(dot(N, V), 0.0);
  if (m == 18) {
    // the reflection is already drawn under the ice; the ice blends over it, its Fresnel deciding how much
    // shows. Seen as low as the pond is, ice gives back about a fifth: the snow and the church come back
    // dim over the black, and only the windows and lamps come back bright
    float Fr = (0.04 + 0.7 * pow(1.0 - nv, 5.0)) * (1.0 - frost);
    vec3 c = alb * diff * (1.0 - Fr) + spec * 0.6;
    c += vec3(1.0, 0.6, 0.26) * rv.y * 0.3;
    o = vec4(c, Fr);
    return;
  }
  // needles are thin and matte: no grazing mirror, which drew the core cone's outline
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - nv, 5.0) * (m == 6 ? 0.1 : 1.0);
  vec3 R = reflect(-V, N);
  vec3 envSpec = envL(R, rough * 7.0) * ao;
  if (m == 0) {
    // light landing on top of the drift soaks down through the packed flakes, fading and cooling with depth
    float fromTop = exp(-vSub / 0.14);
    // and the brass collar and the base shade the bottom of the pile
    float collar = smoothstep(COLLAR_Y - 0.01, COLLAR_Y + 0.2, vL.y);
    vec3 top = shIrr(vec3(0.0, 1.0, 0.0)) + uKeyCol * max(normalize(uKeyDir).y, 0.0) / PI * 0.6;
    // each flake faces its own way: some catch the light from above and the room, some sit in their neighbours' shade
    float face = clamp(0.84 + 0.42 * (dot(N, normalize(vec3(0.0, 0.8, 0.0) + V)) - 0.6), 0.6, 1.12);
    vec3 soak = max(diff, top * mix(0.8, 1.3, fromTop)) * face * mix(0.42, 1.0, collar);
    soak += sss * vec3(1.0, 0.86, 0.7) * 3.0 * exp(-vSub / 0.12);
    diff = mix(diff, soak * pile, packed);
    alb *= mix(vec3(1.0), mix(vec3(0.9, 0.93, 0.97), vec3(1.0), fromTop), packed);
    alb *= mix(1.0, 0.8 + 0.3 * flakeId, packed);
    envSpec = mix(envSpec, vec3(dot(envSpec, vec3(0.3, 0.55, 0.15))) * 0.6 * pile, packed);
    // snow scatters cool in its own shade
    float lit = clamp(dot(diff, vec3(0.3, 0.5, 0.2)) * 1.4, 0.0, 1.0);
    alb *= mix(vec3(0.9, 0.94, 1.0), vec3(1.0), lit);
  }
  vec3 col = alb * diff * (1.0 - metal) + (spec + envSpec) * F;
  if (glintOn > 0.0) {
    float g = pow(max(dot(reflect(-V, fn), normalize(uKeyDir)), 0.0), 90.0);
    col += glintOn * (g * 1.6 * sh * uKeyCol + glint * 0.35);
  }
  if (m == 0) {
    // glitter in the snow: a few facets catch the room as the globe turns
    vec3 Vl = transpose(uRot) * V;
    float tw = step(0.994, hash13(cell * 1.31 + floor(Vl * 9.0) * 17.0));
    col += tw * (shIrr(vec3(0.0, 1.0, 0.0)) * 2.5 + uKeyCol * 0.4) * (0.4 + 0.6 * nv);
  }
  col += emit;
  // freshly landed light is grainy and follows the surface, so the form still reads under it
  float gr = hash13(floor(vL * 900.0));
  col += vec3(1.0, 0.6, 0.26) * rv.y * (0.2 + 0.8 * gr * gr) * (0.3 + 0.7 * nv) * 0.75;
  o = vec4(col, 1.0);
}
`

export const SHADOW_VS = /* glsl */ `
uniform mat4 uSVP;
uniform vec3 uC;
uniform mat3 uRot;
layout(location = 0) in vec3 aPos;
layout(location = 4) in float aKey;
out vec3 vL;
out float vKey;
void main() {
  vL = aPos;
  vKey = aKey;
  gl_Position = uSVP * vec4(uC + uRot * aPos, 1.0);
}
`

export const SHADOW_FS = /* glsl */ `
${COMMON}
${REVEAL}
in vec3 vL;
in float vKey;
out vec4 o;
void main() {
  if (reveal(vL, vKey).x < 0.5) discard;
  o = vec4(0.0);
}
`

/** Closed-form grain path. Mirrored exactly by grains.ts. */
export const GRAIN_PATH = /* glsl */ `
const float A_BLEND = 0.8;
const float POUR_BLEND = 1.8;
const float SETTLE = 1.3;
uniform float uDrift;   // 1 while time runs, 0 under reduced motion
float Fw(float tau) { tau = max(tau, 0.0); return tau < SETTLE ? tau * tau / (2.0 * SETTLE) : tau - 0.5 * SETTLE; }
// seed: rw yw phase size; A: start t0; B: target tL; C: omega kind startLanded entering
vec3 grainPath(float t, vec4 sd, vec4 A, vec4 B, vec4 C, float lag, out float state) {
  if (t < A.w) { state = C.z > 0.5 ? 2.0 : 0.0; return A.xyz; }
  float a = smoothstep(A.w, A.w + (C.w > 0.5 ? POUR_BLEND : A_BLEND), t);
  float b = smoothstep(B.w - SETTLE, B.w, t);
  float f = a * (1.0 - b);
  float th = atan(B.x, B.z) - C.x * Fw(B.w - t) + lag * f;
  float yw = sd.y + 0.07 * sin(t * 0.9 + sd.z * 6.2832);
  float r = mix(mix(length(A.xz), sd.x, a), length(B.xz), b);
  float y = mix(mix(A.y, yw, a), B.y, b);
  float ph = sd.z * 6.2832;
  vec3 turb = vec3(sin(t * 1.3 + ph * 3.0), 0.6 * sin(t * 1.1 + ph * 5.0), sin(t * 1.7 + ph * 7.0)) * 0.025 * f;
  y += turb.y;
  r = min(r, sqrt(max(R_IN * R_IN - y * y, 0.0)) - 0.035 * f);
  state = t < B.w ? 1.0 : 2.0;
  vec3 q = vec3(r * sin(th) + turb.x, y, r * cos(th) + turb.z);
  if (C.y > 2.5 && t > B.w) {
    // light that never lands rides a slow current round the globe, rising and sinking a little
    float s = t - B.w;
    float ang = atan(B.x, B.z) + uDrift * (0.05 + 0.08 * sd.w) * Fw(s);
    float yy = B.y + uDrift * 0.06 * (1.0 - cos(s * (0.11 + 0.12 * sd.z)));
    float rr = min(length(B.xz), sqrt(max(R_IN * R_IN - yy * yy, 0.0)) - 0.04);
    q = vec3(rr * sin(ang), yy, rr * cos(ang));
  }
  return q;
}
// brightness of a grain in each state; C.z holds 1 + the kind it rested as
float restBase(float kind) { return kind > 1.5 ? 0.15 : kind > 0.5 ? 0.6 : 0.0; }
float restGlow(float kind, float tw, float since) {
  if (kind > 1.5) return 0.12 * tw * tw + 1.4 * exp(-since * 3.0);
  if (kind > 0.5) return 0.55 * tw + 1.2 * exp(-since * 2.0);
  return 1.6 * exp(-since * 3.0);
}
float grainGlow(float t, vec4 sd, vec4 A, vec4 B, vec4 C, float state) {
  float tw = 0.75 + 0.25 * sin(t * (3.0 + sd.z * 4.0) + sd.z * 40.0);
  if (state < 0.5) return 0.0;
  if (state < 1.5) {
    float g = C.w > 0.5 ? smoothstep(A.w, A.w + 0.4, t) : 1.0;
    if (C.z > 0.5) g = mix(restBase(C.z - 1.0), 1.0, smoothstep(A.w, A.w + 0.25, t));
    return g * (0.8 + 0.2 * tw) * (1.0 + 0.6 * smoothstep(B.w - 0.4, B.w, t));
  }
  if (t < A.w) return restGlow(C.z - 1.0, tw, 99.0);
  if (C.y > 2.5) {
    float sl = 0.5 + 0.5 * sin(t * (0.5 + 0.8 * sd.z) + sd.z * 40.0);
    float rest = 0.3 + 0.5 * sl * sl;
    return rest + (1.5 - rest) * exp(-(t - B.w) * 1.5);
  }
  return restGlow(C.y, tw, t - B.w);
}
`

export const GRAIN_VS = /* glsl */ `
${CONST}
${LENS}
${GRAIN_PATH}
uniform float uTime;
uniform float uLag;
uniform vec2 uPx;      // 2 / drawing buffer size
uniform float uSize;   // sprite radius in device pixels
uniform float uFadeAll;
layout(location = 0) in vec4 aSeed;
layout(location = 1) in vec4 aA;
layout(location = 2) in vec4 aB;
layout(location = 3) in vec4 aC;
out vec2 vQ;
out float vB;
out vec3 vTint;
out float vK;
void main() {
  float state;
  vec3 p = grainPath(uTime, aSeed, aA, aB, aC, uLag, state);
  float b = grainGlow(uTime, aSeed, aA, aB, aC, state) * uFadeAll;
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  if (b < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float kind = uTime < aA.w && aC.z > 0.5 ? aC.z - 1.0 : aC.y;
  bool drifting = kind > 2.5 && state > 1.5;
  // a few big soft orbs among many fine grains, and most of them dim
  float h = fract(aSeed.z * 13.7 + aSeed.w * 3.1);
  float sz = exp2((aSeed.w - 0.5) * 1.6) * (drifting ? 1.3 : state > 1.5 ? 0.8 : 1.0);
  b *= 0.4 + 1.6 * h * h * h;
  // the jets leaving the nozzle are the brightest light in the globe, so the currents read from the top down
  if (state < 1.5) b *= 0.6 + 0.75 * exp(-length(p - vec3(0.0, 0.78, 0.0)) * 3.5);
  vec4 c = uVP * vec4(lensMap(uC + uRot * p), 1.0);
  // a short exposure: grains in a current draw a streak along it
  float st0;
  vec3 pp = grainPath(uTime - 0.02, aSeed, aA, aB, aC, uLag, st0);
  vec4 cp = uVP * vec4(lensMap(uC + uRot * pp), 1.0);
  vec2 dv = (c.xy / c.w - cp.xy / cp.w) / uPx;
  float len = length(dv);
  vec2 dir = len > 1e-3 ? dv / len : vec2(1.0, 0.0);
  float s = uSize * sz;
  float k = min(len * 0.5, s * 5.0) / s;
  c.xy += (dir * q.x * s * (1.0 + k) + vec2(-dir.y, dir.x) * q.y * s) * uPx * c.w;
  gl_Position = c;
  vQ = q;
  vK = k;
  vB = b / (1.0 + 0.7 * k);
  vTint = mix(vec3(1.0, 0.5, 0.17), vec3(1.0, 0.74, 0.45), aSeed.w);
  if (kind > 1.5 && kind < 2.5) vTint = vec3(0.85, 0.9, 1.0);
}
`

export const GRAIN_FS = /* glsl */ `
in vec2 vQ;
in float vB;
in vec3 vTint;
in float vK;
out vec4 o;
void main() {
  float ax = max(abs(vQ.x) * (1.0 + vK) - vK, 0.0);
  float d = ax * ax + vQ.y * vQ.y;
  if (d > 1.0) discard;
  float core = exp(-d * 9.0);
  float halo = exp(-d * 3.0) * 0.35;
  o = vec4(vTint * vB * (core * 2.6 + halo) * 1.3, 0.0);
}
`

export const FLAKE_VS = /* glsl */ `
${COMMON}
${LENS}
${LIGHTS}
uniform float uTime;
uniform float uLag;
uniform vec2 uPx;
uniform float uSize;
uniform float uAmount;
uniform vec4 uKick[4];   // event time, strength
uniform float uSwirl0;   // swirl left behind by kicks that have been retired
uniform vec2 uFlakeDof;  // focus distance, aperture in pixels
layout(location = 0) in vec4 aF;   // x z y0 speed
layout(location = 1) in vec4 aG;   // sway phase, size, tumble rate, -
out vec2 vQ;
out vec3 vColF;
out float vA;
out vec4 vShape;   // rotation (cos, sin), how far the chip is turned edge-on, sharpness
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  float t = uTime;
  float top = 0.8, bot = -0.52;
  float span = top - bot;
  float y = bot + mod(aF.z - aF.w * t - bot, span);
  float swirl = uSwirl0, lift = 0.0;
  for (int k = 0; k < 4; k++) {
    float e = t - uKick[k].x;
    if (e < 0.0 || uKick[k].y <= 0.0) continue;
    swirl += uKick[k].y * 2.2 * (1.0 - exp(-e / 0.9));
    lift += uKick[k].y * 0.9 * e * exp(-e / 0.7);
  }
  float th = atan(aF.x, aF.y) + sin(t * 0.4 + aG.x) * 0.08 + swirl + uLag * 0.6;
  float r = length(aF.xy);
  y = bot + mod(y + lift - bot, span);
  r = min(r, sqrt(max(R_IN * R_IN - y * y, 0.0)) - 0.03);
  vec3 p = vec3(r * sin(th), y, r * cos(th));
  p.x += sin(t * 0.7 + aG.x * 3.0) * 0.012;
  float edge = smoothstep(0.0, 0.08, y - bot) * smoothstep(0.0, 0.08, top - y);
  vA = uAmount * edge;
  if (vA < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 P = uC + uRot * p;
  vec3 light = shIrr(vec3(0.0, 1.0, 0.0)) * 0.9 + uKeyCol * 0.12;
  for (int i = 0; i < 16; i++) {
    if (i >= uNL) break;
    vec3 dl = uLights[i * 2].xyz - P;
    light += uLights[i * 2 + 1].rgb / (dot(dl, dl) + 0.002) * 0.7;
  }
  // flat chips tumble, so each one catches the light and loses it again; one in three is glossy enough
  // to flash for an instant as it turns square to the light
  float tumble = abs(sin(t * aG.z + aG.x * 5.0));
  float glossy = step(0.67, fract(aG.x * 13.7));
  vColF = light * (0.35 + 0.75 * tumble * tumble + glossy * 1.6 * pow(tumble, 90.0));
  vec4 c = uVP * vec4(lensMap(P), 1.0);
  float px = uSize * aG.y;
  float rpx = max(px, uFlakeDof.y * abs(c.w - uFlakeDof.x) / c.w);
  vA *= px * px / (rpx * rpx);
  float spin = aG.x * 6.2832 + t * aG.z * 0.45;
  vShape = vec4(cos(spin), sin(spin), 0.28 + 0.72 * abs(cos(t * aG.z * 0.8 + aG.x * 7.0)), px / rpx);
  // The water squeezes everything toward the rim radially but hardly around it, so a chip near the rim
  // is drawn flattened along the radius by the lens's own local stretch.
  vec3 ez = normalize(uEye - uC);
  vec3 w = P - uC;
  vec3 perp = w - dot(w, ez) * ez;
  float pr = length(perp);
  vec3 ur = pr > 1e-4 ? perp / pr : vec3(1.0, 0.0, 0.0);
  vec4 cr = uVP * vec4(lensMap(P - ur * 0.03), 1.0);
  vec4 ct = uVP * vec4(lensMap(P + cross(ez, ur) * 0.03), 1.0);
  vec2 s0 = c.xy / c.w / uPx;
  vec2 dr = s0 - cr.xy / cr.w / uPx;
  float lr = length(dr);
  float squash = clamp(lr / max(length(ct.xy / ct.w / uPx - s0), 1e-4), 0.3, 1.0);
  vec2 ar = lr > 1e-4 ? dr / lr : vec2(1.0, 0.0);
  vec2 off = q * rpx;
  off += ar * dot(off, ar) * (squash - 1.0);
  c.xy += off * uPx * c.w;
  gl_Position = c;
  vQ = q;
}
`

export const FLAKE_FS = /* glsl */ `
in vec2 vQ;
in vec3 vColF;
in float vA;
in vec4 vShape;
out vec4 o;
void main() {
  // in focus, a flake is a flat, ragged chip turning in the water; out of focus, a soft disc
  vec2 q = mat2(vShape.x, -vShape.y, vShape.y, vShape.x) * vQ;
  float k = smoothstep(0.35, 0.9, vShape.w);
  q.y /= mix(1.0, vShape.z, k);
  float an = atan(q.y, q.x);
  float rag = 1.0 + k * (0.16 * sin(an * 3.0 + vShape.x * 5.0) + 0.1 * sin(an * 5.0 - vShape.y * 7.0));
  float d = dot(q, q) * rag * rag;
  // the chip's outline is softened over about a pixel, whatever its size
  float w = clamp(fwidth(d) * 1.5, 0.3, 1.0);
  if (d > 1.0) discard;
  float a = mix(smoothstep(1.0, 0.25, d), smoothstep(1.0, 1.0 - w, d), k) * vA * 0.9 * mix(1.0, 0.75 + 0.25 * vShape.z, k);
  o = vec4(vColF * a, a);
}
`

export const FULL_VS = /* glsl */ `
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

/** A screen triangle on the far plane: under a pond's stencil it sets the depth back, so its reflection can draw. */
export const FAR_VS = /* glsl */ `
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.99999, 1.0);
}
`
export const FAR_FS = /* glsl */ `
layout(location = 0) out vec4 o;
void main() { o = vec4(0.0); }
`

/** Disc blur of the room for the out-of-focus background; run once. */
export const BOKEH_FS = /* glsl */ `
${COMMON}
in vec2 vUv;
out vec4 o;
uniform float uRad;
uniform float uLod;
void main() {
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  float s = max(sin(vUv.y * PI), 0.08);
  for (int i = 0; i < 96; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / 96.0);
    float a = fi * 2.39996;
    vec2 off = vec2(cos(a) / s * 0.5, sin(a)) * r * uRad;
    vec3 c = textureLod(uEnv, vUv + off, uLod).rgb;
    acc += c;
    wsum += 1.0;
  }
  o = vec4(acc / wsum, 1.0);
}
`

/** Table, base and room as one lit exterior, with the globe's light spilling on to them. */
export const EXTERIOR = /* glsl */ `
${COMMON}
${LIGHTS}
uniform vec3 uEye;
uniform vec3 uC;
uniform sampler2D uCaustic;
uniform vec3 uGlow;       // average light leaving the globe
uniform vec2 uRing;       // arrival ring at the seal: spread (radians from the front), brightness
uniform float uFocus;
// alpha carries a signed blur amount, (d - focus) / d, which survives MSAA averaging; the room is pre-blurred, so 0
float sOf(float d) { return (d - uFocus) / d; }
float sphereHit(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + r * r;
  if (h < 0.0) return -1.0;
  return -b - sqrt(h);
}
// soft occlusion of a ray by the globe and the base, for shadows on the table
float occlusion(vec3 p, vec3 d, float soft) {
  vec3 oc = p - uC;
  float b = dot(oc, d);
  vec3 cl = oc - d * b;
  float dist = length(cl);
  float o1 = b < 0.0 ? smoothstep(R_OUT - soft, R_OUT + soft, dist) : 1.0;
  // base: a cylinder of radius ~0.9 between the table and the collar
  float tb = (COLLAR_Y - p.y) / max(d.y, 1e-3);
  vec3 q = p + d * clamp(tb * 0.5, 0.0, 10.0);
  float rq = length(q.xz - uC.xz);
  float o2 = d.y > 0.0 ? smoothstep(0.86 - soft, 0.86 + soft * 1.5, rq) : 1.0;
  return o1 * o2;
}
vec3 globeLight(vec3 p, vec3 n) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uNL) break;
    vec3 lp = uLights[i * 2].xyz;
    vec3 dl = lp - p;
    float d2 = dot(dl, dl);
    vec3 Ld = dl * inversesqrt(d2);
    float nl = max(dot(n, Ld), 0.0);
    // the base blocks only below the collar; light leaving through the glass sides passes
    acc += uLights[i * 2 + 1].rgb / (d2 + 0.02) * nl * (0.35 + 0.65 * occlusion(p, Ld, 0.2)) * 0.9;
  }
  return acc;
}
// the pixel footprint on the table, in table units. Only the pass that sees the table directly knows
// it; reflections and refractions keep this default and get the averaged figure.
vec2 tableFw = vec2(1.0);
// A flat-sawn walnut board, its grain running away from the camera. It was cut a little off the log's
// axis, so its rings meet the face as long arches about a pith off to the left and as nearly parallel
// stripes away from it. Each year darkens from earlywood to latewood and snaps light again at the next;
// a few leave a strong line, most a faint one; open pores are drawn out along the grain. Detail finer
// than the footprint fades to its average, so the figure is crisp where the camera is focused, blurs with
// the depth of field, and never shimmers.
float tableGrain(vec2 q, vec2 fw) {
  float wob = vnoise2(vec2(q.x * 0.5, q.y * 0.25)) * 0.5 + vnoise2(vec2(q.x * 1.8, q.y * 0.7)) * 0.08;
  vec2 rc = vec2(q.x + 2.2, 1.2 + q.y * 0.12 + wob);
  float rr = length(rc) * 6.5;
  rr += 0.6 * vnoise2(vec2(rr * 0.4, 7.3));
  float rrW = 6.5 * (abs(rc.x) * fw.x + abs(rc.y) * fw.y) / length(rc);
  float fr = fract(rr);
  float late = smoothstep(0.2, 0.95, fr) * smoothstep(1.0, 0.965, fr);
  late *= mix(0.25, 1.0, vnoise2(vec2(floor(rr) * 1.7, 0.5)));
  late = mix(late, 0.26, smoothstep(0.25, 0.8, rrW));
  float tone = vnoise2(vec2(q.x * 0.8, q.y * 0.15));
  float pore = smoothstep(0.6, 0.85, vnoise2(vec2(q.x * 220.0, q.y * 25.0)));
  pore = mix(pore, 0.18, smoothstep(0.35, 0.95, max(fw.x * 220.0, fw.y * 25.0)));
  return clamp(0.62 - 0.38 * late + (tone - 0.5) * 0.45 - 0.14 * pore, 0.0, 1.0);
}
// grained below 1 is the table seen through the water: the lens shrinks it, so only the broad figure
// shows, fading out toward the rim
vec3 shadeTable(vec3 p, vec3 V, float grained) {
  vec3 n = vec3(0.0, 1.0, 0.0);
  float grain = 0.51;
  if (grained > 0.0) grain = mix(0.51, tableGrain(p.xz, grained >= 1.0 ? tableFw : vec2(1.0)), min(grained, 1.0));
  vec3 alb = mix(vec3(0.05, 0.026, 0.014), vec3(0.11, 0.058, 0.03), grain);
  float dc = length(p.xz - uC.xz);
  float ao = mix(0.18, 1.0, smoothstep(0.96, 1.5, dc)) * mix(0.75, 1.0, smoothstep(1.0, 2.6, dc));
  vec3 Ld = normalize(uKeyDir);
  float sh = occlusion(p, Ld, 0.05 + 0.04 * length(p - uC));
  vec3 caus = texture(uCaustic, (p.xz - uC.xz) / 6.0 + 0.5).rgb;
  vec3 col = alb * (shIrr(n) * ao + uKeyCol * max(Ld.y, 0.0) * sh / PI + uKeyCol * caus * 0.8 / PI);
  col += alb * globeLight(p, n) * ao * 1.4;
  // satin finish: a blurred reflection of the room and the globe
  vec3 R = reflect(-V, n);
  float F = fresnel(dot(n, V), 0.04);
  vec3 refl = envL(R, 5.5);
  float t = sphereHit(p, R, uC, R_OUT);
  if (t > 0.0) {
    vec3 hp = p + R * t;
    float side = smoothstep(COLLAR_Y - 0.05, COLLAR_Y + 0.1, hp.y);
    refl = mix(refl * 0.6, uGlow * 1.2 + refl * 0.4, side);
  }
  float rb = length((p + R * clamp((COLLAR_Y - p.y) / max(R.y, 1e-3) * 0.5, 0.0, 10.0)).xz - uC.xz);
  refl *= mix(0.15, 1.0, smoothstep(0.75, 1.0, rb));
  col += refl * F * ao;
  // the foot's rounded lip closes on the table at r 0.97, leaving a crease no light reaches
  col *= mix(0.03, 1.0, smoothstep(0.975, 1.035, dc));
  float far = smoothstep(4.0, 14.0, length(p.xz - uC.xz));
  return mix(col, envL(normalize(p - uEye), 4.0) * 0.6, far);
}
vec4 cubic(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x, w = 6.0 - x - y - z;
  return vec4(x, y, z, w) * (1.0 / 6.0);
}
vec3 bicubic(sampler2D t, vec2 uv) {
  vec2 res = vec2(textureSize(t, 0));
  uv = uv * res - 0.5;
  vec2 f = fract(uv);
  uv -= f;
  vec4 xc = cubic(f.x), yc = cubic(f.y);
  vec4 c = uv.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = (c + vec4(xc.yw, yc.yw) / s) / res.xxyy;
  vec3 s0 = texture(t, off.xz).rgb, s1 = texture(t, off.yz).rgb, s2 = texture(t, off.xw).rgb, s3 = texture(t, off.yw).rgb;
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}
`

export const BG_FS = /* glsl */ `
${EXTERIOR}
uniform sampler2D uBg;
uniform float uBgLift;
uniform mat4 uInvVP;
uniform mat4 uVP;
in vec2 vUv;
layout(location = 0) out vec4 o;
void main() {
  vec4 b = uInvVP * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 ro = uEye;
  vec3 rd = normalize(b.xyz / b.w - ro);
  float t = rd.y < 0.0 ? (TABLE_Y + uC.y - ro.y) / rd.y : -1.0;
  vec3 p = ro + rd * t;
  // taken before the branch, where derivatives are still defined
  tableFw = fwidth(p.xz);
  vec3 room = bicubic(uBg, equirect(normalize(rd + vec3(0.0, uBgLift, 0.0)))) * uRoom;
  // the far edge of the table is well behind the focus, so it melts into the room
  float e = t > 0.0 ? smoothstep(TABLE_BACK - 0.9, TABLE_BACK + 0.7, p.z - uC.z) : 0.0;
  if (e > 0.0) {
    o = vec4(mix(room, shadeTable(p, -rd, 1.0), e), e * sOf(t));
    vec4 cp = uVP * vec4(p, 1.0);
    gl_FragDepth = clamp(cp.z / cp.w * 0.5 + 0.5, 0.0, 1.0);
  } else {
    o = vec4(room, 0.0);
    gl_FragDepth = 1.0;
  }
}
`

export const BASE_VS = /* glsl */ `
uniform mat4 uVP;
uniform vec3 uC;
uniform mat3 uRot;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec3 aCol;
layout(location = 3) in float aMat;
out vec3 vW;
out vec3 vN;
out vec3 vL;
out vec3 vCol;
flat out int vMat;
void main() {
  vec3 P = uC + uRot * aPos;
  vW = P;
  vN = uRot * aNrm;
  vL = aPos;
  vCol = aCol;
  vMat = int(aMat + 0.5);
  gl_Position = uVP * vec4(P, 1.0);
}
`

export const BASE_FS = /* glsl */ `
${EXTERIOR}
in vec3 vW;
in vec3 vN;
in vec3 vL;
in vec3 vCol;
flat in int vMat;
layout(location = 0) out vec4 o;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vW);
  float nv = max(dot(N, V), 0.0);
  vec3 R = reflect(-V, N);
  vec3 Ld = normalize(uKeyDir);
  float sh = occlusion(vW + N * 0.01, Ld, 0.06);
  vec3 col;
  // what a reflection sees: the room, or the glowing globe above, or the table below. The clear coat is
  // not a perfect mirror, and on a curved surface the reflection is filtered by how fast it sweeps.
  float lodR = clamp(log2(max(length(fwidth(R)) * 163.0, 1.0)) + 1.6, 0.0, 7.0);
  vec3 envR = envL(R, lodR);
  float tg = sphereHit(vW, R, uC, R_OUT);
  if (tg > 0.0 && (vW + R * tg).y > COLLAR_Y) envR = uGlow * 1.3 + envR * 0.3;
  if (R.y < 0.0) {
    float tt = (TABLE_Y + uC.y - vW.y) / R.y;
    vec3 q = vW + R * tt;
    if (q.z - uC.z > TABLE_BACK) envR = shadeTable(q, -R, 1.0);
  }
  vec3 spill = globeLight(vW, N);
  // walnut turned from a face-grain block: its growth rings are wide cylinders lying across the block, so
  // the lathe profile cuts them into arches on the sides and ovals where it rounds over
  vec2 rc = vec2(1.9 - vL.y - 0.12 * vL.x, vL.z - 0.25);
  float rr = length(rc) * 17.0 + vnoise2(vec2(vL.x * 1.7, rc.x * 2.0)) * 1.1 + vnoise2(vec2(vL.x * 6.0, rc.y * 5.0)) * 0.15;
  // no two years grow the same width
  rr += 0.5 * vnoise2(vec2(rr * 0.35, 3.1));
  float rrW = fwidth(rr);
  if (vMat == 21) {
    // brass: turned, lacquered, a little worn
    float ring = vnoise2(vec2(vL.y * 900.0, 0.0));
    float rough = 0.18 + 0.1 * ring;
    vec3 F0 = vec3(0.98, 0.74, 0.38) * (0.85 + 0.15 * ring);
    vec3 F = F0 + (1.0 - F0) * pow(1.0 - nv, 5.0);
    vec3 blur = envL(R, 2.5 + rough * 6.0);
    if (tg > 0.0 && (vW + R * tg).y > COLLAR_Y) blur = uGlow * 1.3 + blur * 0.3;
    if (R.y < 0.0 && (vW.z + R.z * (TABLE_Y + uC.y - vW.y) / R.y) - uC.z > TABLE_BACK) blur = envR;
    vec3 H = normalize(Ld + V);
    float a2 = rough * rough;
    float nh = max(dot(N, H), 0.0);
    float D = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
    col = F * (blur + uKeyCol * D * 0.25 * max(dot(N, Ld), 0.0) * sh + spill * 0.5);
  } else if (vMat == 20) {
    // walnut: open grain under a clear coat. Each year darkens from its earlywood to its latewood and
    // snaps light again at the next, averaged out where the rings crowd too close to draw
    float fr = fract(rr);
    float late = smoothstep(0.2, 0.95, fr) * smoothstep(1.0, 0.965, fr);
    late = mix(late, 0.42, smoothstep(0.25, 0.8, rrW));
    float tone = vnoise2(vec2(vL.x * 1.3, length(rc) * 2.0));
    float grain = clamp(0.66 - 0.32 * late + (tone - 0.5) * 0.45, 0.0, 1.0);
    // pores, drawn out along the grain
    float pore = vnoise2(vec2(vL.x * 40.0, rr * 14.0));
    vec3 alb = mix(vec3(0.06, 0.03, 0.016), vec3(0.2, 0.105, 0.05), grain) * (0.88 + 0.12 * pore);
    vec3 diff = alb * (shIrr(N) + uKeyCol * max(dot(N, Ld), 0.0) * sh / PI + spill);
    float F = fresnel(nv, 0.045);
    vec3 H = normalize(Ld + V);
    float nh = max(dot(N, H), 0.0);
    float a2 = 0.03;
    float D = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
    col = diff + F * (envR + uKeyCol * D * 0.25 * max(dot(N, Ld), 0.0) * sh);
    // where the foot meets the table no light gets in, and its underside must not mirror the table it sits on
    col *= mix(0.06, 1.0, smoothstep(0.002, 0.016, vW.y - uC.y - TABLE_Y));
  } else {
    col = vCol * (shIrr(N) + spill) + fresnel(nv, 0.04) * envR * 0.5;
    float ang = abs(atan(vW.x - uC.x, vW.z - uC.z));
    col += vec3(1.0, 0.75, 0.4) * uRing.y * 6.0 * smoothstep(uRing.x + 0.25, uRing.x - 0.05, ang);
  }
  o = vec4(col, sOf(length(vW - uEye)));
}
`

/**
 * The glass: an analytic trace of the outer sphere, the shell and the water,
 * reading the interior image where the refracted ray finds the miniature.
 */
export const GLASS_FS = /* glsl */ `
${EXTERIOR}
uniform sampler2D uExt;     // exterior colour, a = signed blur
uniform sampler2D uInt;     // interior colour, a = coverage
uniform vec4 uIntR;         // where the interior target sits on screen: x, y, w, h in screen uv
uniform sampler2D uBg;      // the room as the page draws it
uniform float uBgLift;
uniform mat4 uInvVP;
uniform mat4 uVP;
uniform mat3 uRot;
uniform float uWeave;       // 0..1 arrival of the glass
uniform float uTime;
uniform vec2 uRes;
in vec2 vUv;
layout(location = 0) out vec4 o;

vec2 sph(vec3 ro, vec3 rd, float r) {
  vec3 oc = ro - uC;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + r * r;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
// where a ray that has left the globe meets the table; past the table's edge it sees the sky colour given
vec3 tableOr(vec3 p, vec3 d, vec3 sky, bool lit, float grain) {
  float t = d.y < 0.0 ? (TABLE_Y + uC.y - p.y) / d.y : -1.0;
  if (t <= 0.0) return sky;
  vec3 q = p + d * t;
  float e = smoothstep(TABLE_BACK - 0.9, TABLE_BACK + 0.7, q.z - uC.z);
  if (e <= 0.0) return sky;
  float rq = length(q.xz - uC.xz);
  vec3 c;
  // the base hides the table under the globe
  if (rq < 1.0) c = vec3(0.05, 0.028, 0.016) * (shIrr(normalize(vec3(q.x - uC.x, 0.4, q.z - uC.z))) + uGlow);
  else if (lit) c = shadeTable(q, -d, grain);
  else {
    vec3 alb = mix(vec3(0.05, 0.026, 0.014), vec3(0.11, 0.058, 0.03), tableGrain(q.xz, vec2(1.0)));
    c = alb * (shIrr(vec3(0.0, 1.0, 0.0)) * mix(0.25, 1.0, smoothstep(0.96, 1.5, rq)) + uGlow * 0.6);
  }
  return mix(sky, c, e);
}
// a faint reflection: the room's own light, and the table without its key light
vec3 outside(vec3 p, vec3 d, float lod) { return tableOr(p, d, envL(d, lod), false, 0.0); }
// What the water shows through the back of the globe: the lit table and the room, turned upside down by
// the lens. The water ball focuses the room about a radius behind the glass, close to where the camera
// is focused, so the room comes through sharp (lod >= 0) while around the globe it is out of focus.
vec3 backdrop(vec3 p, vec3 d, float lod, float grain) {
  vec3 dl = normalize(d + vec3(0.0, uBgLift, 0.0));
  vec3 sky = lod < 0.0 ? bicubic(uBg, equirect(dl)) * uRoom : envL(dl, lod);
  return tableOr(p, d, sky, true, grain);
}

void main() {
  vec4 ext = texture(uExt, vUv);
  vec4 b = uInvVP * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 ro = uEye;
  vec3 rd = normalize(b.xyz / b.w - ro);
  // Everything that needs screen derivatives is worked out before the first branch. The outer hit
  // is continued past the silhouette (to the ray's closest approach) so neighbouring pixels agree.
  vec3 oc0 = ro - uC;
  float bq = dot(oc0, rd);
  vec3 cl = oc0 - bq * rd;
  float dp = length(cl);
  float cover = clamp((R_OUT - dp) / max(fwidth(dp), 1e-5), 0.0, 1.0);
  float t1h = -bq - sqrt(max(R_OUT * R_OUT - dp * dp, 0.0));
  vec3 P1 = ro + rd * t1h;
  vec3 n1 = normalize(P1 - uC);
  // the glass sits in the collar: a soft cut, one pixel wide
  float py = P1.y - uC.y - (COLLAR_Y + 0.004);
  cover *= clamp(py / max(fwidth(py), 1e-5) + 0.5, 0.0, 1.0);
  vec3 r1 = reflect(rd, n1);
  // The mirrored room is filtered by how fast the reflection sweeps across this pixel (163 texels per
  // radian). That rate is worked out from the pixel's size at the globe rather than from fwidth(r1):
  // r1 turns fastest at the silhouette, where a 2x2 quad half on and half off the glass gave each quad
  // its own blur and drew the edge as a row of dashes.
  float pxW = length(fwidth(cl));
  float c1 = max(dot(-rd, n1), 0.0);
  float lodR = clamp(log2(max(2.0 * pxW / max(c1, 0.03) * 163.0, 1.0)), 0.0, 7.0);
  // The camera is always above the collar, so the base never stands in front of the glass.
  if (cover <= 0.0 || t1h < 0.0) { o = ext; return; }
  // the water's image of the room shrinks fastest toward the rim, so it is filtered harder there
  float kb = clamp(dp / R_OUT, 0.0, 1.0);
  float lodW = 0.6 + 3.4 * smoothstep(0.55, 0.98, kb);
  float grainW = 0.85 * (1.0 - smoothstep(0.45, 0.85, kb));

  // arrival: the glass is spun up from the collar in a rising helix
  vec3 lp = transpose(uRot) * (P1 - uC);
  float hgt = (lp.y - COLLAR_Y) / (1.0 - COLLAR_Y);
  float ang = atan(lp.x, lp.z) / (2.0 * PI) + 0.5;
  const float turns = 3.0;
  float front = uWeave * (turns + 1.15) / turns;
  float u = hgt * turns - ang;
  float sAbove = (floor(u) + 1.0 + ang) / turns;
  float shown = smoothstep(front + 0.01, front - 0.05, sAbove);
  float kn = floor(u + 0.5);
  float sN = (kn + ang) / turns;
  float thread = exp(-pow(abs(u - kn) / turns * 150.0, 2.0)) * exp(-max(front - sN, 0.0) * 7.0) * step(sN, front);
  thread *= 1.0 - smoothstep(0.92, 1.0, uWeave);

  float F1 = fresnel(c1, 0.04);
  vec3 refl = outside(P1, r1, lodR);
  // reflections of the table and the warm room are strongest low on the globe
  vec3 t1 = refract(rd, n1, 1.0 / N_GLASS);
  vec2 h2 = sph(P1, t1, R_IN);
  vec3 col;
  vec3 tint = vec3(0.93, 0.97, 0.95);
  vec4 inner = texture(uInt, (vUv - uIntR.xy) / uIntR.zw);
  if (h2.x > 0.0) {
    vec3 P2 = P1 + t1 * h2.x;
    vec3 n2 = (P2 - uC) / R_IN;
    bool water = (P2.y - uC.y) < WATER_Y;
    float eta = water ? N_GLASS / N_WATER : N_GLASS;
    // normals passed to refract() face against the ray
    vec3 t2 = refract(t1, n2, eta);
    float c2 = max(dot(-t1, n2), 0.0);
    float F2 = dot(t2, t2) < 0.5 ? 1.0 : fresnel(c2, water ? 0.003 : 0.04);
    // light that passes straight through the water and out of the back
    vec3 behind;
    if (dot(t2, t2) < 0.5) {
      behind = outside(P2, reflect(t1, n2), 2.5) * 0.8;
    } else {
      vec2 h3 = sph(P2, t2, R_IN);
      vec3 P3 = P2 + t2 * max(h3.y, 0.0);
      vec3 dir = t2;
      // the water surface seen from below is a mirror past the critical angle
      float tw = (WATER_Y + uC.y - P2.y) / t2.y;
      if (water && t2.y > 0.0 && tw < h3.y) {
        vec3 Pw = P2 + t2 * tw;
        float cw = abs(t2.y);
        float Fw = cw < 0.66 ? 1.0 : fresnel(cw, 0.02);
        dir = reflect(t2, vec3(0.0, -1.0, 0.0));
        behind = (outside(Pw, vec3(dir.x, -abs(dir.y), dir.z), 3.0) * 0.5 + uGlow * 0.25) * Fw + backdrop(Pw, t2, lodW, grainW) * (1.0 - Fw);
      } else {
        vec3 n3 = (P3 - uC) / R_IN;
        vec3 t3 = refract(dir, -n3, water ? N_WATER / N_GLASS : 1.0 / N_GLASS);
        if (dot(t3, t3) < 0.5) t3 = reflect(dir, n3);
        vec2 h4 = sph(P3, t3, R_OUT);
        vec3 P4 = P3 + t3 * max(h4.y, 0.0);
        vec3 t4 = refract(t3, -(P4 - uC) / R_OUT, N_GLASS);
        if (dot(t4, t4) < 0.5) t4 = t3;
        // the water is a ball lens: the lit table and the room behind the globe come through it upside down
        behind = backdrop(P4, t4, lodW, grainW) * tint * 0.9;
        if (P3.y - uC.y < COLLAR_Y + 0.02) behind = vec3(0.03, 0.02, 0.012) + uGlow * 0.15;
      }
    }
    vec3 through = inner.rgb + behind * (1.0 - inner.a);
    // Near the rim the light reaches the back of the glass at a grazing angle and much of it is reflected
    // back in, so a squeezed mirror copy of what lies just inside the rim hugs the edge.
    if (water) {
      float cx = sqrt(max(1.0 - kb * kb, 0.0));
      float Fx = (0.04 + 0.96 * pow(1.0 - cx, 5.0)) * smoothstep(0.88, 0.93, kb);
      if (Fx > 0.002) {
        vec4 cc = uVP * vec4(uC, 1.0);
        vec2 cuv = cc.xy / cc.w * 0.5 + 0.5;
        float km = 0.9 - (kb - 0.9) * 1.3;
        vec4 im = textureLod(uInt, (cuv + (vUv - cuv) * (km / max(kb, 1e-3)) - uIntR.xy) / uIntR.zw, 0.0);
        through = mix(through, im.rgb + behind * (1.0 - im.a), Fx);
      }
    }
    // the inside of the glass mirrors the lit water near the rim
    vec3 innerRefl = uGlow * 0.5 + outside(P2, reflect(t1, n2), 2.0) * 0.4;
    col = mix(through, innerRefl, F2) * tint;
  } else {
    // a ray that only crosses the shell: the thick, dark-and-bright rim
    vec2 hx = sph(P1, t1, R_OUT);
    vec3 P3 = P1 + t1 * max(hx.y, 0.0);
    vec3 n3 = (P3 - uC) / R_OUT;
    vec3 t3 = refract(t1, -n3, N_GLASS);
    if (dot(t3, t3) < 0.5) t3 = reflect(t1, -n3);
    col = backdrop(P3, t3, -1.0, 0.0) * tint * tint * 0.9 + uGlow * 0.08;
  }
  col = col * (1.0 - F1) + refl * F1;
  // the key light glints twice: once off the outer surface and once off the inner
  vec3 Ld = normalize(uKeyDir);
  vec3 Hh = normalize(Ld - rd);
  float g1 = pow(max(dot(n1, Hh), 0.0), 900.0) * 40.0;
  col += uKeyCol * g1 * uRoom;
  float a = shown * cover;
  vec3 shownCol = mix(ext.rgb, col, a);
  shownCol += vec3(1.0, 0.72, 0.38) * thread * 5.0 * cover;
  // the miniature, not the glass in front of it, decides the blur where it shows
  float dist = length(P1 - uEye) + 0.6 * clamp(inner.a, 0.0, 1.0) * shown;
  o = vec4(shownCol, mix(ext.a, sOf(dist), a));
}
`

/** Bright-pass and downsample for bloom (13 taps). */
export const DOWN_FS = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uThresh;
in vec2 vUv;
out vec4 o;
vec3 s(vec2 off) { return texture(uSrc, vUv + off * uTexel).rgb; }
void main() {
  vec3 c = s(vec2(0.0)) * 0.125;
  c += (s(vec2(-1.0, -1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0, 1.0))) * 0.125;
  c += (s(vec2(-2.0, -2.0)) + s(vec2(2.0, -2.0)) + s(vec2(-2.0, 2.0)) + s(vec2(2.0, 2.0))) * 0.03125;
  c += (s(vec2(-2.0, 0.0)) + s(vec2(2.0, 0.0)) + s(vec2(0.0, -2.0)) + s(vec2(0.0, 2.0))) * 0.0625;
  if (uThresh > 0.0) {
    float l = max(c.r, max(c.g, c.b));
    float k = max(l - uThresh, 0.0);
    k = k * k / (k + 0.5 * uThresh + 1e-4);
    c *= k / max(l, 1e-4);
    c = min(c, vec3(60.0));
  }
  o = vec4(c, 1.0);
}
`

export const UP_FS = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 o;
void main() {
  vec3 c = vec3(0.0);
  c += texture(uSrc, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
  c += texture(uSrc, vUv + vec2(0.0, -1.0) * uTexel).rgb * 2.0;
  c += texture(uSrc, vUv + vec2(1.0, -1.0) * uTexel).rgb;
  c += texture(uSrc, vUv + vec2(-1.0, 0.0) * uTexel).rgb * 2.0;
  c += texture(uSrc, vUv).rgb * 4.0;
  c += texture(uSrc, vUv + vec2(1.0, 0.0) * uTexel).rgb * 2.0;
  c += texture(uSrc, vUv + vec2(-1.0, 1.0) * uTexel).rgb;
  c += texture(uSrc, vUv + vec2(0.0, 1.0) * uTexel).rgb * 2.0;
  c += texture(uSrc, vUv + vec2(1.0, 1.0) * uTexel).rgb;
  o = vec4(c / 16.0, 1.0);
}
`

/** Half-resolution depth-of-field gather; alpha of the source is the signed blur (d - focus) / d. */
export const DOF_FS = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uAperture;
uniform float uMaxR;
in vec2 vUv;
out vec4 o;
float coc(float s) { return clamp(uAperture * abs(s), 0.0, uMaxR); }
void main() {
  vec4 c0 = texture(uSrc, vUv);
  float r0 = coc(c0.a);
  vec3 acc = c0.rgb;
  float wsum = 1.0;
  for (int i = 0; i < 28; i++) {
    float fi = float(i) + 0.5;
    float rr = sqrt(fi / 28.0) * uMaxR;
    float a = fi * 2.39996;
    vec4 c = texture(uSrc, vUv + vec2(cos(a), sin(a)) * rr * uTexel);
    float rc = coc(c.a);
    // a sample contributes if its own blur reaches this pixel, or this pixel's blur reaches it
    float w = smoothstep(rr - 1.0, rr + 0.5, max(min(rc, r0 + 1.0), c.a < c0.a ? rc : 0.0));
    acc += c.rgb * w;
    wsum += w;
  }
  o = vec4(acc / wsum, r0);
}
`

export const FINAL_FS = /* glsl */ `
uniform sampler2D uSrc;
uniform sampler2D uDof;
uniform sampler2D uBloom;
uniform float uBloomK;
uniform float uExpo;
uniform float uAperture;
uniform float uMaxR;
uniform vec2 uRes;
in vec2 vUv;
out vec4 o;
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float coc(float s) { return clamp(uAperture * abs(s), 0.0, uMaxR); }
void main() {
  vec4 s = texture(uSrc, vUv);
  vec4 d = texture(uDof, vUv);
  float r = coc(s.a);
  vec3 c = mix(s.rgb, d.rgb, smoothstep(0.4, 1.6, max(r, d.a)));
  c += texture(uBloom, vUv).rgb * uBloomK;
  vec2 q = vUv - 0.5;
  c *= 1.0 - dot(q, q) * 0.55;
  c = aces(c * uExpo);
  c = pow(c, vec3(1.0 / 2.2));
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  c += (n - 0.5) / 255.0;
  o = vec4(c, 1.0);
}
`
