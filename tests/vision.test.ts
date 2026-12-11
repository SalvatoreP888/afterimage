import test from 'node:test';
import assert from 'node:assert/strict';
import { RelativeDepthNormalizer, resizeMask } from '../src/vision/normalization';
import { VisionPipeline } from '../src/vision/VisionPipeline';
import type { WorkerRequest, WorkerResponse } from '../src/vision/protocol';
import type { DepthFrame } from '../src/core/types';

test('inverse depth keeps near values high and clips outliers', () => {
  const normalizer = new RelativeDepthNormalizer();
  const values = Float32Array.from({ length: 1000 }, (_, i) => i);
  values[999] = 1e8;
  const result = normalizer.normalize(values, 1);
  assert.equal(result[0], 0);
  assert.equal(result[999], 1);
  assert.ok(result[500] > 0.45 && result[500] < 0.55);
  assert.ok(result[750] > result[250]);
});

test('new frame ranges change slowly instead of resetting geometry every frame', () => {
  const normalizer = new RelativeDepthNormalizer();
  const baseline = Float32Array.from({ length: 1000 }, (_, i) => i / 10);
  const initial = normalizer.normalize(baseline, 1);
  const moved = Float32Array.from(baseline, (value) => value + 10);
  const adapted = normalizer.normalize(moved, 1.05);
  // A new near object cannot instantly renormalize the whole scene back to 0.5.
  assert.ok(adapted[500] - initial[500] > 0.09);
  assert.ok(adapted[500] - initial[500] < 0.12);
  const unchanged = normalizer.normalize(moved, 1.05);
  assert.deepEqual(unchanged, adapted);
});

test('invalid depth stays invalid, and a completely invalid model frame is rejected', () => {
  const normalizer = new RelativeDepthNormalizer();
  const result = normalizer.normalize([1, Number.NaN, 2, 3, 4], 0);
  assert.ok(Number.isNaN(result[1]));
  assert.ok(Number.isFinite(result[0]));
  assert.throws(() => normalizer.normalize([Number.NaN, Infinity], 1), /no finite/);
});

test('normalizer reset removes stale bounds when a new camera starts', () => {
  const normalizer = new RelativeDepthNormalizer();
  normalizer.normalize([0, 10, 20, 30, 40, 50], 1);
  normalizer.reset();
  const reset = normalizer.normalize([100, 110, 120, 130, 140, 150], 2);
  const fresh = new RelativeDepthNormalizer().normalize([100, 110, 120, 130, 140, 150], 2);
  assert.deepEqual(reset, fresh);
});

test('pose mask resizing preserves left/right registration and confidence bounds', () => {
  const mask = resizeMask([0, 1, 0, 1], 2, 2, 4, 4);
  for (let y = 0; y < 4; y++) {
    assert.equal(mask[y * 4], 0);
    assert.equal(mask[y * 4 + 3], 1);
    assert.ok(mask[y * 4 + 1] < mask[y * 4 + 2]);
  }
  assert.throws(() => resizeMask([0, 1], 2, 2, 4, 4), /dimensions/);
});

test('pause and stop discard already-running inference without adding a frame queue', async () => {
  class FakeWorker {
    static instances: FakeWorker[] = [];
    onmessage: ((event: { data: WorkerResponse }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    frames: Extract<WorkerRequest, { type: 'frame' }>[] = [];
    terminated = false;
    constructor() { FakeWorker.instances.push(this); }
    postMessage(message: WorkerRequest): void {
      if (message.type === 'init') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready', backend: 'test backend' } }));
      else this.frames.push(message);
    }
    finish(index: number): void {
      const frame = this.frames[index];
      this.onmessage?.({ data: {
        type: 'frame', id: frame.id, depth: new Float32Array(frame.width * frame.height).fill(0.5),
        inferenceMs: 10, backend: 'test backend',
      } });
    }
    terminate(): void { this.terminated = true; }
  }
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (name: string, value: unknown) => {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  const fakeCanvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage: () => {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(127) }) }),
  };
  setGlobal('window', { isSecureContext: true, Worker: FakeWorker, OffscreenCanvas: class {} });
  setGlobal('Worker', FakeWorker);
  setGlobal('document', { hidden: false, createElement: () => fakeCanvas });
  const waitFor = async (predicate: () => boolean) => {
    const deadline = Date.now() + 1500;
    while (!predicate()) {
      assert.ok(Date.now() < deadline, 'timed out waiting for inference state');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const frames: DepthFrame[] = [];
  const errors: Error[] = [];
  const pipeline = new VisionPipeline({ onFrame: (frame) => frames.push(frame), onStatus: () => {}, onError: (error) => errors.push(error) });
  pipeline.setPersonTracking(false);
  const video = { readyState: 2, videoWidth: 640, videoHeight: 480, currentTime: 0 } as HTMLVideoElement;
  try {
    await pipeline.start(video, { device: 'wasm' });
    const worker = FakeWorker.instances.at(-1)!;
    await waitFor(() => worker.frames.length === 1);
    video.currentTime = 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(worker.frames.length, 1, 'no additional frame queued while inference is busy');
    pipeline.setPaused(true);
    worker.finish(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(frames.length, 0, 'paused result discarded');
    pipeline.setPaused(false);
    await waitFor(() => worker.frames.length === 2);
    worker.finish(1);
    await waitFor(() => frames.length === 1);
    assert.equal(frames[0].rgba.length, frames[0].depth.length * 4);
    assert.equal(frames[0].rgba[0], 127);
    assert.notEqual(frames[0].rgba, worker.frames[1].rgba, 'retains a separate synchronized RGB buffer');
    video.currentTime = 2;
    await waitFor(() => worker.frames.length === 3);
    pipeline.stop();
    worker.finish(2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(frames.length, 1, 'stopped result discarded');
    assert.ok(worker.terminated);
    assert.deepEqual(errors, []);
  } finally {
    await pipeline.dispose();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
