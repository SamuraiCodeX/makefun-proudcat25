[![make.fun · u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8](https://make.fun/badge/u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8.svg)](https://make.fun/bounty/u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8)
[![rank](https://make.fun/badge/u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8/SamuraiCodeX/makefun-proudcat25/rank.svg)](https://make.fun/bounty/u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8)
[![reward](https://make.fun/badge/u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8/SamuraiCodeX/makefun-proudcat25/reward.svg)](https://make.fun/bounty/u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-proud-cat-obvious-crime-scene-wordless-588862d8)

# The Plant Chose Violence

Wordless: a blue-grey tabby sits in serene, chin-up pride beside an overturned terracotta pot, spilled soil, paw prints leading away, and a plant that clearly threw itself. A leaf rests on his head like a tiny crown; he is keeping it. Rendered procedurally at 1024x1024 with a hand-rolled PNG encoder (node:zlib + CRC32) and a small shape rasterizer supersampled 2x, then box-downscaled. The soil scatter uses a seeded PRNG, so every run produces the identical image.

## Run

Requires Node.js (stdlib only, no dependencies, no network). Deterministic:
every run writes the identical `entry.png`.

```sh
MAKEFUN_OUTPUT_DIR=/output node main.ts
```

Output is written to `$MAKEFUN_OUTPUT_DIR/entry.png` (defaults to `/output/entry.png`).
