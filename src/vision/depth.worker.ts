import { RelativeDepthNormalizer } from './normalization';
import type { WorkerRequest, WorkerResponse, InferenceDevice } from './protocol';

const MODEL = 'onnx-community/depth-anything-v2-small';
const REVISION = '4472b7362082ad9968fee890ca0f1e5aca36b93d';
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
};

type DepthResult = { predicted_depth: { data: ArrayLike<number>; dims: number[]; dispose?: () => void } };
type Estimator = {
  (image: unknown): Promise<DepthResult | DepthResult[]>;
  processor?: { image_processor?: { size: { width: number; height: number } }; size?: { width: number; height: number } };
  dispose(): Promise<void>;
};

let estimator: Estimator | null = null;
let RawImageClass: typeof import('@huggingface/transformers').RawImage;
let backend = '';
let busy = false;
const normalizer = new RelativeDepthNormalizer();

function failure(error: unknown, device?: InferenceDevice): string {
  const details = error instanceof Error ? error.message : String(error);
  if (device === 'webgpu') {
    return `WebGPU depth initialization failed. Update Chrome and enable hardware acceleration, or select CPU (slower). ${details}`;
  }
  return `Depth estimation failed. Check the model download connection and reload to retry. ${details}`;
}

async function initialize(device: InferenceDevice): Promise<void> {
  backend = device === 'webgpu' ? 'WebGPU · Depth Anything V2' : 'WASM CPU · Depth Anything V2';
  scope.postMessage({ type: 'status', status: {
    phase: 'loading', backend,
    message: device === 'webgpu' ? 'Loading local depth model (about 99 MB on first use)…' : 'Loading CPU depth model (about 27 MB on first use). CPU capture will be slower.',
  } });
  try {
    const { env, pipeline, RawImage } = await import('@huggingface/transformers');
    RawImageClass = RawImage;
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    if (env.backends.onnx.wasm) {
      // Works without cross-origin isolation / SharedArrayBuffer, including a private hosted preview.
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.proxy = false;
    }
    const loaded = await pipeline('depth-estimation', MODEL, {
      revision: REVISION,
      device,
      dtype: device === 'webgpu' ? 'fp32' : 'q8',
      progress_callback: (progress: { status: string; file?: string; progress?: number }) => {
        if (progress.status === 'progress') {
          const percentage = Number.isFinite(progress.progress) ? Math.round(progress.progress!) : undefined;
          scope.postMessage({ type: 'status', status: {
            phase: 'loading', backend, progress: percentage,
            message: `Downloading ${progress.file ?? 'model'}${percentage === undefined ? '' : ` · ${percentage}%`}`,
          } });
        } else if (progress.status === 'done') {
          scope.postMessage({ type: 'status', status: {
            phase: 'loading', backend, message: 'Preparing local inference…',
          } });
        }
      },
    });
    estimator = loaded as unknown as Estimator;
    // 294 is divisible by the model's 14-pixel patch size. Lower resolution
    // trades fine detail for latency; the output is upsampled to the captured RGB size.
    const processor = estimator.processor?.image_processor ?? estimator.processor;
    if (processor && 'size' in processor) processor.size = { width: 294, height: 294 };
    normalizer.reset();
    scope.postMessage({ type: 'ready', backend });
  } catch (error) {
    scope.postMessage({ type: 'error', message: failure(error, device) });
  }
}

async function infer(request: Extract<WorkerRequest, { type: 'frame' }>): Promise<void> {
  if (!estimator || busy) {
    scope.postMessage({ type: 'error', id: request.id, message: 'The depth worker is not ready for this frame.' });
    return;
  }
  busy = true;
  const started = performance.now();
  let result: DepthResult | undefined;
  try {
    const image = new RawImageClass(request.rgba, request.width, request.height, 4);
    const prediction = await estimator(image);
    result = Array.isArray(prediction) ? prediction[0] : prediction;
    if (result.predicted_depth.data.length !== request.width * request.height) {
      throw new Error('Depth output size does not match the captured RGB frame.');
    }
    const depth = normalizer.normalize(result.predicted_depth.data, request.timestamp);
    scope.postMessage({
      type: 'frame', id: request.id, depth,
      inferenceMs: performance.now() - started, backend,
    }, [depth.buffer]);
  } catch (error) {
    scope.postMessage({ type: 'error', id: request.id, message: failure(error) });
  } finally {
    result?.predicted_depth.dispose?.();
    busy = false;
  }
}

scope.onmessage = ({ data }) => {
  if (data.type === 'init') void initialize(data.device);
  else void infer(data);
};
