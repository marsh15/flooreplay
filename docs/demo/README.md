# Demo media

Recorded from the public hosted demo, which uses the synthetic "Tiruppur Knits" workspace. Nothing here needs an account or makes a write.

| File | Shows |
| --- | --- |
| `walkthrough.gif`, `walkthrough.mp4` | Order list → POLO-221 workbench → knowledge timeline scrub (READY, CONFLICTING, READY) → fact details → replay lab, about 25 seconds |
| `order-workbench.png` | POLO-221 at the 13:00 IST cutoff: ACCEPT, evidence gate READY, constraint checks and the decision digest |
| `knowledge-timeline.png` | The same order at 10:30 IST, when the dyeing-house shade note puts the stock figure in conflict |
| `replay-lab.png` | A candidate policy compared with the adopted one, with its parameter changes |

To record again, run this from `frontend/` so the script can use its Playwright install. Pass a base URL to record a local stack instead of the hosted demo.

```sh
node ../docs/demo/record-demo.mjs
```

The script writes the screenshots and `walkthrough.webm`. Convert the video for the README with:

```sh
cd docs/demo
ffmpeg -ss 1.8 -i walkthrough.webm -c:v libx264 -pix_fmt yuv420p -crf 26 -movflags +faststart walkthrough.mp4
ffmpeg -ss 1.8 -i walkthrough.webm -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" walkthrough.gif
rm walkthrough.webm
```

The `-ss 1.8` skips the blank page and loading state before the order list appears. Media for the earlier incident workbench is in [docs/v1/demo](../v1/demo/README.md).
