import * as THREE from 'three';
import type { Surface } from '../core/surfaces';
import { clamp01, rampAt, type ColorMode } from './visualization';

export interface Paint {
  mode: ColorMode;
  near: number;
  far: number;
  dots: number;
}

interface Layer {
  surface: Surface;
  fill: Uint8Array;
  dots: Uint8Array;
}

/** Both renderers consume display RGB. Lighting in the demo is baked into its samples. */
export function paint(surface: Surface, settings: Paint, now: number): Layer {
  const { positions, rgb, points, person, seen } = surface;
  const { mode, near, far } = settings;
  const fill = new Uint8Array(rgb.length), dots = new Uint8Array(rgb.length);
  for (const i of points) {
    const k = 3 * i;
    const l = (rgb[k]*.25 + rgb[k+1]*.6 + rgb[k+2]*.15) / 255;
    if (mode === 'room') {
      if (person) {
        fill[k] = 5 + 60*l; fill[k+1] = 63 + 179*l; fill[k+2] = 54 + 121*l;
      } else {
        const light = Math.min(1, l ** 1.32);
        fill[k] = 6 + light*124; fill[k+1] = 14 + light*187; fill[k+2] = 26 + light*229;
      }
    } else if (mode === 'rgb') {
      for (let c=0;c<3;c++) fill[k+c] = rgb[k+c];
    } else {
      const value = mode === 'depth' ? (-positions[k+2]-near)/(far-near) : seen ? (now-seen[i])/3 : 0;
      const color = rampAt(mode, clamp01(value));
      for (let c=0;c<3;c++) fill[k+c] = 255*color[c]*(.73+.27*l);
    }
    const strength = mode === 'room' ? (person ? .54 : .2 + .5*l) : .12;
    dots[k] = Math.min(255, fill[k]+(person ? 94 : 101)*strength);
    dots[k+1] = Math.min(255, fill[k+1]+172*strength);
    dots[k+2] = Math.min(255, fill[k+2]+(person ? 133 : 227)*strength);
  }
  return { surface, fill, dots };
}

export interface Renderer {
  canvas: HTMLCanvasElement;
  draw(layers: Layer[], camera: THREE.Camera, width: number, height: number, dots: number): void;
  dispose(): void;
}

function geometry() {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }));
  const samples = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({
    vertexColors: true, sizeAttenuation: false, transparent: true, opacity: .83, depthWrite: false,
  }));
  mesh.frustumCulled = samples.frustumCulled = false;
  return { mesh, samples, current: undefined as Layer | undefined };
}

function upload(geo: THREE.BufferGeometry, xyz: Float32Array, colors: Uint8Array, indices: Uint32Array) {
  // Index count changes with each new silhouette. Grow only when required.
  if (!geo.index || geo.index.count < indices.length || geo.attributes.position.count*3 < xyz.length) {
    geo.dispose();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(xyz.length), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(colors.length), 3, true).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(Math.max(1, 2**Math.ceil(Math.log2(indices.length)))), 1).setUsage(THREE.DynamicDrawUsage));
  }
  geo.attributes.position.array.set(xyz);
  geo.attributes.position.needsUpdate = true;
  geo.attributes.color.array.set(colors);
  geo.attributes.color.needsUpdate = true;
  geo.index!.array.set(indices);
  geo.index!.needsUpdate = true;
  geo.setDrawRange(0,indices.length);
}

export class WebGLSurfaceRenderer implements Renderer {
  readonly canvas = document.createElement('canvas');
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private slots: ReturnType<typeof geometry>[] = [];
  private failed = false;

  constructor() {
    const context = this.canvas.getContext('webgl2', { antialias: false, alpha: true });
    if (!context) throw new Error('WebGL2 unavailable');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, context, alpha: true });
    // Bytes are already display encoded. Avoid a second sRGB transfer.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio));
    this.renderer.debug.onShaderError = () => { this.failed = true; };
  }

  draw(layers: Layer[], camera: THREE.Camera, width: number, height: number, dots: number) {
    const ratio = this.renderer.getPixelRatio();
    if (this.canvas.width !== Math.floor(width*ratio) || this.canvas.height !== Math.floor(height*ratio)) this.renderer.setSize(width,height,false);
    while (this.slots.length < layers.length) {
      const slot = geometry();
      this.scene.add(slot.mesh, slot.samples);
      this.slots.push(slot);
    }
    this.slots.forEach((slot,i) => {
      const layer = layers[i];
      slot.mesh.visible = !!layer?.surface.triangles.length;
      slot.samples.visible = !!layer && (dots > 0 || !slot.mesh.visible);
      slot.samples.material.size = Math.max(1, slot.mesh.visible ? dots : 2);
      if (layer && layer !== slot.current) {
        const { positions, points, triangles } = layer.surface;
        upload(slot.mesh.geometry, positions, layer.fill, triangles);
        upload(slot.samples.geometry, positions, layer.dots, points);
        slot.current = layer;
      }
    });
    this.renderer.render(this.scene,camera);
    if (this.failed || this.renderer.getContext().isContextLost()) throw new Error('WebGL draw failed');
  }

  dispose() {
    for (const { mesh, samples } of this.slots) for (const obj of [mesh,samples]) {
      obj.geometry.dispose(); obj.material.dispose();
    }
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
  }
}

/** Canvas fallback rasterizes the same triangles, with an independent depth buffer. */
export class SoftwareSurfaceRenderer implements Renderer {
  readonly canvas = document.createElement('canvas');
  private context = this.canvas.getContext('2d')!;
  constructor() { if (!this.context) throw new Error('Canvas unavailable'); }

  draw(layers: Layer[], camera: THREE.Camera, width: number, height: number, dots: number) {
    const scale = Math.min(1, 1000/width, 850/height);
    const w = Math.round(width*scale), h = Math.round(height*scale);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    const image = this.context.createImageData(w,h), pixels = image.data;
    const depths = new Float32Array(w*h).fill(Infinity);
    const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const v = new THREE.Vector3();
    for (const layer of layers) {
      const { positions, points, triangles } = layer.surface;
      const xy = new Float32Array(positions.length);
      for (const i of points) {
        v.fromArray(positions,3*i).applyMatrix4(matrix);
        xy[3*i] = (v.x+1)*w/2; xy[3*i+1] = (1-v.y)*h/2; xy[3*i+2] = v.z;
      }
      for (let i = 0; i < triangles.length; i+=3) {
        const a=3*triangles[i], b=3*triangles[i+1], c=3*triangles[i+2];
        const ax=xy[a], ay=xy[a+1], bx=xy[b], by=xy[b+1], cx=xy[c], cy=xy[c+1];
        const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
        if (Math.abs(det) < .0001) continue;
        const left=Math.max(0,Math.ceil(Math.min(ax,bx,cx))), right=Math.min(w-1,Math.max(ax,bx,cx));
        const top=Math.max(0,Math.ceil(Math.min(ay,by,cy))), bottom=Math.min(h-1,Math.max(ay,by,cy));
        for (let y=top; y<=bottom; y++) for (let x=left; x<=right; x++) {
          const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det;
          const t=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det;
          const s=1-u-t;
          if (Math.min(u,t,s)<-.0001) continue;
          const z=u*xy[a+2]+t*xy[b+2]+s*xy[c+2], p=y*w+x;
          if (z < -1 || z > 1 || z >= depths[p]) continue;
          depths[p]=z;
          for (let j=0;j<3;j++) pixels[4*p+j]=u*layer.fill[a+j]+t*layer.fill[b+j]+s*layer.fill[c+j];
          pixels[4*p+3]=255;
        }
      }
      const intensity = Math.min(1,dots * (width < 650 ? .34 : .62));
      if (dots || !triangles.length) for (const i of points) {
        const k=3*i, x=Math.round(xy[k]), y=Math.round(xy[k+1]), z=xy[k+2];
        if (x<0 || x>=w || y<0 || y>=h || z < -1 || z > 1) continue;
        const p=y*w+x;
        if (z > depths[p]+.00038) continue;
        depths[p]=z;
        for (let j=0;j<3;j++) pixels[4*p+j]=layer.fill[k+j]*(1-intensity)+layer.dots[k+j]*intensity;
        pixels[4*p+3]=255;
      }
    }
    this.context.putImageData(image,0,0);
  }
  dispose() {}
}
