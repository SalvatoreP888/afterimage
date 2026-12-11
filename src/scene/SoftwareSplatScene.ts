import type { CameraCalibration, FadeSettings, SplatBuffers, TrackState, Vec3 } from '../core/types';
import { opacityAt } from '../core/TemporalSplatMap';
import {
  fitVisibleScene, FLOOR_ARROW, OrientationGuides, REDUCED_MOTION_HALF_LIFE, cameraFrustum, GRID_LAYERS, hex, POSE_EDGES, rampAt, RECENCY_SPAN, SCENE_BACKGROUND,
  TRACK_COLOR, TRACK_RING, viewerFov, VIEW_MAX_DISTANCE, VIEW_MIN_DISTANCE,
  VIEW_OFFSETS, VIEW_TARGET, VIEW_ZOOM_STEP, type ColorMode, type SceneView,
} from './visualization';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot = (a: Vec3, b: Vec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const normalize = (a: Vec3): Vec3 => { const d=Math.max(1e-9,Math.hypot(...a)); return [a[0]/d,a[1]/d,a[2]/d]; };
type Projected = { x: number; y: number; depth: number };
type DrawPoint = Projected & { radius: number; alpha: number; sprite: HTMLCanvasElement };

/** CPU fallback over the exact same inferred geometry. It never substitutes generated geometry. */
export class SoftwareSplatScene {
  readonly canvas: HTMLCanvasElement;
  private context: CanvasRenderingContext2D;
  private observer: ResizeObserver;
  private raf = 0;
  private disposed = false;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private clockOffset = 0;
  private buffers?: SplatBuffers;
  private selected: number[] = [];
  private fade: FadeSettings = { halfLife: 4, motionHalfLife: .65, fadeIn: .18, splatSize: 1.5 };
  private target: Vec3 = [...VIEW_TARGET];
  private theta = 0;
  private polar = 0;
  private distance = 1;
  private camera: Vec3 = [0, 0, 0];
  private forward: Vec3 = [0, 0, -1];
  private right: Vec3 = [1, 0, 0];
  private up: Vec3 = [0, 1, 0];
  private focal = 1;
  private follow = false;
  private skeleton = true;
  private showTrail = true;
  private track?: TrackState;
  private trail: { p: Vec3; t: number }[] = [];
  private colorMode: ColorMode = 'rgb';
  private depthRange = { near: 0.5, far: 5 };
  private frustum = cameraFrustum(65);
  private cameraHeight = 1.4;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private sprites = new Map<number, HTMLCanvasElement>();
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDistance = 0;
  private lastRender = 0;
  private frames = 0;
  private fpsStart = performance.now();
  private _fps = 0;

  private guides: OrientationGuides;
  private reduceTrails = false;

  constructor(private container: HTMLElement) {
    this.guides = new OrientationGuides(container);
    this.canvas = document.createElement('canvas');
    const context = this.canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('This browser cannot create either a WebGL or a 2D scene.');
    this.context = context;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Software 3D preview of sampled inferred splats. Drag to orbit; scroll or pinch to zoom.');
    this.canvas.dataset.renderer = 'software';
    Object.assign(this.canvas.style, { display: 'block', width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' });
    container.appendChild(this.canvas);
    this.canvas.addEventListener('pointerdown', this.pointerDown);
    this.canvas.addEventListener('pointermove', this.pointerMove);
    this.canvas.addEventListener('pointerup', this.pointerUp);
    this.canvas.addEventListener('pointercancel', this.pointerUp);
    this.canvas.addEventListener('wheel', this.wheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.contextMenu);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.setView('orbit');
    this.resize();
    this.animate();
  }

  get fps(): number { return this._fps; }

  update(buffers: SplatBuffers, now: number, fade: FadeSettings): void {
    this.buffers = buffers;
    this.clockOffset = now - performance.now() / 1000;
    this.fade = fade;
    const room: number[] = [], fresh: number[] = [], old: number[] = [];
    for (let i=0;i<buffers.count;i++) {
      if (!buffers.dynamic[i]) room.push(i);
      else if (now-buffers.lastSeen[i]<.3) fresh.push(i);
      else if (now-buffers.lastSeen[i]<Math.max(.1,fade.motionHalfLife)*5) old.push(i);
    }
    // Display sampling only: the original full cache and exported geometry are unchanged.
    const sample = (list:number[], budget:number) => list.length<=budget ? list : Array.from({length:budget},(_,i)=>list[Math.floor(i*list.length/budget)]);
    const current = sample(fresh, 3500);
    const history = sample(old, 1100);
    this.selected = [...sample(room, 7600-current.length-history.length), ...history, ...current];
  }

  setTrack(track?: TrackState): void {
    if (!track || !track.position.every(Number.isFinite)) return;
    if (this.track && track.timestamp < this.track.timestamp) return;
    if (this.track && Math.hypot(...subtract(track.position,this.track.position))>2) this.clearTrail();
    this.track = track;
    const last = this.trail.at(-1);
    if (!last || (track.timestamp-last.t>.08 && Math.hypot(track.position[0]-last.p[0],track.position[2]-last.p[2])>.012)) {
      if(last && track.timestamp-last.t>1.5) this.trail=[];
      this.trail.push({p:[track.position[0],.03,track.position[2]],t:track.timestamp});
      this.trail=this.trail.filter(p=>track.timestamp-p.t<14).slice(-500);
    }
  }
  setFollow(on:boolean):void { this.follow=on; }
  setSkeleton(on:boolean):void { this.skeleton=on; }
  setTrail(on:boolean):void { this.showTrail=on; }
  clearTrail():void { this.trail=[]; this.track=undefined; }

  setOrientationGuides(height: number, cameras?: readonly CameraCalibration[]): void {
    this.guides.set(height, cameras);
  }

  setReduceTrails(on: boolean): void {
    this.reduceTrails = on;
  }

  fitScene(): void {
    const fit = fitVisibleScene(this.buffers, performance.now() / 1000 + this.clockOffset, this.displayFade(), this.width / this.height);
    if (!fit) return;
    this.target = fit.center;
    this.distance = fit.distance;
  }

  private displayFade(): FadeSettings {
    return this.reduceTrails ? { ...this.fade, motionHalfLife: Math.min(this.fade.motionHalfLife, REDUCED_MOTION_HALF_LIFE) } : this.fade;
  }

  setView(view: SceneView): void {
    this.target = [...(this.follow && this.track ? this.track.position : VIEW_TARGET)];
    const [x, y, z] = VIEW_OFFSETS[view];
    this.distance = Math.hypot(x, y, z);
    this.theta = Math.atan2(x, z);
    this.polar = Math.acos(y / this.distance);
  }

  zoomBy(direction: 1 | -1): void {
    this.distance = clamp(this.distance * Math.pow(VIEW_ZOOM_STEP, -direction), VIEW_MIN_DISTANCE, VIEW_MAX_DISTANCE);
  }

  setColorMode(mode: ColorMode, near: number, far: number): void {
    this.colorMode = mode;
    this.depthRange = { near, far };
  }

  setCameraGuide(height: number, horizontalFov: number): void {
    this.cameraHeight = height;
    this.frustum = cameraFrustum(horizontalFov);
  }

  resize():void {
    this.width=Math.max(1,this.container.clientWidth);
    this.height=Math.max(1,this.container.clientHeight);
    this.dpr=Math.min(1.5,window.devicePixelRatio||1);
    this.canvas.width=Math.round(this.width*this.dpr);
    this.canvas.height=Math.round(this.height*this.dpr);
    this.focal = this.height / (2 * Math.tan(viewerFov(this.width / this.height) * Math.PI / 360));
  }

  private pointerDown=(event:PointerEvent):void=>{
    this.pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    this.canvas.setPointerCapture(event.pointerId);this.canvas.style.cursor='grabbing';
    if(this.pointers.size===2){const p=[...this.pointers.values()];this.pinchDistance=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);}
  };
  private pointerMove=(event:PointerEvent):void=>{
    const old=this.pointers.get(event.pointerId);if(!old)return;
    this.pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(this.pointers.size===2){
      const p=[...this.pointers.values()],distance=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
      if(this.pinchDistance>0)this.distance=clamp(this.distance*this.pinchDistance/Math.max(1,distance),VIEW_MIN_DISTANCE,VIEW_MAX_DISTANCE);
      this.pinchDistance=distance;
    }else if(event.shiftKey||event.buttons===2){
      const scale=this.distance/Math.max(200,this.height);
      for(let i=0;i<3;i++)this.target[i]-=(event.clientX-old.x)*this.right[i]*scale-(event.clientY-old.y)*this.up[i]*scale;
    }else{
      this.theta-=(event.clientX-old.x)*.006;
      this.polar=clamp(this.polar-(event.clientY-old.y)*.005,.001,1.54);
    }
  };
  private pointerUp=(event:PointerEvent):void=>{
    this.pointers.delete(event.pointerId);this.pinchDistance=0;
    if(this.pointers.size===0)this.canvas.style.cursor='grab';
  };
  private wheel=(event:WheelEvent):void=>{event.preventDefault();this.distance=clamp(this.distance*Math.exp(event.deltaY*.001),VIEW_MIN_DISTANCE,VIEW_MAX_DISTANCE);};
  private contextMenu=(event:Event):void=>event.preventDefault();

  private project(p:Vec3):Projected|null {
    const v=subtract(p,this.camera), depth=dot(v,this.forward);
    if(depth<.08)return null;
    return {x:this.width*.5+dot(v,this.right)*this.focal/depth,y:this.height*.5-dot(v,this.up)*this.focal/depth,depth};
  }

  private line(a:Vec3,b:Vec3,color:string,alpha=1,width=1):void {
    const p=this.project(a),q=this.project(b);if(!p||!q)return;
    const c=this.context;c.globalAlpha=alpha;c.strokeStyle=color;c.lineWidth=width;
    c.beginPath();c.moveTo(p.x,p.y);c.lineTo(q.x,q.y);c.stroke();
  }

  private sprite(r:number,g:number,b:number):HTMLCanvasElement {
    // Quantization bounds the sprite cache. Both renderers use the encoded capture RGB.
    // Eight values per channel => at most 512 sprites, avoiding eviction churn on colorful video.
    const channel=(v:number)=>Math.round(clamp(v,0,1)*7)*36;
    const red=Math.min(255,channel(r)),green=Math.min(255,channel(g)),blue=Math.min(255,channel(b));
    const key=(red<<16)|(green<<8)|blue;
    const cached=this.sprites.get(key);if(cached)return cached;
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
    const c=canvas.getContext('2d')!,gradient=c.createRadialGradient(16,16,0,16,16,16);
    gradient.addColorStop(0,`rgba(${red},${green},${blue},1)`);
    gradient.addColorStop(.24,`rgba(${red},${green},${blue},.82)`);
    gradient.addColorStop(.5,`rgba(${red},${green},${blue},.43)`);
    gradient.addColorStop(.78,`rgba(${red},${green},${blue},.13)`);
    gradient.addColorStop(1,`rgba(${red},${green},${blue},0)`);
    c.fillStyle=gradient;c.fillRect(0,0,32,32);
    if(this.sprites.size>512)this.sprites.delete(this.sprites.keys().next().value!);
    this.sprites.set(key,canvas);return canvas;
  }

  private draw(now:number,dt:number):void {
    const freshness = this.track ? Math.pow(.5, Math.max(0, now - this.track.timestamp) / Math.max(.15, this.fade.motionHalfLife)) : 0;
    if(this.follow && this.track && freshness > .2){
      const gain = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 3);
      for(let i=0;i<3;i++)this.target[i]+=(this.track.position[i]-this.target[i])*gain;
    }
    const sine=Math.sin(this.polar);
    this.camera=[this.target[0]+this.distance*sine*Math.sin(this.theta),this.target[1]+this.distance*Math.cos(this.polar),this.target[2]+this.distance*sine*Math.cos(this.theta)];
    this.forward=normalize(subtract(this.target,this.camera));this.right=normalize(cross(this.forward,[0,1,0]));this.up=cross(this.right,this.forward);
    const c=this.context;c.setTransform(this.dpr,0,0,this.dpr,0,0);c.globalAlpha=1;
    c.fillStyle = hex(SCENE_BACKGROUND);
    c.fillRect(0, 0, this.width, this.height);
    for (const { segments, color, opacity } of GRID_LAYERS) {
      const stroke = hex(color);
      for (const [a, b] of segments) this.line(a, b, stroke, opacity, .8);
    }
    for (const [a, b] of FLOOR_ARROW) this.line(a, b, "#ace0d6", 1, 2);
    // This guide uses the assumed capture origin, independently of the virtual viewpoint.
    for (const [a, b] of this.frustum) {
      this.line([a[0], a[1] + this.cameraHeight, a[2]], [b[0], b[1] + this.cameraHeight, b[2]], '#96c5c1', .77);
    }

    const data=this.buffers,draw:DrawPoint[]=[];
    const fade = this.displayFade();
    if(data)for(const i of this.selected){
      const dynamic = !!data.dynamic[i];
      const alpha = opacityAt(data.born[i], data.lastSeen[i], data.confidence[i], dynamic, now, fade, !!data.fixed[i]);
      if (alpha < .014) continue;
      const base = i * 3;
      const z = data.positions[base + 2];
      const p = this.project([data.positions[base], data.positions[base + 1], z]);
      if (!p) continue;
      const radius = clamp(data.radii[i] * this.fade.splatSize * this.focal / p.depth, 1, 48);
      if (p.x + radius < 0 || p.x - radius > this.width || p.y + radius < 0 || p.y - radius > this.height) continue;
      let sprite: HTMLCanvasElement;
      if (this.colorMode === 'rgb') {
        sprite = this.sprite(data.colors[base], data.colors[base + 1], data.colors[base + 2]);
      } else {
        const halfLife = Math.max(.02, dynamic ? fade.motionHalfLife : fade.halfLife);
        const { near, far } = this.depthRange;
        const value = this.colorMode === 'depth' ? (-z - near) / (far - near) : (now - data.lastSeen[i]) / (halfLife * RECENCY_SPAN);
        sprite = this.sprite(...rampAt(this.colorMode, value));
      }
      draw.push({ ...p, radius, alpha: alpha * .96, sprite });
    }
    draw.sort((a,b)=>b.depth-a.depth);
    for(const p of draw){c.globalAlpha=p.alpha;c.drawImage(p.sprite,p.x-p.radius,p.y-p.radius,p.radius*2,p.radius*2);}

    if(this.showTrail)for(let i=1;i<this.trail.length;i++){
      const age=Math.max(0,now-this.trail[i].t),alpha=Math.exp(-age*.29)*.8;
      if(alpha>.02)this.line(this.trail[i-1].p,this.trail[i].p,age>4?'#9a80c7':hex(TRACK_COLOR),alpha,1.8);
    }
    if (this.track && freshness > .02) {
      const [x, , z] = this.track.position;
      const visibility = freshness * this.track.confidence;
      for (let i = 0; i < TRACK_RING.length; i++) {
        const a = TRACK_RING[i], b = TRACK_RING[(i + 1) % TRACK_RING.length];
        this.line([x + a[0], a[1], z + a[2]], [x + b[0], b[1], z + b[2]], hex(TRACK_COLOR), visibility * .95, 1.2);
      }
      const joints = this.track.joints;
      if (this.skeleton && joints && joints.length >= 33) {
        for (const [a, b] of POSE_EDGES) this.line(joints[a], joints[b], '#c0f5d5', visibility * .76, 1.2);
      }
    }
    c.globalAlpha=1;
  }

  private animate=():void=>{
    if(this.disposed)return;
    this.raf=requestAnimationFrame(this.animate);
    const time=performance.now();if(document.hidden||time-this.lastRender<49)return;
    const dt=Math.min(.1,(time-this.lastRender)/1000);this.lastRender=time;
    this.draw(time/1000+this.clockOffset,dt);this.frames++;
    this.guides.draw(point => this.project(point), this.width, this.height);
    if(time-this.fpsStart>800){this._fps=this.frames*1000/(time-this.fpsStart);this.frames=0;this.fpsStart=time;}
  };

  dispose():void {
    this.guides.clear();
    this.disposed=true;cancelAnimationFrame(this.raf);this.observer.disconnect();
    this.canvas.removeEventListener('pointerdown',this.pointerDown);this.canvas.removeEventListener('pointermove',this.pointerMove);
    this.canvas.removeEventListener('pointerup',this.pointerUp);this.canvas.removeEventListener('pointercancel',this.pointerUp);
    this.canvas.removeEventListener('wheel',this.wheel);this.canvas.removeEventListener('contextmenu',this.contextMenu);
    this.canvas.remove();this.sprites.clear();this.pointers.clear();
  }
}
