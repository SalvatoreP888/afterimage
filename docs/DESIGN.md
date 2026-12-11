# Room viewer

The main scene fills the space between a compact capture header and a live
metrics strip. A single settings panel holds source selection, scene colors,
tracking layers and advanced geometry. Expand hides the panel. On narrow
screens the scene precedes the controls, with the view selector on a separate
row. Camera previews are opt-in diagnostics.

The background is charcoal navy (#0b121c), with a lighter panel (#151e29),
pale text (#f1f5fc) and mint active controls (#5cf2c4). Blue represents sampled
room surfaces. Mint distinguishes the current person. A label, ground ring and
dotted trajectory provide redundant cues where tracking is available.
Original color, Depth and Recency share the same geometry. Depth is relative
to Camera 1’s forward axis. Recency spans the last three observation seconds.

Demo opens on a synthetic cutaway room. Webcam opens along the first camera’s
optical axis. Neither switches automatically to the other on error. The
viewer never inserts demo geometry into live results. See [ENGINE.md](ENGINE.md)
for data, camera and fallback behavior.
