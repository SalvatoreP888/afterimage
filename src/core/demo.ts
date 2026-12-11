import type { SceneData, Surface } from './surfaces';
import type { TrackState, Vec3 } from './types';

const { sin, cos, PI } = Math;
const tau = PI * 2;
type Vertex = (u: number, v: number) => [Vec3, number];

/** Parametric sample grids give the fixture exactly the same indexed surface format as a webcam. */
class Sampler {
  private xyz: number[] = [];
  private color: number[] = [];
  private indices: number[] = [];

  patch(cols: number, rows: number, base: Vec3, vertex: Vertex, spacing = 1) {
    for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) {
      const [point, light] = vertex(x / cols, y / rows);
      const i = this.xyz.length / 3;
      this.xyz.push(...point);
      for (const channel of base) this.color.push(Math.min(255, Math.round(channel * light)));
      // Keep all scan points but use larger triangles on flat fixture panels.
      if (x && y && (x === cols || x%spacing === 0) && (y === rows || y%spacing === 0)) {
        const left = i - ((x-1)%spacing + 1);
        const offset = ((y-1)%spacing + 1) * (cols+1);
        this.indices.push(left-offset, left, i, left-offset, i, i-offset);
      }
    }
  }

  box(center: Vec3, size: Vec3, base: Vec3, step = .045) {
    for (let axis = 0; axis < 3; axis++) {
      const a = (axis + 1) % 3, b = (axis + 2) % 3;
      for (const sign of [-1, 1]) {
        const light = axis === 1 ? (sign > 0 ? 1.35 : .54) : axis === 0 ? .72 : .96;
        this.patch(Math.ceil(size[a] / step), Math.ceil(size[b] / step), base, (u, v) => {
          const p: Vec3 = [...center];
          p[axis] += sign * size[axis] / 2; p[a] += (u - .5) * size[a]; p[b] += (v - .5) * size[b];
          return [p, light + ((u === 0 || v === 0 || u === 1 || v === 1) ? .46 : 0)];
        }, 4);
      }
    }
  }

  oval(center: Vec3, radii: Vec3, base: Vec3, steps = 16) {
    this.patch(steps, steps, base, (u, v) => {
      const x = cos(tau * u) * sin(v * PI), y = cos(v * PI), z = sin(tau * u) * sin(v * PI);
      return [[center[0] + x * radii[0], center[1] + y * radii[1], center[2] + z * radii[2]],
        .7 + .35 * y + .26 * z - .23 * x + .15 * Math.abs(x)];
    });
  }

  finish(person: boolean): Surface {
    return { person, positions: new Float32Array(this.xyz), rgb: new Uint8Array(this.color),
      points: Uint32Array.from({ length: this.xyz.length / 3 }, (_, i) => i), triangles: new Uint32Array(this.indices) };
  }
}

function makeRoom() {
  const room = new Sampler();
  const edge: Vec3 = [136, 191, 225], pale: Vec3 = [124, 156, 174], dark: Vec3 = [39, 54, 75];
  const wood: Vec3 = [127, 104, 93];
  const box = room.box.bind(room);
  // Floor, perimeter and baseboards. Leave the near and right walls open.
  room.patch(168, 126, [85, 102, 122], (u, v) => {
    const x = u * 5.6 - 2.8, z = v * 4.2 - 4.8;
    const edgeShade = Math.min(1, .42 + Math.min(u, v) * 6);
    const shade = (u < .126 && v < .8 || v < .295 && x > .3) ? .56 : 1;
    const seam = Math.round(u * 168) % 14 === 0 || Math.round(v * 126) % 14 === 0;
    return [[x, 0, z], edgeShade * shade * (seam ? 1.36 : 1)];
  }, 2);
  box([0,-.055,-2.7], [5.6,.09,4.2], dark, .09);
  room.patch(165, 88, [48, 73, 102], (u,v) => [[5.6*u-2.8,3*v,-4.8], .56 + .36*v + .38*sin(u*PI)], 6);
  room.patch(120, 88, [54, 68, 86], (u,v) => [[-2.8,3*v,-4.8+4.2*u], .54 + .57*v + .2*u]);
  for (const y of [.012,3]) {
    box([0,y,-4.8],[5.6,.015,.015],edge);
    box([-2.8,y,-2.7],[.015,.015,4.2],edge);
  }
  for (const x of [-2.8,2.8]) box([x,1.5,-4.8],[.015,3,.015],edge);
  box([-2.8,1.5,-.6],[.015,3,.015],edge);
  box([0,0,-.6],[5.6,.014,.016],edge);
  box([2.8,0,-2.7],[.016,.014,4.2],edge);
  // Six panes with distant, layered tree silhouettes.
  room.patch(122, 70, [131, 195, 238], (u,v) => {
    let light = 1 + v * .24;
    for (let layer = 0; layer < 3; layer++) {
      const horizon = .18 + .25 * Math.abs(cos(u*4+layer)) + .11 * sin(u*14+layer) + .05*cos(u*157+layer);
      if (v < horizon - layer*.09) light = .76 - layer*.145;
    }
    return [[-1.25 + u*3.24, .98+1.76*v, -4.772], light];
  });
  for (let i = 0; i < 4; i++) box([-1.25 + i*1.08,1.86,-4.72],[.065,1.83,.065],dark);
  for (const y of [.98,1.87,2.74]) box([.37,y,-4.72],[3.31,.065,.07],dark);
  box([.37,.935,-4.67],[3.46,.064,.22],pale);
  // Bookcase and framed print.
  for (let i = 0; i <= 4; i++) box([-2.52,.09+.51*i,-3.14],[.5,.045,2.66],wood);
  for (const z of [-4.45,-3.14,-1.83]) box([-2.52,1.1,z],[.5,2.09,.045],wood);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
    const z = -4.31 + j*1.31, y = .116 + .51*i;
    if (!i) {
      box([-2.5,y+.17,z+.45],[.43,.34,.82],pale);
      box([-2.27,y+.22,z+.45],[.024,.045,.19],dark);
    } else {
      for (let k = 0; k < 8; k++) {
        const h = .19 + .21*Math.abs(sin(k*19.7 + i*2 + j));
        box([-2.48,y+h/2,z+.095*k],[.32,h,.075], k%3 === 0 ? pale : k%2 ? dark : wood, .065);
        box([-2.31,y+.06,z+.095*k],[.01,.02,.065],edge);
      }
      for (let k = 0; k < i; k++) box([-2.48,y+.035+.064*k,z+.92],[.34,.055,.31],k%2 ? pale : dark, .065);
    }
  }
  box([-2.77,1.89,-1.19],[.04,.74,.72],pale);
  room.patch(25,25,dark,(u,v) => [[-2.738,1.55+v*.68,-1.51+u*.64], v < .3+.25*sin(7*u)+.23*u ? 2 : .9]);
  const plant = (x: number,y: number,z: number,s: number) => {
    room.patch(32,12,pale,(u,v) => [[x+.19*s*cos(tau*u)*(.75+v*.25),y+.4*s*v,z+.19*s*sin(tau*u)*(.75+v*.25)],.95+.4*sin(tau*u)]);
    for (let i = 0; i < 15; i++) {
      const a = i * 2.4, length = .19 + i * .016;
      room.patch(8,18,[68,164,128],(u,v) => {
        const w = .08 * (2*u-1)*sin(v*PI);
        return [[x+s*(cos(a)*length*v+sin(a)*w), y+s*(.38+v*(1.34-i*.032)-.43*v*v-.034*Math.abs(2*u-1)), z+s*(sin(a)*length*v-cos(a)*w)],.52+.42*v+.27*cos(a)+.2*u];
      });
    }
  };
  plant(-2.34,0,-1.12,1);
  plant(-2.5,2.14,-3.78,.5);
  plant(-2.52,2.14,-2.2,.4);
  // Workstation, monitor, lamp, mug, books, keyboard, rolling chair.
  box([1.26,.78,-4.16],[2.58,.07,.85],wood);
  for (const z of [-4.5,-3.8]) box([.09,.38,z],[.056,.76,.056],pale);
  box([2.17,.38,-4.15],[.61,.75,.72],dark);
  for (let i = 0; i < 3; i++) {
    box([2.17,.15+i*.23,-3.77],[.59,.215,.041],wood);
    box([2.17,.19+i*.23,-3.743],[.16,.02,.025],edge);
  }
  box([1.21,1.03,-4.36],[.095,.44,.1],dark);
  box([1.21,1.36,-4.34],[1.02,.63,.072],pale);
  box([1.21,1.36,-4.29],[.968,.579,.02],[16,31,44]);
  for (let i = 0; i < 8; i++) {
    const w = .2+.27*Math.abs(cos(i*1.9));
    box([.8+(i%3)*.04+w*.5,1.58-.06*i,-4.27],[w,.013,.008], i%3 ? pale : edge);
  }
  box([1.22,.84,-3.93],[.72,.033,.22],pale);
  room.oval([1.79,.85,-3.91],[.046,.025,.08],pale);
  for (let i=0;i<5;i++) box([.19+i*.075,.956,-4.32],[.062,.30,.22],i%2 ? dark : pale);
  room.patch(20,8,edge,(u,v) => [[1.88+.069*cos(u*tau),.82+v*.17,-4.23+.069*sin(u*tau)],.72+.3*cos(u*tau)]);
  room.oval([2.3,.846,-4.21],[.15,.036,.14],pale);
  room.patch(3,16,pale,(u,v) => [[2.31+u*.025+.14*v,.86+v*.59,-4.21],1]);
  room.patch(3,16,pale,(u,v) => [[2.45+u*.025-.39*v,1.45+v*.22,-4.21],1]);
  room.oval([2.06,1.64,-4.21],[.15,.103,.12],edge);
  box([1.1,.52,-3.33],[.58,.12,.53],dark);
  box([1.1,.88,-3.065],[.55,.65,.1],[64,100,135]);
  box([1.1,.26,-3.33],[.066,.52,.066],pale);
  for (const dx of [-.32,.32]) {
    box([1.1+dx,.7,-3.28],[.055,.29,.05],pale);
    box([1.1+dx,.825,-3.28],[.07,.048,.39],dark);
    box([1.1+dx*.48,.095,-3.33],[.33,.044,.05],pale);
    room.oval([1.1+dx,.055,-3.33],[.064,.055,.05],dark,8);
  }
  return room.finish(false);
}

let room: Surface | undefined;
export function sampleDemo(time: number, personOnly = false): SceneData & { track: TrackState } {
  const walker = new Sampler();
  const phase = time * .53, gait = 5.3*time;
  const x = 1.53*sin(phase), z = -2.2+.58*cos(phase);
  const angle = Math.atan2(1.53*cos(phase), -.58*sin(phase));
  const bob = .02*cos(gait*2);
  const local = (side: number, height: number, forward = 0): Vec3 =>
    [x+cos(angle)*side+sin(angle)*forward, height, z+cos(angle)*forward-sin(angle)*side];
  const joint = (side: number, y: number, f = 0) => local(side,y+bob,f);
  const joints = Array.from({length:33}, () => joint(0,1.68,.075));
  const mint: Vec3 = [85,246,182];
  const tube = (start: Vec3, end: Vec3, a: number, b: number) => {
    const [dx,dy,dz] = end.map((v,i) => v-start[i]);
    const magnitude = Math.hypot(dx,dy,dz);
    const h = Math.hypot(dx,dy);
    walker.patch(16,18,mint,(u,v) => {
      const r = (a+(b-a)*v) * (.97+.15*sin(v*PI));
      const c = cos(tau*u), s = sin(tau*u);
      const nx = (dy*c+dx*dz*s/magnitude)/h, ny = (-dx*c+dy*dz*s/magnitude)/h, nz = -s*h/magnitude;
      return [[start[0]+dx*v+r*nx,start[1]+dy*v+r*ny,start[2]+dz*v+r*nz],.67+.42*ny+.32*nz-.29*nx];
    });
  };
  walker.oval(joint(0,1.65,.052),[.114,.145,.113],mint,23);
  walker.oval(joint(0,1.60,.128),[.071,.084,.07],mint);
  tube(joint(0,1.57,.05),joint(0,1.4,.025),.063,.084);
  walker.patch(32,25,mint,(u,v) => {
    const a = u*tau;
    const r = .15+.047*v+.035*sin(3*PI*v)-.025*v**12;
    const light = .67+.42*sin(a-angle)-.21*cos(a-angle)+.23*v;
    return [joint(r*cos(a),.91+.55*v,.12*sin(a)+v*.028),light];
  });
  walker.oval(joint(0,.94),[.15,.142,.15],mint);
  for (let side=0;side<2;side++) {
    const sign = side ? 1 : -1, step = sin(gait)*sign, lift = Math.max(0,cos(gait)*sign);
    joints[7+side]=joint(.1*sign,1.65,.045);
    joints[11+side]=joint(.19*sign,1.40,.02);
    joints[13+side]=joint(.23*sign,1.13,-.05-.145*step);
    joints[15+side]=joint(.237*sign,.88+.055*Math.abs(step),.04-.315*step);
    joints[23+side]=joint(.102*sign,.94);
    joints[25+side]=joint(.11*sign,.526+.07*lift,.04+.157*step+.12*lift);
    joints[27+side]=local(.115*sign,.092+.125*lift,.36*step-.06*lift);
    joints[31+side]=local(.115*sign,.051+.115*lift,.36*step+.16-.06*lift);
    for (const [a,b,r1,r2] of [[11,13,.074,.05],[13,15,.055,.037],[23,25,.096,.069],[25,27,.072,.041],[27,31,.052,.039]]) {
      tube(joints[a+side],joints[b+side],r1,r2);
      walker.oval(joints[a+side],[r1,r1,r1],mint,10);
    }
    walker.oval(joints[15+side],[.047,.082,.043],mint,10);
    walker.oval(joints[31+side],[.065,.044,.059],mint,10);
  }
  const person = walker.finish(true);
  return { demo:true, timestamp:time, surfaces: personOnly ? [person] : [room ??= makeRoom(), person],
    track:{ position:joint(0,.94), joints, timestamp:time, confidence:1 } };
}
