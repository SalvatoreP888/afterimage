# Surface viewer contract

## Inputs and coordinates

One or two stationary webcams supply unmirrored RGB, relative inverse depth and
optional MediaPipe masks and image landmarks. Each depth image is at most
192 × 144. The coordinate frame is +X right, +Y up, −Z forward. Camera 1 sits
at the assumed height, looking along −Z. Its distance mapping is

`distance = 1 / (1/far + inverseDepth * (1/near - 1/far))`.

While matching, a frozen RGB sample up to 576 × 432 supplies ORB keypoints.
The worker maps those features back to depth pixel centers for motion checks,
person exclusion and pose estimation. It counts at most one match per 3 × 3
region in the first depth grid.

The automatic alignment worker estimates Camera 2’s relative position, focal
length and inverse-depth mapping from shared stationary features. It requires
two consistent poses. The cameras have independent clocks for exposure and
inference. All frame timestamps use the page’s monotonic clock in seconds.
The geometry is approximate and unobserved areas can have holes.

## Observations

- Each camera can render and export its own local 3D reconstruction. Before
  alignment, Orbit and Top show both local scans on a common grid using a
  fixed display offset. This provisional layout cannot be exported. Front
  displays each camera in its own pane. A second projection of
  Camera 2 in Camera 1's coordinates becomes available after alignment.
  Switching views keeps capture and the background estimates running.
- Each camera owns a background grid and a per-ray stability classifier. At
  least five matching observations over at least 1.5 seconds confirm a ray.
  A mask value above 0.18 interrupts background learning. Confirmed depth
  survives a person occlusion and model drift for similar RGB.
- Current unmasked pixels appear immediately in the room layer. A new stable
  observation at the same pixel replaces the old background. Each ray stores
  a single learned depth. No historical body mesh accumulates.
- The current person mask starts at 0.55 confidence. Values between the
  thresholds leave a gap or reveal a previously learned background.
- Each surface holds vertex positions, display RGB, valid point indices and
  triangle indices. Neighboring triangles stop at invalid rays, class changes
  and large depth jumps. The shorter diagonal is preferred.
- Both aligned views contribute room geometry. One recent silhouette and
  its corresponding pose are selected, preferring a tracked mask and Camera 1.
  This avoids drawing two time-offset copies of the same person.
- The tracked anchor is the midpoint of visible hips or shoulders. Joints use
  local masked depth. A four-second path keeps up to 100 ground positions and
  breaks across long gaps or large jumps. The synthetic walk uses a separate
  clock that advances only while the demo is playing.

## Drawing and interaction

`RoomScene` owns the only drawing canvas, Three.js camera, OrbitControls,
scheduled draw, resize observer, projected guides and labels. The first frame
fits the current geometry. Demo uses orthographic framing. Live Front looks
along Camera 1’s axis for natural proportions, while Orbit starts at a small
offset. Top looks down at the room. Follow retargets the virtual camera.
The grid and guides provide orientation without writing depth. Color changes
preserve the camera. There is no object picking.

WebGL2 handles depth testing across overlapping room and person meshes.
Three.js built-in materials draw indexed triangles and sample points. Attributes
grow to peak layer size and are reused. The static demo room is uploaded once
per color change. The three live layers have at most 82,944 vertices total.
Rendering is scheduled on data or view changes. The demo requests updates
every 50 ms. Renderer FPS counts actual draws, and depth Hz counts frame
deliveries. Neither value is guaranteed.

On initialization failure, shader failure or context loss, Canvas2D replaces
the WebGL canvas and rasterizes the same triangles with a CPU depth buffer.
Its backing resolution is capped at 1000 × 850 with preserved aspect. WebGL
caps pixel ratio at 1.75. Pointer rotation, pinch, zoom buttons and presets
share one controller. Hidden pages pause input and a reduced-motion preference
starts Demo with a still frame. Disposal cancels drawing, disconnects the
observer and releases controls, geometry, materials and the context.

## Export and verification

PLY serializes valid points from the current layers with their original RGB,
alpha, nominal display radius, age at the current frame and a person flag.
This is a point cloud with approximate units. It excludes guide overlays.
The preview triangles are not a watertight reconstruction.

Run `npm test` for numerical checks and `python tests/check_viewer.py` against
a local production preview for WebGL2 and software pixel checks.
