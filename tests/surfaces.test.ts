import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraSurface, combineViews, exportSurfacePLY, previewViews } from '../src/core/surfaces';
import type { DepthFrame } from '../src/core/types';
import { paint } from '../src/scene/SurfaceRenderer';

const settings = { near: .5, far: 5, horizontalFov: 65, cameraHeight: 1.4, stride: 1, personOnly: false };
function frame(timestamp: number, person = -1): DepthFrame {
  const depth = new Float32Array(12).fill(.25);
  const rgba = new Uint8ClampedArray(48).fill(80);
  const mask = new Float32Array(12);
  if (person !== -1) {
    mask[person] = 1;
    depth[person] = .85;
    rgba.set([250,200,160,255], person*4);
  }
  return { width: 4, height: 3, depth, rgba, mask, timestamp, inferenceMs: 0, backend: 'fixture' };
}

test('triangles preserve a continuous surface without bridging depth steps, masks or missing samples', () => {
  const camera = new CameraSurface();
  const complete = camera.update(frame(0),settings);
  assert.equal(complete.room.triangles.length, 36);
  assert.equal(complete.person.points.length, 0);
  const image = frame(1, 10);
  image.depth[1] = NaN;
  for (const i of [3,7,11]) image.depth[i] = 1;
  const { room, person } = camera.update(image,settings);
  assert.ok(room.triangles.length > 0);
  assert.ok(room.triangles.every(i => i !== 1 && i !== 10 && i%4 !== 3));
  assert.deepEqual([...person.points],[10]);
  assert.equal(room.points.length, 10);
  assert.throws(() => camera.update({...image,timestamp:2,rgba:image.rgba.slice(1)},settings));
});

test('a learned surface survives occlusion, replaces a moved object, and never retains an old body', () => {
  const camera = new CameraSurface();
  for (let t=0;t<=4;t++) camera.update(frame(t),settings);
  const {room,person} = camera.update(frame(5,5),settings);
  assert.equal(room.points.length,12);
  assert.equal(room.rgb[15],80);
  assert.equal(person.rgb[15],250);
  const next = camera.update(frame(6,7),settings);
  assert.deepEqual([...next.person.points],[7]);
  assert.equal(camera.update(frame(4,1),settings),next);
  const oldDepth = room.positions[17];
  const changed = frame(7);
  changed.depth[5]=.96;
  assert.equal(camera.update(changed,settings).room.positions[17], oldDepth);
  changed.rgba[20]=180;
  for (let t=8;t<13;t++) camera.update({...changed,timestamp:t},settings);
  const moved = camera.update(frame(13,5),settings);
  assert.equal(moved.room.points.length,12);
  assert.notEqual(moved.room.positions[17],oldDepth);
});

test('aligned cameras retain both rooms and exactly one current person, including on export', () => {
  const a = new CameraSurface().update(frame(1,2),settings);
  const b = new CameraSurface().update(frame(1,4),settings);
  const inputs = new Map([['cam-1',a],['cam-2',b]]);
  const full = combineViews(inputs,false);
  assert.deepEqual(full.surfaces,[a.room,b.room,a.person]);
  assert.deepEqual(combineViews(inputs,false,false).surfaces,[a.room,a.person]);
  assert.deepEqual(combineViews(inputs,false,true).surfaces,full.surfaces);
  assert.match(exportSurfacePLY(full),/element vertex 23\n/);
  inputs.set('cam-2',{ ...b,timestamp:3 });
  const isolated = combineViews(inputs,true);
  assert.deepEqual(isolated.surfaces,[b.person]);
  assert.match(exportSurfacePLY(isolated),/element vertex 1\n/);
  assert.equal(combineViews(new Map([['cam-1',new CameraSurface().update(frame(5),settings)]]),true).surfaces.length,0);
});

test('preview places both scans and silhouettes in one world without changing or exporting local coordinates', () => {
  const a = new CameraSurface().update(frame(1,2),settings);
  const b = new CameraSurface().update(frame(1,4),settings);
  const x = b.room.positions[0];
  const scene = previewViews(a,b,settings);
  assert.equal(scene.surfaces.length,4);
  assert.ok(scene.surfaces[0].positions[0] < 0 && scene.surfaces[1].positions[0] > 0);
  assert.ok(scene.surfaces[2].positions[6] < 0 && scene.surfaces[3].positions[12] > 0);
  assert.equal(b.room.positions[0],x);
  assert.equal(previewViews(a,b,{...settings,personOnly:true}).surfaces.length,2);
  assert.throws(() => exportSurfacePLY(scene), /alignment/);
});

test('room colors distinguish people from unconfirmed background while original color preserves RGB', () => {
  const { room, person } = new CameraSurface().update(frame(0,1),settings);
  const options = {mode:'room', near:.5, far:5, dots:1} as const;
  const background = paint(room, options, 0);
  const subject = paint(person, options, 0);
  assert.ok(background.fill[2] > background.fill[1]);
  assert.ok(subject.fill[4] > subject.fill[5]);
  assert.equal(background.fill[3],0);
  assert.deepEqual(paint(person,{...options,mode:'rgb'},0).fill, person.rgb);
});

test('laptop framing tracks visible shoulders without projecting hidden legs or using mismatched metric scale', () => {
  const image = frame(1);
  image.mask!.fill(1);
  const landmarks = Array.from({length:33}, (_,i) => ({x:.5,y:i>=23 ? 1.2 : .5,z:0}));
  image.pose = { confidence:.5, imageLandmarks:landmarks, worldLandmarks:landmarks.map(p => ({...p,x:20})) };
  const { track } = new CameraSurface().update(image,settings);
  assert.ok(track);
  assert.equal(track.visible?.[23],false);
  assert.equal(track.visible?.[11],true);
  assert.deepEqual(track.joints?.[11],track.position);
});
