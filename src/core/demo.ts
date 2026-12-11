import type { SplatSample, TrackState, Vec3 } from './types';

const room: SplatSample[] = [];
const add = (target: SplatSample[], position: Vec3, color: Vec3, radius: number, dynamic = false, confidence = 0.83) => target.push({ position, color, radius, dynamic, confidence });

function boxSurface(center: Vec3, size: Vec3, color: Vec3, step = 0.08): void {
  for (let axis = 0; axis < 3; axis++) {
    const a = (axis + 1) % 3, b = (axis + 2) % 3;
    for (const sign of [-1, 1]) for (let u = -size[a] / 2; u <= size[a] / 2; u += step) for (let v = -size[b] / 2; v <= size[b] / 2; v += step) {
      const p = [...center] as Vec3;
      p[axis] += sign * size[axis] / 2; p[a] += u; p[b] += v;
      const shade = axis === 1 && sign > 0 ? 1.1 : (axis === 0 ? 0.79 : 0.92);
      add(room, p, color.map(c => c * shade) as Vec3, step * 0.73, false, 0.83);
    }
  }
}

// A deterministic synthetic room for inspecting the renderer with no camera permission.
for (let x = -2.8; x <= 2.8; x += 0.10) for (let z = -5; z <= -0.6; z += 0.10) {
  const check = (Math.floor(x / 0.6) + Math.floor(z / 0.6)) % 2 === 0;
  add(room, [x, 0, z], check ? [0.33, 0.42, 0.47] : [0.24, 0.34, 0.40], 0.072, false, 0.70);
}
for (let x = -2.8; x <= 2.8; x += 0.10) for (let y = 0.12; y <= 2.8; y += 0.10) {
  if (x > -1.85 && x < -0.4 && y > 0.95 && y < 2.3) continue;
  add(room, [x, y, -5], [0.30 + y * 0.025, 0.44 + y * .022, 0.51 + y * .025], 0.069, false, 0.68);
}
for (let z = -4.9; z <= -1; z += 0.10) for (let y = 0.12; y <= 2.8; y += 0.10) {
  add(room, [-2.8, y, z], [0.26, 0.34, 0.46], 0.061, false, 0.61);
}
boxSurface([-1.13, 1.63, -5.015], [1.4, 1.25, 0.02], [0.26, 0.60, 0.67], 0.092);
for (const y of [1, 2.25]) boxSurface([-1.13, y, -4.96], [1.52, 0.06, 0.06], [0.54, 0.73, 0.75], 0.045);
for (const x of [-1.87, -1.13, -0.39]) boxSurface([x, 1.63, -4.96], [0.06, 1.28, 0.06], [0.54, 0.73, 0.75], 0.045);
boxSurface([1.6, 0.64, -4.15], [1.6, 0.1, 0.75], [0.62, 0.49, 0.38], 0.065);
for (const x of [0.9, 2.3]) for (const z of [-4.43, -3.9]) boxSurface([x, 0.31, z], [0.06, 0.62, 0.06], [0.26, 0.30, 0.36], 0.08);
boxSurface([1.55, 1, -4.3], [0.63, 0.48, 0.05], [0.31, 0.59, 0.62], 0.045);
boxSurface([-2.05, 0.2, -3.75], [0.4, 0.4, 0.4], [0.43, 0.34, 0.29], 0.07);
for (let leaf = 0; leaf < 7; leaf++) {
  const angle = leaf * 2.4;
  for (let t = 0; t <= 1; t += 0.06) for (let side = -1; side <= 1; side += 0.4) {
    add(room, [-2.05 + Math.cos(angle) * 0.34 * t + Math.sin(angle) * side * 0.11 * Math.sin(t * Math.PI), 0.36 + 0.85 * t - 0.34 * t * t, -3.75 + Math.sin(angle) * 0.34 * t], [0.30, 0.52 + 0.10 * t, 0.39], 0.04, false, 0.8);
  }
}

function ellipsoid(target: SplatSample[], center: Vec3, radii: Vec3, color: Vec3, density: number): void {
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < density; i++) {
    const y = 1 - (i / (density - 1)) * 2;
    const radius = Math.sqrt(1 - y * y), angle = golden * i;
    const nx = Math.cos(angle) * radius, nz = Math.sin(angle) * radius;
    const brightness = 0.72 + 0.28 * Math.max(0, nz * 0.5 + y * 0.5 + nx * 0.3);
    add(target, [center[0] + nx * radii[0], center[1] + y * radii[1], center[2] + nz * radii[2]], color.map(c => c * brightness) as Vec3, 0.024, true, 0.96);
  }
}

function limb(target: SplatSample[], a: Vec3, b: Vec3, radius: number, color: Vec3): void {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const length = Math.hypot(dx, dy, dz), direction = [dx / length, dy / length, dz / length];
  // Cross with X unless the segment nearly points in X.
  const ref = Math.abs(direction[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1];
  let u = [direction[1] * ref[2] - direction[2] * ref[1], direction[2] * ref[0] - direction[0] * ref[2], direction[0] * ref[1] - direction[1] * ref[0]];
  const ul = Math.hypot(...u); u = u.map(v => v / ul);
  const v = [direction[1] * u[2] - direction[2] * u[1], direction[2] * u[0] - direction[0] * u[2], direction[0] * u[1] - direction[1] * u[0]];
  const steps = Math.max(6, Math.ceil(length / 0.03));
  for (let i = 0; i <= steps; i++) for (let ring = 0; ring < 15; ring++) {
    const t = i / steps, angle = ring / 15 * Math.PI * 2;
    const r = radius * (0.82 + 0.18 * Math.sin(t * Math.PI));
    const p: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) p[k] = a[k] + (b[k] - a[k]) * t + r * (u[k] * Math.cos(angle) + v[k] * Math.sin(angle));
    add(target, p, color.map(c => c * (0.83 + 0.17 * Math.sin(angle))) as Vec3, 0.024, true, 0.95);
  }
}

/** Pass the same monotonic seconds used for ingestion; this is simulation, not camera-derived data. */
export function sampleDemo(time: number): { samples: SplatSample[]; track: TrackState } {
  const p = time * 0.38, gait = time * 3.25;
  const x = Math.sin(p) * 0.84, z = -2.4 + Math.cos(p) * 0.43;
  const bob = Math.sin(gait * 2) * 0.016;
  const position: Vec3 = [x, 0.96 + bob, z];
  const joint = (dx: number, y: number, dz = 0): Vec3 => [x + dx, y + bob, z + dz];
  const joints: Vec3[] = Array.from({ length: 33 }, () => joint(0, 1.65, 0.02));
  joints[0] = joint(0, 1.68, 0.13);
  joints[7] = joint(-0.12, 1.68); joints[8] = joint(0.12, 1.68);
  joints[11] = joint(-0.23, 1.44); joints[12] = joint(0.23, 1.44);
  joints[13] = joint(-0.29, 1.17, Math.sin(gait) * 0.14); joints[14] = joint(0.29, 1.17, -Math.sin(gait) * 0.14);
  joints[15] = joint(-0.28, 0.96, Math.sin(gait) * 0.27); joints[16] = joint(0.28, 0.96, -Math.sin(gait) * 0.27);
  joints[23] = joint(-0.13, 0.96); joints[24] = joint(0.13, 0.96);
  joints[25] = joint(-0.14, 0.54, -Math.sin(gait) * 0.13); joints[26] = joint(0.14, 0.54, Math.sin(gait) * 0.13);
  joints[27] = joint(-0.15, 0.11 + Math.max(0, Math.sin(gait)) * 0.10, -Math.sin(gait) * 0.27);
  joints[28] = joint(0.15, 0.11 + Math.max(0, -Math.sin(gait)) * 0.10, Math.sin(gait) * 0.27);
  joints[29] = [...joints[27]]; joints[30] = [...joints[28]];
  joints[31] = [joints[27][0], joints[27][1] - 0.035, joints[27][2] + 0.15];
  joints[32] = [joints[28][0], joints[28][1] - 0.035, joints[28][2] + 0.15];
  const person: SplatSample[] = [];
  const shirt: Vec3 = [0.46, 0.95, 0.79], pants: Vec3 = [0.38, 0.61, 0.81], skin: Vec3 = [0.98, 0.83, 0.65];
  ellipsoid(person, joint(0, 1.27), [0.24, 0.3, 0.15], shirt, 670);
  ellipsoid(person, joint(0, 1.64), [0.13, 0.17, 0.13], skin, 350);
  ellipsoid(person, joint(0, 0.96), [0.19, 0.15, 0.15], pants, 250);
  limb(person, joint(0, 1.44), joint(0, 1.52), 0.075, skin);
  for (const [a, b, r, color] of [[11,13,0.073,shirt],[12,14,0.073,shirt],[13,15,0.052,skin],[14,16,0.052,skin],[23,25,0.089,pants],[24,26,0.089,pants],[25,27,0.064,pants],[26,28,0.064,pants]] as [number,number,number,Vec3][]) limb(person, joints[a], joints[b], r, color);
  for (const wrist of [15, 16]) ellipsoid(person, joints[wrist], [0.053, 0.075, 0.044], skin, 90);
  for (const ankle of [27, 28]) ellipsoid(person, [joints[ankle][0], joints[ankle][1] - 0.045, joints[ankle][2] + 0.065], [0.078, 0.055, 0.15], [0.66, 0.73, 0.76], 130);
  return { samples: [...room, ...person], track: { position, confidence: 1, timestamp: time, joints } };
}
