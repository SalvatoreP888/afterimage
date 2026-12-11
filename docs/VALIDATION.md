# Verifying the room viewer

1. Run `npm test` and `npm run build`. The tests exercise projection, surface
   topology, room stability, mask separation, aging, two-camera pose recovery,
   camera selection, export, normalization and pause/stop races.
2. Start `npm run preview`. With Python Playwright, Pillow and Chromium available,
   run `python tests/check_viewer.py`. The test checks actual rendered blue and
   mint pixels on both WebGL2 and forced Canvas2D, then switches to Person only.
   Numeric point counters and the presence of a canvas alone cannot establish a
   successful render.
3. Verify that pause holds the scene, including its path. Switch Front, Top and
   Orbit, zoom, fit, change colors and expand the scene. Check the phone layout
   for clipped buttons and horizontal overflow. Simulate a WebGL context loss
   and verify one software canvas replaces the failed renderer.
4. Start one webcam, then add a second. Confirm that both remain active during
   alignment, the scene combines only after sufficient shared room features,
   and the PLY vertex count matches its header. Stop or unplug Camera 2 and
   confirm Camera 1 remains usable.
5. For offline geometry checks run
   `python -m unittest discover -s tests -p test_calibration.py` in the
   calibration virtual environment.

The cloud checks use Chromium, simulated camera streams and model fixtures.
These checks cannot establish physical camera accuracy, WebGPU performance,
latency, sustained thermals or hardware permission behavior on a particular Mac.
