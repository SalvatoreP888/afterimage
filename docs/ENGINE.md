# Reconstruction and rendering contract

Afterimage projects a real RGB frame using that same frame's **estimated relative inverse depth**. It stores the resulting colored surface samples as Gaussian surfels. It does not optimize a 3D Gaussian Splatting radiance field, recover unseen surfaces, or reconstruct a closed mesh. Standard PLY exports contain points and optional radius/age fields, not trained 3DGS parameters.

## Coordinate frame and scale

The room convention is right +X, up +Y, backward +Z. The unmirrored camera is at `(0, cameraHeight, 0)` and looks down −Z. Horizontal field of view determines the pinhole focal length; square pixels are assumed. The relative inverse-depth model has an arbitrary scale. The near/far controls define a mapping:

`distance = 1 / (1/far + inverseDepth * (1/near - 1/far))`.

These approximate distances are useful for visualization. They are not measured room coordinates. MediaPipe's world landmarks are hip-relative; the estimated image-space hip depth anchors them in the viewer. A real calibrated multicamera system should replace this anchor with triangulated room coordinates.

In two-camera mode the browser fits each lens and both poses from a printed
ChArUco checkerboard. It undistorts each pixel ray and transforms each sample to
the common room frame with its floor at y=0. Camera 1 defines the horizontal forward
direction. The two streams feed one voxel cache with their own frame timestamps.
Near/far still map estimated relative depth, so calibrated pose alone does not
correct independent depth errors or synchronize exposures. Live person tracking
uses Camera 1.

## Temporal memory

Each voxel stores position, RGB, radius, heuristic confidence, birth time, and last observation time. Static and person-mask observations use separate voxel namespaces. Repeated observations update the same voxel while keeping its birth time. The LRU cache has a hard capacity; default 65,000 cells. Out-of-order observations cannot refresh existing cells.

`opacity = confidence × smoothstep(0, fadeIn, now − born) × 2^(−(now − lastSeen)/halfLife)`.

Person-mask samples use `motionHalfLife`; other samples use `halfLife`. The renderer updates the clock every frame even when depth inference is slower or the camera is paused. Old cells are pruned after their visibility becomes negligible. Confidence is a depth-edge/segmentation heuristic, not a calibrated model probability or geometric uncertainty estimate.

## Renderer

One Three.js scene owns a single WebGL context, one perspective camera, one RAF loop, one point geometry, and one custom shader. Every point is a truncated Gaussian alpha footprint. A perspective-derived ellipse approximates the footprint of an isotropic 3D Gaussian. No learned covariance, spherical harmonics, differentiable optimization, or screen-space densification is implemented. Splats are sorted back-to-front after data updates and at up to about 8 Hz during camera-only changes, with normal alpha compositing; very rapid camera motion can briefly show sorting artifacts.

Typed arrays and reused GPU attributes bound memory. Geometry uploads follow ingestion; shader-only aging continues between uploads. Pixel ratio is capped at 1.75. Rendering pauses while the document is hidden. Orbit, front, and top views, focus-follow, reset, skeleton, and a fading ground-projected path expose the same scene. The path resets on a large tracking jump rather than drawing a false link across a discontinuity.

If WebGL2 context creation fails, `SoftwareSplatScene` renders the **same actual SplatBuffers** through Canvas2D. It displays up to 7,600 sampled surfels, prioritizes current person observations, applies the same age-opacity equation, and draws cached Gaussian sprites in perspective with depth sorting. The original cache and export remain full resolution. It has the same public scene API and uses a capped 20 Hz rendering loop. Pointer orbit, shift/right-drag pan, wheel/pinch zoom, named views, follow, skeleton, and aging path are retained. It is explicitly presented as a software preview. Exactly one primary renderer is active; there is no alternate invented room replacing failed live data. This preview is a pragmatic software approximation, not evidence that the GPU shader was validated.

The floor/grid and small source-camera frustum are orientation guides. The reference floor does not write depth and therefore cannot erase inferred points below y=0. The guide uses a nominal camera height of 1.35; actual geometry uses the capture configuration.

The synthetic demo is deterministic fabricated geometry for inspecting motion and fading without camera permission. Its coordinates are known by construction and are never reported as webcam measurements.

## Integration

`sampleDemo`, `TemporalSplatMap.ingest`, `SplatScene.update`, and `TrackState.timestamp` all use **the same monotonic time in seconds**, ordinarily `performance.now()/1000`. `SplatScene` renders itself. Call `update(map.buffers(), now, fade)` after ingest/prune; it is also safe to call during a settings update. Call `setTrack` on each valid observation, and `clearTrail` when changing source or resetting. `dispose` tears down the RAF loop, observers, controls, geometries, materials, and WebGL context.

Numerical tests cover fade half-lives, birth/observation times, LRU capacity, static/dynamic separation, pinhole signs, relative-depth mapping, mask handling, PLY structure, and demo validity. Browser verification is still required for GPU shader compilation and interaction.

Reference implementation API documentation: [Three.js](https://threejs.org/docs/).
