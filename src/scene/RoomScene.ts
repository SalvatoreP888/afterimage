import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CameraCalibration, Vec3 } from '../core/types';
import type { SceneData } from '../core/surfaces';
import { paint, SoftwareSurfaceRenderer, WebGLSurfaceRenderer, type Paint, type Renderer } from './SurfaceRenderer';
import { POSE_EDGES, type SceneView } from './visualization';

export interface ViewSettings extends Paint {
  follow: boolean; trail: boolean; skeleton: boolean; guides: boolean; grid: boolean;
  cameraHeight: number; horizontalFov: number; cameras?: readonly CameraCalibration[];
  cameraNumber?: 1 | 2;
}
const SVG = 'http://www.w3.org/2000/svg';
const svg = () => document.createElementNS(SVG,'svg');
function path(parent: SVGElement, color: string, width: number, fill = 'none') {
  const p = document.createElementNS(SVG,'path');
  p.setAttribute('stroke',color);
  p.setAttribute('fill',fill);
  p.setAttribute('stroke-width',String(width));
  p.setAttribute('stroke-linecap','round');
  parent.append(p);
  return p;
}

export class RoomScene {
  private renderer: Renderer;
  private camera: THREE.OrthographicCamera | THREE.PerspectiveCamera = new THREE.OrthographicCamera();
  private controls: OrbitControls;
  private observer: ResizeObserver;
  private floor = svg();
  private overlay = svg();
  private grid = path(this.floor,'#25374a',.8);
  private history = path(this.overlay,'#56ffd0',5);
  private marker = path(this.overlay,'#69ffce',1.35,'#37ffb51a');
  private bones = path(this.overlay,'#fff',2);
  private frusta = path(this.overlay,'#97dcff',1.3,'#469ddd14');
  private labels: HTMLSpanElement[] = [];
  private trail: {point: Vec3; time: number}[] = [];
  private layers: ReturnType<typeof paint>[] = [];
  private settings?: ViewSettings;
  private data?: SceneData;
  private view: SceneView = 'orbit';
  private raf = 0;
  private width = 0;
  private height = 0;
  private disposed = false;
  private frames = 0;
  private startTime = performance.now();
  fps = 0;

  constructor(private container: HTMLElement, private report: (mode:'gpu'|'software', error?:string) => void) {
    try { this.renderer = new WebGLSurfaceRenderer(); }
    catch { this.renderer = new SoftwareSurfaceRenderer(); }
    this.controls = new OrbitControls(this.camera,container);
    this.controls.minZoom = .08;
    this.controls.maxZoom = 100;
    this.controls.minDistance = .15;
    this.controls.maxDistance = 60;
    this.controls.maxPolarAngle = Math.PI / 2;
    this.controls.addEventListener('change',this.schedule);
    this.floor.classList.add('floor');
    this.overlay.classList.add('annotations');
    this.history.setAttribute('stroke-dasharray','0 12');
    this.bones.style.filter = 'drop-shadow(0 0 2px #031f2d)';
    container.append(this.floor,this.overlay);
    for (const text of ['Person 01','Cam 1','Cam 2']) {
      const el = document.createElement('span');
      el.className = 'scene-label';
      el.textContent = text;
      el.hidden = true;
      this.labels.push(el);
      container.append(el);
    }
    this.mount();
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(container);
    this.resize();
  }

  private mount() {
    const canvas = this.renderer.canvas;
    const mode = this.renderer instanceof WebGLSurfaceRenderer ? 'gpu' : 'software';
    canvas.dataset.renderer = mode;
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label','3D room reconstruction. Drag to rotate or use the view buttons.');
    canvas.addEventListener('webglcontextlost',this.fallback);
    this.container.insertBefore(canvas,this.overlay);
    this.report(mode);
  }

  private unmount() {
    this.renderer.canvas.removeEventListener('webglcontextlost',this.fallback);
    this.renderer.canvas.remove();
    this.renderer.dispose();
  }

  private fallback = () => {
    if (this.disposed) return;
    this.unmount();
    try {
      this.renderer = new SoftwareSurfaceRenderer();
      this.mount();
      this.schedule();
    } catch { this.report('software','This browser cannot create a drawing canvas. Try another browser.'); }
  };

  private resize = () => {
    this.width = Math.max(1,this.container.clientWidth);
    this.height = Math.max(1,this.container.clientHeight);
    this.fitScene();
  };

  configure(settings: ViewSettings) {
    const last = this.settings;
    this.settings = settings;
    if (!last || last.mode !== settings.mode || last.near !== settings.near || last.far !== settings.far) {
      if (this.data) {
        const { timestamp } = this.data;
        this.layers = this.layers.map(layer => paint(layer.surface,settings,timestamp));
      }
    }
    if (last?.follow !== settings.follow) this.fitScene();
    this.schedule();
  }

  update(data: SceneData) {
    const previous = this.data;
    const layoutChanged = previous?.previewOffset !== data.previewOffset;
    if (layoutChanged) this.trail = [];
    this.data = data;
    if (!this.settings) return;
    const { track, timestamp } = data;
    const last = this.trail.at(-1);
    if (track && (!last || last.time < track.timestamp)) {
      const point: Vec3 = [track.position[0],this.ground(data),track.position[2]];
      const delta = last ? Math.hypot(point[0]-last.point[0],point[2]-last.point[2]) : 0;
      if (last && (delta>1.6 || track.timestamp-last.time>1.5)) this.trail = [];
      if (!this.trail.length || delta > .045) this.trail.push({point,time:track.timestamp});
    }
    this.trail = this.trail.filter(item => timestamp-item.time < 4).slice(-100);
    const layers = data.surfaces.filter(s => s.points.length).map(surface =>
      this.layers.find(layer => layer.surface === surface && (this.settings!.mode !== 'recency' || data.demo))
      ?? paint(surface,this.settings!,timestamp));
    const refit = layoutChanged || !this.layers.length || (this.settings.follow && !previous?.track && !!data.track) || previous?.demo !== data.demo ||
      this.layers.filter(l=>!l.surface.person).length !== layers.filter(l=>!l.surface.person).length;
    this.layers = layers;
    if (refit) this.fitScene();
    if (track && (this.settings.follow || (data.demo && data.surfaces.length === 1))) {
      const delta = new THREE.Vector3(...track.position).sub(this.controls.target);
      this.camera.position.add(delta);
      this.controls.target.add(delta);
      this.controls.update();
    }
    this.schedule();
  }

  private ground(data: SceneData) {
    if (data.demo || !data.track) return .012;
    const { joints, visible } = data.track;
    const feet = [27,28,31,32].filter(i => joints?.[i] && visible?.[i]);
    return feet.length ? Math.min(...feet.map(i => joints![i][1])) : .012;
  }

  clear() {
    this.trail = [];
    this.layers = [];
    this.data = undefined;
    this.fitScene();
  }

  setView(view: SceneView) { this.view = view; this.fitScene(); }

  fitScene() {
    const aspect = this.width / this.height;
    const pairOverview = this.data?.previewOffset || (this.settings?.cameras && this.view === 'orbit');
    const nearCamera = this.data && !this.data.demo && !pairOverview && this.view !== 'top' && !this.settings?.follow;
    const track = this.data?.track;
    // The live front preset looks down Camera 1's optical axis. Perspective
    // cancels the pinhole depth scale, so the silhouette keeps its proportions.
    if (nearCamera) {
      const height = this.settings?.cameraHeight ?? 1.4;
      const fov = (this.settings?.horizontalFov ?? 65)*Math.PI/180;
      const camera = new THREE.PerspectiveCamera(2*Math.atan(Math.tan(fov/2)/aspect)*180/Math.PI,aspect,.02,100);
      this.controls.target.set(0,height,-1.45);
      camera.position.set(...(this.view === 'front' ? [0,height,0] : [.033,height+.018,.02]) as Vec3);
      this.camera = camera;
    } else {
      const camera = new THREE.OrthographicCamera(-aspect,aspect,1,-1,.01,200);
      const direction: Vec3 = this.view === 'top' ? [0,1,.00001] : this.view === 'front' ? [0,0,1]
        : this.data?.previewOffset ? [.12,.28,1] : [.43,.45,1];
      this.controls.target.set(0,1.42,-2.7);
      camera.position.set(...direction).normalize().multiplyScalar(40).add(this.controls.target);
      this.camera = camera;
    }
    this.controls.object = this.camera;
    this.controls.update();
    this.camera.updateMatrixWorld();
    const limits = new THREE.Box2();
    const p = new THREE.Vector3();
    for (const {surface} of this.layers) {
      const { positions, points } = surface;
      for (let j = 0;j<points.length;j+=Math.max(1,Math.floor(points.length/12000))) {
        p.fromArray(positions,points[j]*3).project(this.camera);
        if (Math.abs(p.z)<=1 && (!nearCamera || Math.abs(p.x)<2.5 && Math.abs(p.y)<3/aspect)) {
          limits.expandByPoint(new THREE.Vector2(p.x,p.y));
        }
      }
    }
    if ((this.view === 'top' || pairOverview) && this.settings?.guides && this.data?.surfaces.some(s=>!s.person) && !this.data.demo) {
      const offset = this.data.previewOffset ?? 0;
      const cameras = offset ? [undefined,undefined] : this.settings.cameras ?? [undefined];
      cameras.forEach((cam,i) => {
        const m = cam?.worldFromCamera;
        p.set(m?.[3] ?? (i ? offset : -offset),m?.[7] ?? this.settings!.cameraHeight,m?.[11] ?? 0).project(this.camera);
        limits.expandByPoint(new THREE.Vector2(p.x,p.y));
      });
    }
    if (limits.isEmpty()) {
      this.camera.zoom = .28;
    } else {
      const center = limits.getCenter(new THREE.Vector2());
      const size = limits.getSize(new THREE.Vector2());
      const horizontal = .93, vertical = Math.max(.45,1 - (this.width < 700 ? 158 : 136)/this.height);
      if (this.camera instanceof THREE.OrthographicCamera) {
        const shift = new THREE.Vector3(center.x*aspect,center.y,0).applyQuaternion(this.camera.quaternion);
        this.camera.position.add(shift);
        this.controls.target.add(shift);
      } else {
        size.x += 2*Math.abs(center.x); size.y += 2*Math.abs(center.y);
      }
      this.camera.zoom = Math.min(5, 2*horizontal/size.x, 2*vertical/size.y);
    }
    if (track && (this.settings?.follow || (this.data?.demo && this.data.surfaces.length === 1))) {
      const delta = new THREE.Vector3(...track.position).sub(this.controls.target);
      this.camera.position.add(delta); this.controls.target.add(delta);
      // Fit the current body relative to its tracking anchor, including seated poses.
      this.camera.updateMatrixWorld();
      const target = this.layers.find(layer=>layer.surface.person)?.surface;
      this.camera.zoom = 1;
      this.camera.updateProjectionMatrix();
      if (target) {
        let extent = .01;
        for (const index of target.points) {
          p.fromArray(target.positions, index*3).project(this.camera);
          extent = Math.max(extent,Math.abs(p.x),Math.abs(p.y));
        }
        this.camera.zoom = Math.min(6,.7/extent);
      }
    }
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.schedule();
  }

  zoomBy(direction: 1|-1) {
    this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * 1.24**direction,.05,50);
    this.camera.updateProjectionMatrix();
    this.schedule();
  }

  private annotate() {
    const { width:w, height:h, settings, data } = this;
    if (!settings) return;
    const v = new THREE.Vector3();
    const project = (p: Vec3) => {
      v.set(...p).project(this.camera);
      return Math.abs(v.z)<=1 ? [(1+v.x)*w/2,(1-v.y)*h/2] : undefined;
    };
    const line = (points: Vec3[]) => {
      let result = '';
      for (const p of points) {
        const xy = project(p);
        if (!xy) return '';
        result += (result ? 'L' : 'M')+xy[0].toFixed(1)+','+xy[1].toFixed(1);
      }
      return result;
    };
    const label = (i:number,p:Vec3,dx:number,dy:number) => {
      const point = project(p);
      if (!point || point[0]<0 || point[0]>w || point[1]<0 || point[1]>h) return;
      const el = this.labels[i];
      el.hidden = false;
      const x = THREE.MathUtils.clamp(point[0]+dx,54,w-54);
      const y = THREE.MathUtils.clamp(point[1]+dy,w < 700 ? 106 : 71,h-67);
      el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
      return [x,y];
    };
    this.labels.forEach(el=>el.hidden=true);
    let grid = '', bones = '', marker = '', guides = '';
    if (settings.grid && this.view !== 'front') {
      for (let i=-14;i<=14;i++) {
        const a = this.camera instanceof THREE.PerspectiveCamera ? -.6 : 9;
        grid += line([[i*.65,-.045,a],[i*.65,-.045,-15]]) + line([[-12,-.045,i*.65-3],[12,-.045,i*.65-3]]);
      }
    }
    this.grid.setAttribute('d',grid);
    const track = data?.track;
    if (track) {
      const [x,y,z] = track.position;
      const head = track.joints && (track.visible?.[0] ?? true) ? track.joints[0] : [x,y,z] as Vec3;
      label(0,head,0,this.view === 'top' ? -42 : -Math.max(36,h*.07));
      if (this.view !== 'front' && !(this.camera instanceof THREE.PerspectiveCamera)) {
        const ground = this.ground(data);
        const radius = data.demo ? .42 : Math.max(.08,Math.min(.35,-z*.13));
        marker = line(Array.from({length:49},(_,i):Vec3=>[x+radius*Math.cos(i*Math.PI/24),ground,z+radius*Math.sin(i*Math.PI/24)]));
      }
      if (settings.skeleton && track.joints && track.joints.length >= 33) {
        for (const [a,b] of POSE_EDGES) {
          if (!track.visible || track.visible[a] && track.visible[b]) bones += line([track.joints[a],track.joints[b]]);
        }
      }
    }
    this.bones.setAttribute('d',bones);
    this.marker.setAttribute('d',marker);
    this.history.setAttribute('d',settings.trail ? line(this.trail.map(item=>item.point)) : '');
    if (settings.guides && data?.surfaces.some(s => !s.person) && this.view !== 'front') {
      const offset = data.previewOffset ?? 0;
      const cameras = offset ? [undefined,undefined] : settings.cameras ?? [undefined];
      cameras.forEach((cam,i) => {
        const m = cam?.worldFromCamera;
        const origin: Vec3 = data.demo ? [3.12,.45,-.48] : m ? [m[3],m[7],m[11]] : [i ? offset : -offset,settings.cameraHeight,0];
        // A frustum close to the virtual lens otherwise fills the entire image.
        const screen = project(origin);
        if (!screen || screen[0]<0 || screen[0]>w || screen[1]<0 || screen[1]>h ||
          this.camera.position.distanceTo(new THREE.Vector3(...origin)) < 1.15) return;
        const matrix = new THREE.Matrix4();
        if (data.demo) matrix.lookAt(new THREE.Vector3(...origin),new THREE.Vector3(0,1,-2.8),new THREE.Vector3(0,1,0));
        else if (m) matrix.set(m[0],-m[1],-m[2],0,m[4],-m[5],-m[6],0,m[8],-m[9],-m[10],0,0,0,0,1);
        const size = data.demo ? .72 : .35;
        const radius = size*(cam ? cam.width/(2*cam.intrinsics.fx) : Math.tan(settings.horizontalFov*Math.PI/360));
        const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>
          new THREE.Vector3(a*radius,b*radius*(cam ? cam.height/cam.width : .7),-size).applyMatrix4(matrix).add(new THREE.Vector3(...origin)).toArray() as Vec3);
        for (let j=0;j<4;j++) guides += line([origin,corners[j],corners[(j+1)%4],origin]);
        const xy = project(origin), pos = label(settings.cameraNumber ?? i+1,origin,offset ? 0 : 44,offset ? 56 : -27-32*i);
        if (xy && pos) guides += `M${xy}l-5,-3v9l5,3l5,-3v-9l-5,-3l-5,3l5,3l5,-3M${xy}L${pos}`;
      });
    }
    this.frusta.setAttribute('d',guides);
  }

  private schedule = () => {
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.draw);
  };

  private draw = (now: number) => {
    this.raf = 0;
    if (this.disposed || this.container.hidden) return;
    this.camera.updateMatrixWorld();
    try {
      this.renderer.draw(this.layers,this.camera,this.width,this.height,this.settings?.dots ?? 1);
    } catch (error) {
      if (this.renderer instanceof WebGLSurfaceRenderer) this.fallback();
      else this.report('software', (error as Error).message);
      return;
    }
    this.annotate();
    this.renderer.canvas.dataset.ready = String(this.layers.length>0);
    this.frames++;
    if (now-this.startTime>800) {
      this.fps = this.frames*1000/(now-this.startTime);
      this.frames = 0; this.startTime = now;
    }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.controls.dispose();
    this.unmount();
    this.overlay.remove(); this.floor.remove();
    this.labels.forEach(el=>el.remove());
  }
}
