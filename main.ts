// "The Plant Chose Violence" — a wordless one-image story.
//
// A blue-grey tabby sits in a shaft of window sunlight, chin high, eyes
// half closed in regal calm, beside a flowerpot that has clearly thrown
// itself across the floor. Soil paw-prints lead straight to his paws.
// One leaf rests on his head like a crown. He is keeping it.
// There is no text anywhere in the picture; the cat's face does the talking.
//
// Built with the Node.js standard library only: shapes are rasterised into
// a supersampled frame, averaged down to 1024x1024, and encoded as PNG by
// hand (zlib + CRC32). A seeded generator scatters the soil, so repeated
// runs produce byte-identical output.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const EDGE = 1024;
const SS = 2; // supersample factor
const FRAME_EDGE = EDGE * SS;
const MAX_BYTES = 1_048_576;

type RGB = readonly [number, number, number];
const frame = new Uint8ClampedArray(FRAME_EDGE * FRAME_EDGE * 3);

// --- deterministic scatter (splitmix-style) --------------------------------
let seedState = 0xca7_2025 >>> 0;
function roll(): number {
  seedState = (seedState + 0x9e3779b9) >>> 0;
  let z = seedState;
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return ((z ^ (z >>> 15)) >>> 0) / 4294967296;
}
const rollBetween = (lo: number, hi: number): number => lo + roll() * (hi - lo);

// --- raster primitives (coordinates in final 1024 space) -------------------
function blendAt(px: number, py: number, colour: RGB, alpha: number): void {
  if (px < 0 || py < 0 || px >= FRAME_EDGE || py >= FRAME_EDGE) return;
  const i = (py * FRAME_EDGE + px) * 3;
  frame[i] = frame[i] * (1 - alpha) + colour[0] * alpha;
  frame[i + 1] = frame[i + 1] * (1 - alpha) + colour[1] * alpha;
  frame[i + 2] = frame[i + 2] * (1 - alpha) + colour[2] * alpha;
}

function band(y0: number, y1: number, top: RGB, bottom: RGB): void {
  for (let y = Math.max(0, Math.floor(y0 * SS)); y < Math.min(FRAME_EDGE, Math.ceil(y1 * SS)); y++) {
    const t = (y / SS - y0) / (y1 - y0);
    const row: RGB = [
      top[0] + (bottom[0] - top[0]) * t,
      top[1] + (bottom[1] - top[1]) * t,
      top[2] + (bottom[2] - top[2]) * t,
    ];
    for (let x = 0; x < FRAME_EDGE; x++) blendAt(x, y, row, 1);
  }
}

function rect(x0: number, y0: number, x1: number, y1: number, colour: RGB, alpha = 1): void {
  const xa = Math.max(0, Math.floor(x0 * SS));
  const xb = Math.min(FRAME_EDGE, Math.ceil(x1 * SS));
  const ya = Math.max(0, Math.floor(y0 * SS));
  const yb = Math.min(FRAME_EDGE, Math.ceil(y1 * SS));
  for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) blendAt(x, y, colour, alpha);
}

function ellipse(
  cx: number, cy: number, rx: number, ry: number,
  colour: RGB, alpha = 1, tilt = 0,
): void {
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const reach = Math.hypot(rx, ry) + 2;
  for (let y = Math.floor((cy - reach) * SS); y < Math.ceil((cy + reach) * SS); y++) {
    for (let x = Math.floor((cx - reach) * SS); x < Math.ceil((cx + reach) * SS); x++) {
      const dx = x / SS - cx;
      const dy = y / SS - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (dy * cos - dx * sin) / ry;
      if (u * u + v * v <= 1) blendAt(x, y, colour, alpha);
    }
  }
}

function polygon(points: ReadonlyArray<readonly [number, number]>, colour: RGB, alpha = 1): void {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  for (let y = Math.floor(Math.min(...ys) * SS); y < Math.ceil(Math.max(...ys) * SS); y++) {
    for (let x = Math.floor(Math.min(...xs) * SS); x < Math.ceil(Math.max(...xs) * SS); x++) {
      const fx = x / SS;
      const fy = y / SS;
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if (yi > fy !== yj > fy && fx < ((xj - xi) * (fy - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) blendAt(x, y, colour, alpha);
    }
  }
}

function segment(
  x1: number, y1: number, x2: number, y2: number,
  width: number, colour: RGB, alpha = 1,
): void {
  const r = width / 2;
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy || 1;
  const xa = Math.floor((Math.min(x1, x2) - r - 2) * SS);
  const xb = Math.ceil((Math.max(x1, x2) + r + 2) * SS);
  const ya = Math.floor((Math.min(y1, y2) - r - 2) * SS);
  const yb = Math.ceil((Math.max(y1, y2) + r + 2) * SS);
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const fx = x / SS;
      const fy = y / SS;
      const t = Math.max(0, Math.min(1, ((fx - x1) * vx + (fy - y1) * vy) / len2));
      const ex = fx - (x1 + t * vx);
      const ey = fy - (y1 + t * vy);
      if (ex * ex + ey * ey <= r * r) blendAt(x, y, colour, alpha);
    }
  }
}

function arcStroke(
  cx: number, cy: number, rx: number, ry: number,
  start: number, end: number, width: number, colour: RGB, alpha = 1,
): void {
  const steps = 84;
  let px = cx + rx * Math.cos(start);
  let py = cy + ry * Math.sin(start);
  for (let i = 1; i <= steps; i++) {
    const t = start + ((end - start) * i) / steps;
    const nx = cx + rx * Math.cos(t);
    const ny = cy + ry * Math.sin(t);
    segment(px, py, nx, ny, width, colour, alpha);
    px = nx;
    py = ny;
  }
}

// --- palette ----------------------------------------------------------------
const C = {
  wallHigh: [253, 239, 215] as RGB,
  wallLow: [245, 217, 177] as RGB,
  floorHigh: [198, 152, 106] as RGB,
  floorLow: [156, 110, 70] as RGB,
  soil: [87, 59, 39] as RGB,
  soilDeep: [61, 39, 25] as RGB,
  soilPale: [119, 85, 55] as RGB,
  clay: [197, 103, 67] as RGB,
  clayDeep: [157, 75, 45] as RGB,
  clayPale: [223, 139, 97] as RGB,
  leaf: [73, 151, 85] as RGB,
  leafDeep: [49, 115, 61] as RGB,
  leafPale: [113, 185, 111] as RGB,
  coat: [117, 123, 139] as RGB, // blue-grey tabby
  coatDeep: [81, 87, 103] as RGB,
  coatPale: [169, 175, 191] as RGB,
  cream: [251, 245, 233] as RGB,
  pink: [243, 155, 161] as RGB,
  ink: [43, 41, 51] as RGB,
  gold: [249, 197, 75] as RGB,
  timber: [147, 101, 63] as RGB,
  rug: [96, 130, 138] as RGB,
  rugEdge: [238, 222, 188] as RGB,
};

// --- the sunlit corner -------------------------------------------------------
function paintCorner(): void {
  band(0, 618, C.wallHigh, C.wallLow);
  band(618, EDGE, C.floorHigh, C.floorLow);
  rect(0, 610, EDGE, 626, [171, 127, 85]);
  for (const y of [712, 806, 900, 972]) rect(0, y, EDGE, y + 5, [122, 84, 50], 0.22);
  for (const x of [180, 470, 760]) segment(x, 626, x - 60, EDGE, 5, [122, 84, 50], 0.16);

  // Tall window, right side. The light falls in a deliberate-looking shaft
  // that ends exactly on the cat, as if the sun also approves of him.
  rect(714, 62, 958, 522, C.timber);
  rect(732, 80, 940, 504, [205, 233, 239]);
  rect(824, 80, 844, 504, C.timber);
  rect(732, 280, 940, 300, C.timber);
  ellipse(892, 150, 36, 36, [253, 215, 97], 0.95); // clear of the halo
  polygon([[732, 504], [812, 398], [882, 452], [940, 504]], [131, 183, 129], 0.85);
  polygon([[732, 504], [940, 504], [1024, 800], [470, 800]], [255, 241, 197], 0.15);
  polygon([[760, 504], [880, 504], [960, 760], [600, 760]], [255, 244, 205], 0.12);

  // The surviving plant, exiled to a high wall shelf on the left where
  // the cat cannot reach it. It is upright, and sweating quietly.
  rect(84, 330, 316, 348, C.timber);
  polygon([[112, 348], [140, 348], [112, 392]], C.timber);
  polygon([[288, 348], [260, 348], [288, 392]], C.timber);
  polygon([[168, 330], [234, 330], [222, 268], [180, 268]], C.clay);
  rect(172, 254, 230, 272, C.clayDeep);
  for (const [x, y, tilt] of [[182, 228, -0.7], [202, 208, -0.15], [224, 226, 0.55]] as const) {
    ellipse(x, y, 15, 36, C.leaf, 1, tilt);
    ellipse(x, y - 7, 8, 25, C.leafPale, 0.8, tilt);
  }
  ellipse(146, 222, 7, 12, [150, 200, 230], 0.9, 0.3); // sweat drops
  ellipse(258, 240, 6, 10, [150, 200, 230], 0.85, -0.3);

  // A round rug, centred under the cat like a throne dais.
  ellipse(660, 920, 372, 92, C.rug);
  ellipse(660, 920, 338, 78, C.rugEdge, 0.9);
  ellipse(660, 920, 308, 66, C.rug);
  ellipse(498, 924, 482, 86, [110, 72, 40], 0.22); // soft shadow pool
}

// --- leaves ------------------------------------------------------------------
function drawLeaf(cx: number, cy: number, length: number, tilt: number, colour: RGB): void {
  ellipse(cx, cy, length, length * 0.36, colour, 1, tilt);
  const tipX = cx + Math.cos(tilt) * length;
  const tipY = cy + Math.sin(tilt) * length;
  const baseX = cx - Math.cos(tilt) * length;
  const baseY = cy - Math.sin(tilt) * length;
  segment(baseX, baseY, tipX, tipY, 4, C.leafDeep, 0.7);
}

// --- the crime scene ---------------------------------------------------------
function paintCrimeScene(): void {
  // Soil spill fanning out of the pot mouth, reaching toward the cat.
  ellipse(354, 858, 254, 67, C.soilDeep, 0.95, -0.03);
  ellipse(328, 844, 212, 55, C.soil, 0.98, 0.04);
  ellipse(454, 874, 152, 43, C.soil, 0.95, -0.06);
  ellipse(236, 886, 122, 37, C.soilPale, 0.85, 0.08);
  ellipse(328, 832, 132, 35, C.soilPale, 0.7, -0.02);

  // Clumps and crumbs, denser near the pot.
  for (let i = 0; i < 94; i++) {
    const angle = roll() * Math.PI * 2;
    const distance = Math.pow(roll(), 0.6) * 302;
    const x = 340 + Math.cos(angle) * distance * 1.35;
    const y = 854 + Math.sin(angle) * distance * 0.34;
    if (x < 24 || x > 1000 || y < 742 || y > 990) continue;
    const r = rollBetween(4, 17);
    ellipse(x, y, r, r * 0.68, roll() > 0.5 ? C.soilDeep : C.soilPale, 0.95, roll() * Math.PI);
  }
  // Pale perlite specks.
  for (let i = 0; i < 44; i++) {
    ellipse(rollBetween(128, 654), rollBetween(800, 912), 3.5, 2.6, [245, 239, 227], 0.9);
  }

  // Paw prints pressed into the soil, marching away from the pot toward
  // one specific pair of white paws. He has never seen them before.
  const pawPrint = (x: number, y: number, s: number, tilt: number): void => {
    ellipse(x, y, 15 * s, 12 * s, C.soilDeep, 0.9, tilt);
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    for (const [ox, oy] of [[-16, -13], [-6, -18], [6, -18], [16, -13]] as const) {
      ellipse(
        x + (ox * cos - oy * sin) * s,
        y + (ox * sin + oy * cos) * s,
        5.5 * s, 7 * s, C.soilDeep, 0.9, tilt,
      );
    }
  };
  // Placed in the open floor/rug gap so the trail stays readable and
  // visibly terminates at the cat's own paws.
  pawPrint(392, 882, 0.9, 0.6);
  pawPrint(466, 914, 0.95, 0.45);
  pawPrint(544, 938, 0.9, 0.3);

  // The plant itself, sprawled with theatrical commitment.
  segment(330, 800, 208, 854, 10, C.leafDeep);
  segment(330, 800, 256, 740, 10, C.leafDeep);
  segment(330, 800, 422, 768, 10, C.leafDeep);
  drawLeaf(176, 868, 59, 0.5, C.leaf);
  drawLeaf(226, 886, 51, 0.95, C.leafPale);
  drawLeaf(236, 720, 55, -0.9, C.leaf);
  drawLeaf(290, 704, 47, -0.45, C.leafPale);
  drawLeaf(454, 756, 57, -0.25, C.leaf);
  drawLeaf(488, 800, 45, 0.35, C.leafPale);
  drawLeaf(148, 810, 45, 0.15, C.leafDeep);
  // Two leaves still falling — the incident was moments ago.
  drawLeaf(432, 638, 41, 0.8, C.leafPale);
  drawLeaf(298, 598, 33, -0.6, C.leaf);

  // The pot, on its side, mouth facing the accused.
  polygon([[148, 688], [332, 736], [332, 860], [148, 886]], C.clay);
  polygon([[148, 688], [332, 736], [332, 794], [148, 774]], C.clayPale, 0.65);
  polygon([[148, 830], [332, 822], [332, 860], [148, 886]], C.clayDeep, 0.8);
  ellipse(334, 798, 35, 67, C.clayDeep);
  ellipse(336, 798, 26, 57, C.clay);
  ellipse(338, 798, 18, 47, C.soilDeep);
  ellipse(340, 782, 10, 27, C.soil, 0.9);
  ellipse(150, 788, 21, 99, C.clayDeep);
  ellipse(148, 788, 14, 85, C.clayPale, 0.8);
  ellipse(146, 788, 6, 17, C.clayDeep); // drainage hole
  // Crack zigzagging down the clay.
  segment(194, 714, 228, 756, 6, C.clayDeep, 0.95);
  segment(228, 756, 206, 798, 6, C.clayDeep, 0.95);
  segment(206, 798, 240, 840, 6, C.clayDeep, 0.95);
  // Shards that skidded away.
  polygon([[116, 918], [196, 902], [216, 942], [138, 958]], C.clay);
  polygon([[138, 924], [188, 914], [200, 936], [150, 946]], C.clayPale, 0.8);
  polygon([[558, 808], [606, 800], [616, 828], [570, 836]], C.clay, 0.95);
}

// --- the cat -----------------------------------------------------------------
function paintCat(): void {
  // Tail curled around the paws, ringed, tip resting in front.
  arcStroke(700, 864, 214, 79, Math.PI * 0.92, Math.PI * 2.06, 55, C.coat);
  for (const t of [1.12, 1.36, 1.6, 1.84]) {
    const x = 700 + 214 * Math.cos(Math.PI * t);
    const y = 864 + 79 * Math.sin(Math.PI * t);
    segment(x - 4, y - 24, x + 10, y + 20, 15, C.coatDeep, 0.85);
  }

  // Body: chest out, a small statue of himself. White bib and belly.
  ellipse(700, 666, 180, 226, C.coatDeep, 0.4);
  ellipse(700, 658, 174, 220, C.coat);
  ellipse(700, 718, 106, 152, C.cream);
  ellipse(546, 808, 85, 103, C.coat, 1, 0.32);
  ellipse(854, 808, 85, 103, C.coat, 1, -0.32);
  // Flank stripes.
  for (const [x, y, tilt] of [[540, 612, 0.5], [532, 680, 0.35], [860, 612, -0.5], [868, 680, -0.35]] as const) {
    ellipse(x, y, 45, 14, C.coatDeep, 0.75, tilt);
  }

  // Front legs straight and prim, white paws together.
  segment(648, 732, 642, 886, 59, C.coat);
  segment(752, 732, 758, 886, 59, C.coat);
  ellipse(642, 898, 55, 30, C.cream);
  ellipse(758, 898, 55, 30, C.cream);
  for (const x of [622, 642, 662, 738, 758, 778]) {
    segment(x, 880, x, 906, 5, C.coatDeep, 0.8);
  }
  // Soil smudged on one white paw. Denied, obviously.
  ellipse(624, 890, 21, 12, C.soil, 0.85, 0.4);
  ellipse(646, 902, 13, 8, C.soilDeep, 0.8, -0.3);
  // Tail tip, pale and pleased with itself.
  ellipse(514, 904, 37, 24, C.coatPale, 1, 0.45);

  // Ears, then the head with chin up.
  polygon([[564, 370], [538, 174], [678, 272]], C.coat);
  polygon([[836, 370], [862, 174], [722, 272]], C.coat);
  polygon([[580, 342], [564, 220], [654, 284]], C.pink);
  polygon([[820, 342], [836, 220], [746, 284]], C.pink);
  ellipse(700, 406, 174, 154, C.coatDeep, 0.35);
  ellipse(700, 400, 168, 148, C.coat);
  for (const [x, tilt] of [[644, -8], [700, 0], [756, 8]] as const) {
    segment(x, 264, x + tilt, 322, 16, C.coatDeep, 0.85); // forehead tabby marks
  }
  ellipse(556, 464, 53, 67, C.coat, 1, 0.4); // cheek fluff
  ellipse(844, 464, 53, 67, C.coat, 1, -0.4);
  ellipse(700, 490, 91, 57, C.cream); // muzzle

  // Half-closed green eyes: the slow blink of total innocence.
  for (const cx of [628, 772]) {
    ellipse(cx, 404, 43, 41, [255, 255, 255]);
    ellipse(cx, 411, 28, 31, [95, 169, 95]);
    ellipse(cx, 413, 11, 25, C.ink);
    ellipse(cx - 10, 392, 9, 9, [255, 255, 255]);
    ellipse(cx, 381, 47, 30, C.coat); // heavy regal lids
    arcStroke(cx, 398, 45, 35, Math.PI * 1.06, Math.PI * 1.94, 8, C.ink, 0.9);
  }

  // Nose and a small, deeply satisfied mouth.
  polygon([[681, 467], [719, 467], [700, 488]], [225, 111, 121]);
  arcStroke(681, 496, 21, 15, Math.PI * 0.05, Math.PI * 0.95, 6, C.ink, 0.9);
  arcStroke(719, 496, 21, 15, Math.PI * 0.05, Math.PI * 0.95, 6, C.ink, 0.9);
  ellipse(582, 482, 35, 18, C.pink, 0.45, -0.2); // sunbathing blush
  ellipse(818, 482, 35, 18, C.pink, 0.45, 0.2);

  // Whiskers, immaculate.
  const whiskers: ReadonlyArray<readonly [number, number, number, number]> = [
    [606, 472, 470, 444], [606, 492, 474, 496], [606, 512, 490, 544],
    [794, 472, 930, 444], [794, 492, 926, 496], [794, 512, 910, 544],
  ];
  for (const [x1, y1, x2, y2] of whiskers) segment(x1, y1, x2, y2, 5, [255, 252, 246], 0.95);

  // One speck of soil on his cheek, at odds with the halo.
  ellipse(596, 512, 12, 8, C.soil, 0.8, 0.4);
  ellipse(612, 522, 7, 5, C.soilDeep, 0.75, -0.3);

  // Pride sparkles: four-point stars orbiting the halo, wordlessly
  // announcing that he regrets nothing.
  for (const [x, y, r] of [[548, 150, 22], [856, 208, 18], [596, 262, 14], [830, 330, 13]] as const) {
    polygon(
      [[x, y - r], [x + r * 0.28, y - r * 0.28], [x + r, y], [x + r * 0.28, y + r * 0.28],
       [x, y + r], [x - r * 0.28, y + r * 0.28], [x - r, y], [x - r * 0.28, y - r * 0.28]],
      C.gold, 0.9,
    );
  }

  // The leaf crown. He is keeping it.
  drawLeaf(700, 236, 45, -0.35, C.leaf);
  drawLeaf(738, 250, 31, 0.5, C.leafPale);

  // Halo of innocence, tilted — even it knows.
  arcStroke(700, 164, 100, 31, 0, Math.PI * 2, 16, C.gold, 0.3);
  arcStroke(700, 164, 100, 31, 0, Math.PI * 2, 9, C.gold, 0.9);
}

// --- downsample + PNG ---------------------------------------------------------
function downsample(): Buffer {
  const stride = EDGE * 3 + 1;
  const rows = Buffer.alloc(EDGE * stride);
  for (let y = 0; y < EDGE; y++) {
    rows[y * stride] = 0;
    for (let x = 0; x < EDGE; x++) {
      for (let channel = 0; channel < 3; channel++) {
        let total = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            total += frame[((y * SS + dy) * FRAME_EDGE + x * SS + dx) * 3 + channel];
          }
        }
        rows[y * stride + 1 + x * 3 + channel] = Math.round(total / (SS * SS));
      }
    }
  }
  return rows;
}

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([size, body, crc]);
}
function toPng(rows: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(EDGE, 0);
  ihdr.writeUInt32BE(EDGE, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- compose ------------------------------------------------------------------
paintCorner();
paintCrimeScene();
paintCat();

const png = toPng(downsample());
mkdirSync(OUT, { recursive: true });
const destination = join(OUT, "entry.png");
writeFileSync(destination, png);
console.log(`wrote ${destination} (${EDGE}x${EDGE}, ${png.length} bytes)`);
if (png.length > MAX_BYTES) throw new Error(`PNG too large: ${png.length} bytes`);
