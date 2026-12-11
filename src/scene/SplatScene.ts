import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CameraCalibration, FadeSettings, SplatBuffers, TrackState, Vec3 } from '../core/types';
import {
  fitVisibleScene, FLOOR_ARROW, OrientationGuides, REDUCED_MOTION_HALF_LIFE, cameraFrustum, COLOR_MODES, COLOR_RAMPS, GRID_LAYERS, POSE_EDGES, RECENCY_SPAN,
  SCENE_BACKGROUND, TRACK_COLOR, TRACK_RING, viewerFov, VIEW_MAX_DISTANCE,
  VIEW_MIN_DISTANCE, VIEW_OFFSETS, VIEW_TARGET, VIEW_ZOOM_STEP, type ColorMode, type SceneView,
} from './visualization';

const VERTEX = `
attribute float radius;
attribute float born;
attribute float lastSeen;
attribute float fixed;
attribute float confidence;
attribute float dynamic;
uniform float uNow;
uniform float uHalfLife;
uniform float uMotionHalfLife;
uniform float uFadeIn;
uniform float uSize;
uniform float uProjectionScale;
uniform float uColorMode;
uniform vec2 uDepthRange;
uniform vec3 uDepthColors[3];
uniform vec3 uRecencyColors[3];
varying vec3 vColor;
varying float vOpacity;
varying float vAxisRatio;
varying vec2 vAxis;
vec3 ramp(vec3 first, vec3 middle, vec3 last, float amount) {
  float t = 2.0 * clamp(amount, 0.0, 1.0);
  return t < 1.0 ? mix(first, middle, t) : mix(middle, last, t - 1.0);
}
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  float halfLife = max(0.02, mix(uHalfLife, uMotionHalfLife, dynamic));
  float age = max(0.0, uNow - lastSeen);
  float appear = uFadeIn < 0.001 ? 1.0 : smoothstep(0.0, uFadeIn, max(0.0, uNow - born));
  vOpacity = confidence * appear * mix(exp2(-age / halfLife), 1.0, fixed);
  // Capture RGB and diagnostic ramps are already encoded for an sRGB display.
  vColor = color;
  if (uColorMode == 1.0) {
    float depth = (-position.z - uDepthRange.x) / (uDepthRange.y - uDepthRange.x);
    vColor = ramp(uDepthColors[0], uDepthColors[1], uDepthColors[2], depth);
  } else if (uColorMode == 2.0) {
    vColor = ramp(uRecencyColors[0], uRecencyColors[1], uRecencyColors[2], age / (halfLife * ${RECENCY_SPAN}.0));
  }
  // Perspective projection of an isotropic Gaussian: the footprint stretches radially off axis.
  vec2 slope = view.xy / max(0.1, -view.z);
  vAxisRatio = min(2.0, sqrt(1.0 + dot(slope, slope)));
  vAxis = length(slope) > 0.001 ? normalize(slope) : vec2(1.0, 0.0);
  gl_PointSize = clamp(radius * 2.0 * uSize * uProjectionScale / max(0.1, -view.z) * vAxisRatio, 1.5, 96.0);
  if (view.z > -0.05 || vOpacity < 0.006) gl_PointSize = 0.0;
}`;
const FRAGMENT = `
varying vec3 vColor;
varying float vOpacity;
varying float vAxisRatio;
varying vec2 vAxis;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  uv.y *= -1.0;
  vec2 local = vec2(dot(uv, vAxis), dot(uv, vec2(-vAxis.y, vAxis.x)) * vAxisRatio);
  float d = dot(local, local);
  if (d > 1.0) discard;
  float alpha = exp(-3.35 * d) * (1.0 - smoothstep(0.72, 1.0, d)) * vOpacity * 0.96;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(vColor, alpha);
}`;

const DEFAULT_FADE: FadeSettings = { halfLife: 4, motionHalfLife: 0.65, fadeIn: 0.18, splatSize: 1.5 };
type TrailPoint = { p: Vec3; t: number };

/** Owns one WebGL renderer and one requestAnimationFrame loop. All timestamps are monotonic seconds. */
export class SplatScene {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.05, 60);
  private controls: OrbitControls;
  private geometry = new THREE.BufferGeometry();
  private material: THREE.ShaderMaterial;
  private points: THREE.Points;
  private resizeObserver: ResizeObserver;
  private raf = 0;
  private disposed = false;
  private clockOffset = 0;
  private latestBuffers?: SplatBuffers;
  private gpuCapacity = 0;
  private sortPending = false;
  private dataChanged = false;
  private lastSort = -1;
  private sortDepth = new Float32Array(0);
  private sortIndex = new Uint32Array(0);
  private frames = 0;
  private fpsStart = performance.now();
  private _fps = 0;
  private lastAnimation = performance.now();
  private fade = DEFAULT_FADE;
  private follow = false;
  private skeletonEnabled = true;
  private trailEnabled = true;
  private track?: TrackState;
  private cameraGuide = new THREE.Group();
  private frustumGeometry = new THREE.BufferGeometry();
  private trackRoot = new THREE.Group();
  private skeletonGeometry = new THREE.BufferGeometry();
  private skeletonMaterial = new THREE.LineBasicMaterial({ color: 0xb5f5ce, transparent: true, opacity: 0.72, depthTest: false });
  private skeleton: THREE.LineSegments;
  private markerMaterial = new THREE.LineBasicMaterial({ color: TRACK_COLOR, transparent: true, opacity: 0.95, depthTest: false });
  private marker: THREE.LineLoop;
  private trailGeometry = new THREE.BufferGeometry();
  private trailMaterial: THREE.ShaderMaterial;
  private trail: THREE.Line;
  private trailPoints: TrailPoint[] = [];
  private reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  private followDelta = new THREE.Vector3();

  private guides: OrientationGuides;
  private reduceTrails = false;

  constructor(private container: HTMLElement) {
    this.guides = new OrientationGuides(container);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setClearColor(SCENE_BACKGROUND, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute('aria-label', 'Interactive three-dimensional splat scene. Drag to orbit, scroll to zoom.');
    this.canvas.setAttribute('role', 'img');
    this.canvas.dataset.renderer = 'gpu';
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    container.appendChild(this.canvas);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, vertexColors: true, transparent: true,
      depthWrite: false, depthTest: true, blending: THREE.NormalBlending,
      uniforms: {
        uNow: { value: 0 }, uHalfLife: { value: 4 }, uMotionHalfLife: { value: 0.65 },
        uFadeIn: { value: 0.18 }, uSize: { value: 1.5 }, uProjectionScale: { value: 500 },
        uColorMode: { value: COLOR_MODES.rgb }, uDepthRange: { value: new THREE.Vector2(0.5, 5) },
        uDepthColors: { value: COLOR_RAMPS.depth.map(color => new THREE.Vector3(...color)) },
        uRecencyColors: { value: COLOR_RAMPS.recency.map(color => new THREE.Vector3(...color)) },
      },
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 1;
    this.scene.add(this.points);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = !this.reducedMotion;
    this.controls.dampingFactor = 0.09;
    this.controls.minDistance = VIEW_MIN_DISTANCE;
    this.controls.maxDistance = VIEW_MAX_DISTANCE;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.addEventListener('change', () => { this.sortPending = true; });
    this.setView('orbit');

    for (const { segments, color, opacity } of GRID_LAYERS) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments.flat(2), 3));
      this.scene.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })));
    }
    const arrow = new THREE.BufferGeometry().setFromPoints(FLOOR_ARROW.flat().map(point => new THREE.Vector3(...point)));
    this.scene.add(new THREE.LineSegments(arrow, new THREE.LineBasicMaterial({ color: 0xace0d6 })));
    const cameraMaterial = new THREE.LineBasicMaterial({ color: 0x96c5c1, transparent: true, opacity: 0.77, depthWrite: false });
    const cameraBody = new THREE.BoxGeometry(0.18, 0.12, 0.10);
    const cameraEdges = new THREE.EdgesGeometry(cameraBody);
    cameraBody.dispose();
    this.cameraGuide.add(new THREE.LineSegments(cameraEdges, cameraMaterial));
    this.cameraGuide.add(new THREE.LineSegments(this.frustumGeometry, cameraMaterial));
    this.setCameraGuide(1.4, 65);
    this.scene.add(this.cameraGuide);

    const circle = TRACK_RING.map(point => new THREE.Vector3(...point));
    this.marker = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(circle), this.markerMaterial);
    this.marker.renderOrder = 4;
    this.scene.add(this.marker);
    this.marker.visible = false;
    this.skeletonGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(POSE_EDGES.length * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.skeleton = new THREE.LineSegments(this.skeletonGeometry, this.skeletonMaterial);
    this.skeleton.frustumCulled = false;
    this.skeleton.renderOrder = 5;
    this.trackRoot.add(this.skeleton);
    this.trackRoot.visible = false;
    this.scene.add(this.trackRoot);

    this.trailMaterial = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false,
      uniforms: { uNow: { value: 0 } },
      vertexShader: `attribute float time; varying float vAge; uniform float uNow; void main(){ vAge = max(0.0,uNow-time); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying float vAge; void main(){ float a=exp(-vAge*.29); if(a<.02)discard; vec3 c=mix(vec3(.65,.96,.79),vec3(.95,.63,.36),min(1.0,vAge/7.0)); gl_FragColor=vec4(c,a*.8); }`,
    });
    this.trail = new THREE.Line(this.trailGeometry, this.trailMaterial);
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 3;
    this.scene.add(this.trail);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.animate();
  }

  get fps(): number { return this._fps; }

  setCameraGuide(height: number, horizontalFov: number): void {
    this.cameraGuide.position.y = height;
    const points = cameraFrustum(horizontalFov).flat(2);
    const attribute = this.frustumGeometry.getAttribute('position');
    if (attribute) {
      (attribute.array as Float32Array).set(points);
      attribute.needsUpdate = true;
    } else {
      this.frustumGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    }
    this.frustumGeometry.computeBoundingSphere();
  }

  setColorMode(mode: ColorMode, near: number, far: number): void {
    this.material.uniforms.uColorMode.value = COLOR_MODES[mode];
    this.material.uniforms.uDepthRange.value.set(near, far);
  }

  update(buffers: SplatBuffers, now: number, fade: FadeSettings): void {
    if (this.disposed) return;
    this.clockOffset = now - performance.now() / 1000;
    this.fade = fade;
    this.latestBuffers = buffers;
    const uniforms = this.material.uniforms;
    uniforms.uNow.value = now;
    uniforms.uHalfLife.value = fade.halfLife;
    uniforms.uMotionHalfLife.value = fade.motionHalfLife;
    uniforms.uFadeIn.value = fade.fadeIn;
    uniforms.uSize.value = fade.splatSize;
    if (this.gpuCapacity < buffers.count || this.gpuCapacity === 0) {
      // Allocate for the cache's bounded arrays once rather than growing GPU buffers every frame.
      if (this.gpuCapacity > 0) this.geometry.dispose();
      this.gpuCapacity = Math.max(1024, buffers.radii.length);
      for (const [name, size] of [['position', 3], ['color', 3], ['radius', 1], ['born', 1], ['lastSeen', 1], ['confidence', 1], ['dynamic', 1], ['fixed', 1]] as const) {
        this.geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(this.gpuCapacity * size), size).setUsage(THREE.DynamicDrawUsage));
      }
      this.sortIndex = new Uint32Array(this.gpuCapacity);
      this.sortDepth = new Float32Array(this.gpuCapacity);
      this.geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(this.gpuCapacity), 1).setUsage(THREE.DynamicDrawUsage));
    }
    const fields: [string, Float32Array, number][] = [['position', buffers.positions, 3], ['color', buffers.colors, 3], ['radius', buffers.radii, 1], ['born', buffers.born, 1], ['lastSeen', buffers.lastSeen, 1], ['confidence', buffers.confidence, 1], ['dynamic', buffers.dynamic, 1], ['fixed', buffers.fixed, 1]];
    for (const [name, array, width] of fields) {
      const attr = this.geometry.getAttribute(name) as THREE.BufferAttribute;
      (attr.array as Float32Array).set(array.subarray(0, buffers.count * width));
      attr.clearUpdateRanges(); attr.addUpdateRange(0, buffers.count * width); attr.needsUpdate = true;
    }
    this.geometry.setDrawRange(0, buffers.count);
    this.sortPending = true;
    this.dataChanged = true;
  }

  setTrack(track?: TrackState): void {
    // Preserve the previous observation so it can visibly fade during a detection gap.
    if (!track || !track.position.every(Number.isFinite)) return;
    const previous = this.track;
    if (previous && track.timestamp < previous.timestamp) return;
    const jump = previous ? Math.hypot(...track.position.map((v, i) => v - previous.position[i])) : 0;
    if (previous && jump > 2) this.clearTrail();
    this.track = track;
    this.marker.position.set(track.position[0], 0, track.position[2]);
    const arr = this.skeletonGeometry.getAttribute('position') as THREE.BufferAttribute;
    if (track.joints && track.joints.length >= 33) {
      let i = 0;
      for (const [a, b] of POSE_EDGES) for (const index of [a, b]) { const p = track.joints[index]; arr.setXYZ(i++, p[0], p[1], p[2]); }
      arr.needsUpdate = true;
      this.skeleton.visible = true;
    } else this.skeleton.visible = false;
    const last = this.trailPoints.at(-1);
    if (!last || (track.timestamp - last.t >= 0.08 && Math.hypot(track.position[0] - last.p[0], track.position[2] - last.p[2]) >= 0.012)) {
      if (last && track.timestamp - last.t > 1.5) this.trailPoints = [];
      this.trailPoints.push({ p: [track.position[0], 0.035, track.position[2]], t: track.timestamp });
      this.trailPoints = this.trailPoints.filter(p => track.timestamp - p.t <= 14).slice(-500);
      this.trailGeometry.setAttribute('position', new THREE.Float32BufferAttribute(this.trailPoints.flatMap(p => p.p), 3));
      this.trailGeometry.setAttribute('time', new THREE.Float32BufferAttribute(this.trailPoints.map(p => p.t), 1));
      this.trailGeometry.setDrawRange(0, this.trailPoints.length);
    }
  }

  setFollow(on: boolean): void { this.follow = on; }
  setSkeleton(on: boolean): void { this.skeletonEnabled = on; }
  setTrail(on: boolean): void { this.trailEnabled = on; this.trail.visible = on; }

  setOrientationGuides(height: number, cameras?: readonly CameraCalibration[]): void {
    this.guides.set(height, cameras);
  }

  setReduceTrails(on: boolean): void {
    this.reduceTrails = on;
  }

  fitScene(): void {
    const fit = fitVisibleScene(this.latestBuffers, performance.now() / 1000 + this.clockOffset, this.displayFade(), this.camera.aspect);
    if (!fit) return;
    const offset = this.camera.position.clone().sub(this.controls.target).setLength(fit.distance);
    this.controls.target.set(...fit.center);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  private displayFade(): FadeSettings {
    return this.reduceTrails ? { ...this.fade, motionHalfLife: Math.min(this.fade.motionHalfLife, REDUCED_MOTION_HALF_LIFE) } : this.fade;
  }

  setView(view: SceneView): void {
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.target.set(...(this.follow && this.track ? this.track.position : VIEW_TARGET));
    this.camera.position.set(...VIEW_OFFSETS[view]).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.controls.enableDamping = damping;
    this.sortPending = true;
  }

  zoomBy(direction: 1 | -1): void {
    const offset = this.camera.position.sub(this.controls.target);
    const distance = offset.length() * Math.pow(VIEW_ZOOM_STEP, -direction);
    offset.setLength(THREE.MathUtils.clamp(distance, VIEW_MIN_DISTANCE, VIEW_MAX_DISTANCE));
    this.camera.position.add(this.controls.target);
    this.controls.update();
    this.sortPending = true;
  }

  clearTrail(): void {
    this.trailPoints = [];
    this.trailGeometry.setDrawRange(0, 0);
    this.track = undefined;
    this.trackRoot.visible = false;
    this.marker.visible = false;
  }

  resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth), height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.fov = viewerFov(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.material.uniforms.uProjectionScale.value = height * this.renderer.getPixelRatio() / (2 * Math.tan(this.camera.fov * Math.PI / 360));
    this.sortPending = true;
  }

  private sort(): void {
    const buffers = this.latestBuffers;
    this.sortPending = false;
    if (!buffers || !buffers.count) return;
    this.camera.updateMatrixWorld();
    const m = this.camera.matrixWorldInverse.elements;
    for (let i = 0; i < buffers.count; i++) {
      this.sortIndex[i] = i;
      const p = i * 3;
      this.sortDepth[i] = -(m[2] * buffers.positions[p] + m[6] * buffers.positions[p + 1] + m[10] * buffers.positions[p + 2] + m[14]);
    }
    const order = this.sortIndex.subarray(0, buffers.count);
    order.sort((a, b) => this.sortDepth[b] - this.sortDepth[a]);
    const index = this.geometry.getIndex()!;
    (index.array as Uint32Array).set(order);
    index.clearUpdateRanges(); index.addUpdateRange(0, buffers.count); index.needsUpdate = true;
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    const time = performance.now(), now = time / 1000 + this.clockOffset;
    const dt = Math.min(0.1, (time - this.lastAnimation) / 1000); this.lastAnimation = time;
    if (document.hidden) return;
    this.material.uniforms.uNow.value = now;
    this.material.uniforms.uMotionHalfLife.value = this.displayFade().motionHalfLife;
    this.trailMaterial.uniforms.uNow.value = now;
    if (this.track) {
      const freshness = Math.pow(0.5, Math.max(0, now - this.track.timestamp) / Math.max(0.15, this.fade.motionHalfLife));
      this.marker.visible = freshness > 0.02;
      this.markerMaterial.opacity = freshness * this.track.confidence * 0.95;
      this.trackRoot.visible = this.skeletonEnabled && freshness > 0.02;
      this.skeletonMaterial.opacity = freshness * this.track.confidence * 0.76;
      if (this.follow && freshness > 0.2) {
        const delta = this.followDelta.set(...this.track.position).sub(this.controls.target).multiplyScalar(this.reducedMotion ? 1 : (1 - Math.exp(-dt * 3)));
        this.controls.target.add(delta); this.camera.position.add(delta);
      }
    }
    this.controls.update();
    // New data can reorder/remove voxels; stale draw indices must never reference pruned samples.
    if (this.sortPending && (this.dataChanged || now - this.lastSort >= 0.12)) { this.sort(); this.lastSort = now; this.dataChanged = false; }
    this.renderer.render(this.scene, this.camera);
    const { clientWidth: width, clientHeight: height } = this.container;
    this.guides.draw(point => {
      const p = new THREE.Vector3(...point).project(this.camera);
      return Math.abs(p.z) <= 1 ? { x: (p.x + 1) * width / 2, y: (1 - p.y) * height / 2 } : null;
    }, width, height);
    this.frames++;
    if (time - this.fpsStart >= 800) { this._fps = this.frames * 1000 / (time - this.fpsStart); this.frames = 0; this.fpsStart = time; }
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.guides.clear();
    this.controls.dispose();
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    this.scene.traverse(object => {
      const renderable = object as THREE.Mesh;
      if (renderable.geometry) geometries.add(renderable.geometry);
      if (renderable.material) for (const material of Array.isArray(renderable.material) ? renderable.material : [renderable.material]) materials.add(material);
    });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
