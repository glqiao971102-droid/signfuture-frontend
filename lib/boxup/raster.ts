// Port of the raster letter/word detection from ai_measure_boxup.py (the --fast
// path). Operates on an RGB pixel buffer produced by pdfium (lib/pdf/pdfium.ts).
import { PNG } from "pngjs";
import { POINTS_PER_INCH, snapDisplayMeasurement, type Bbox } from "@/lib/pdf/vector";
import type { RenderedPage } from "@/lib/pdf/pdfium";

type PxBbox = [number, number, number, number];

function isArtworkPixel(r: number, g: number, b: number): boolean {
  return r < 245 || g < 245 || b < 245;
}

function intervalsFromXs(xs: number[]): [number, number][] {
  if (xs.length === 0) return [];
  const intervals: [number, number][] = [];
  let start = xs[0];
  let last = xs[0];
  for (let i = 1; i < xs.length; i++) {
    const x = xs[i];
    if (x <= last + 1) { last = x; continue; }
    intervals.push([start, last]);
    start = x;
    last = x;
  }
  intervals.push([start, last]);
  return intervals;
}

function connectedComponentBoxes(artByRow: number[][], rowTop: number, rowBottom: number): PxBbox[] {
  const parent: number[] = [];
  const boxes: number[][] = [];
  const makeBox = (x1: number, y: number, x2: number) => {
    const index = parent.length;
    parent.push(index);
    boxes.push([x1, y, x2, y]);
    return index;
  };
  const find = (index: number): number => {
    while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; }
    return index;
  };
  const union = (a: number, b: number): number => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return ra;
    parent[rb] = ra;
    boxes[ra][0] = Math.min(boxes[ra][0], boxes[rb][0]);
    boxes[ra][1] = Math.min(boxes[ra][1], boxes[rb][1]);
    boxes[ra][2] = Math.max(boxes[ra][2], boxes[rb][2]);
    boxes[ra][3] = Math.max(boxes[ra][3], boxes[rb][3]);
    return ra;
  };
  let previous: [number, number, number][] = [];
  for (let y = rowTop; y <= rowBottom; y++) {
    const current: [number, number, number][] = [];
    for (const [x1, x2] of intervalsFromXs(artByRow[y])) {
      let component = makeBox(x1, y, x2);
      for (const [px1, px2, previousComponent] of previous) {
        if (px2 + 1 < x1) continue;
        if (x2 + 1 < px1) break;
        component = union(component, previousComponent);
      }
      const root = find(component);
      boxes[root][0] = Math.min(boxes[root][0], x1);
      boxes[root][1] = Math.min(boxes[root][1], y);
      boxes[root][2] = Math.max(boxes[root][2], x2);
      boxes[root][3] = Math.max(boxes[root][3], y);
      current.push([x1, x2, root]);
    }
    previous = current;
  }
  const components = new Map<number, number[]>();
  for (let index = 0; index < boxes.length; index++) {
    const root = find(index);
    const box = boxes[index];
    const existing = components.get(root);
    if (!existing) components.set(root, boxes[root].slice());
    else {
      existing[0] = Math.min(existing[0], box[0]);
      existing[1] = Math.min(existing[1], box[1]);
      existing[2] = Math.max(existing[2], box[2]);
      existing[3] = Math.max(existing[3], box[3]);
    }
  }
  return [...components.values()].map((b) => [b[0], b[1], b[2], b[3]] as PxBbox);
}

function tightBboxForSpan(artByRow: number[][], x1: number, x2: number, rowTop: number, rowBottom: number): PxBbox | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let found = false;
  for (let y = rowTop; y <= rowBottom; y++) {
    let rowHit = false;
    for (const x of artByRow[y]) {
      if (x < x1 || x > x2) continue;
      rowHit = true;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    if (rowHit) {
      found = true;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!found) return null;
  return [minX, minY, maxX, maxY];
}

function splitWideFlatBox(artByRow: number[][], box: PxBbox): PxBbox[] {
  const [x1, y1, x2, y2] = box;
  const components = connectedComponentBoxes(artByRow, y1, y2);
  const pieces: PxBbox[] = [];
  for (const component of components) {
    if (component[0] < x1 || component[2] > x2) continue;
    const width = component[2] - component[0] + 1;
    const height = component[3] - component[1] + 1;
    if (width >= 4 && height >= 4) pieces.push(component);
  }
  return pieces.length > 1 ? pieces.sort((a, b) => a[1] - b[1] || a[0] - b[0]) : [box];
}

export type RasterEntry = {
  label: string;
  image_data_url: string;
  width_in: number;
  height_in: number;
  bbox_in: { x_in: number; y_in: number; width_in: number; height_in: number };
  highlight_pct: { left: number; top: number; width: number; height: number } | null;
  led_clearance: { too_small: boolean; min_clearance_cm: number } | null;
  source: "raster-outline" | "spec";
  // Contour length of this record's outline, in metres (the path a 3D-printed
  // return traces once per layer). Populated by the Box Up analyzer.
  outline_length_m?: number;
  // Estimated LED strip length for this record, in metres — concentric rings
  // filling the letter: 1cm gap from the outline, then 7mm LED strip, 2cm gap,
  // repeat inward until full. Populated by the Box Up analyzer.
  led_length_m?: number;
};

// The bbox of all non-white artwork on the page, in pixels (y-down from top). Used
// to express a record's position as a fraction of the artwork for the preview.
function contentArtBboxPx(page: RenderedPage): PxBbox | null {
  const { width, height, rgb } = page;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, any = false;
  for (let y = 0; y < height; y++) {
    const base = y * width * 3;
    for (let x = 0; x < width; x++) {
      const i = base + x * 3;
      if (rgb[i] < 245 || rgb[i + 1] < 245 || rgb[i + 2] < 245) { any = true; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; }
    }
  }
  return any ? [x1, y1, x2, y2] : null;
}

// Build records straight from an uploaded "spec" (exported from Illustrator, where
// grouping still exists). Each spec item -> one record with the EXACT file size; the
// rendered page is used only for the masked thumbnail. This bypasses all pixel/vector
// detection so the result matches the AI file's real grouping and dimensions.
export type SpecItem = { box: PxBbox; isLogo: boolean; sizeIn: { x_in: number; y_in: number; width_in: number; height_in: number } };
export function recordsFromSpec(page: RenderedPage, items: SpecItem[], colorPixels = false): RasterEntry[] {
  const content = contentArtBboxPx(page);
  const entries: RasterEntry[] = [];
  let letterN = 0, logoN = 0;
  for (const it of items) {
    if (it.sizeIn.width_in < 0.05 || it.sizeIn.height_in < 0.05) continue;
    const box = it.box;
    const rawArea = (box[2] - box[0] + 1) * (box[3] - box[1] + 1);
    const maskInfo = rawArea <= 600_000 ? connectedMaskForBbox(page, box) : null;
    const cropUrl = rasterCropDataUrl(page, box, 150, maskInfo != null, maskInfo, colorPixels);
    let highlightPct: RasterEntry["highlight_pct"] = null;
    if (content) {
      const [cx1, cy1, cx2, cy2] = content;
      const cw = Math.max(1, cx2 - cx1 + 1), ch = Math.max(1, cy2 - cy1 + 1);
      highlightPct = { left: (box[0] - cx1) / cw, top: (box[1] - cy1) / ch, width: (box[2] - box[0] + 1) / cw, height: (box[3] - box[1] + 1) / ch };
    }
    const minCm = Math.min(it.sizeIn.width_in, it.sizeIn.height_in) * 2.54;
    const label = `${it.isLogo ? "Logo" : "Letter"} ${it.isLogo ? ++logoN : ++letterN}`;
    entries.push({
      label,
      image_data_url: cropUrl,
      width_in: it.sizeIn.width_in,
      height_in: it.sizeIn.height_in,
      bbox_in: it.sizeIn,
      highlight_pct: highlightPct,
      led_clearance: { too_small: minCm < 1.2, min_clearance_cm: minCm },
      source: "spec",
    });
  }
  return entries;
}

// Records for BITMAP / image-based artwork (embedded images, clipping-mask logos).
// Row-based letter detection shatters a gradient logo into dozens of colour pieces,
// so instead we CLOSE the ink mask (bridge a logo's internal gaps) and keep each
// connected blob as ONE record with its true visible size. Well-separated logos on a
// page each become their own record.
export function recordsFromImageLogos(page: RenderedPage, renderScale: number, measurementScale = 1.0): RasterEntry[] {
  const { width: W, height: H, rgb } = page;
  const pxPerRealIn = (renderScale * POINTS_PER_INCH) / measurementScale;
  const ink = new Uint8Array(W * H);
  for (let p = 0, j = 0; p < W * H; p++, j += 3) if (rgb[j] < 245 || rgb[j + 1] < 245 || rgb[j + 2] < 245) ink[p] = 1;

  // Close by ~6 mm: distance-to-ink ≤ closePx counts as filled (bridges gaps).
  const closePx = Math.max(2, Math.round((6 / 25.4) * pxPerRealIn));
  const INF = closePx + 1;
  const d = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) d[p] = ink[p] ? 0 : INF;
  const relax = (p: number, q: number, c: number) => { const v = d[q] + c; if (v < d[p]) d[p] = v; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = y * W + x;
    if (x > 0) relax(p, p - 1, 1); if (y > 0) relax(p, p - W, 1);
    if (x > 0 && y > 0) relax(p, p - W - 1, 1.414); if (x < W - 1 && y > 0) relax(p, p - W + 1, 1.414); }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const p = y * W + x;
    if (x < W - 1) relax(p, p + 1, 1); if (y < H - 1) relax(p, p + W, 1);
    if (x < W - 1 && y < H - 1) relax(p, p + W + 1, 1.414); if (x > 0 && y < H - 1) relax(p, p + W - 1, 1.414); }
  const dil = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) if (d[p] <= closePx) dil[p] = 1;

  // 8-connected components on the closed mask; box from the ORIGINAL ink inside.
  const label = new Int32Array(W * H);
  const stack = new Int32Array(W * H);
  const boxes: PxBbox[] = [];
  const minArea = Math.max(9, Math.round((0.5 * pxPerRealIn) * (0.5 * pxPerRealIn)));
  let next = 1;
  for (let s = 0; s < W * H; s++) {
    if (!dil[s] || label[s]) continue;
    let sp = 0; stack[sp++] = s; label[s] = next;
    let x0 = W, y0 = H, x1 = -1, y1 = -1, inkArea = 0;
    while (sp > 0) {
      const q = stack[--sp]; const x = q % W, y = (q / W) | 0;
      if (ink[q]) { inkArea++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      for (let dy = -1; dy <= 1; dy++) { const ny = y + dy; if (ny < 0 || ny >= H) continue;
        for (let dx = -1; dx <= 1; dx++) { const nx = x + dx; if (nx < 0 || nx >= W || (!dx && !dy)) continue;
          const np = ny * W + nx; if (dil[np] && !label[np]) { label[np] = next; stack[sp++] = np; } } }
    }
    next++;
    if (inkArea >= minArea && x1 >= x0 && y1 >= y0) boxes.push([x0, y0, x1, y1]);
  }
  boxes.sort((a, b) => a[1] - b[1] || a[0] - b[0]); // top-to-bottom, left-to-right

  const items: SpecItem[] = boxes.map((b) => ({
    box: b,
    isLogo: true,
    sizeIn: {
      x_in: (b[0] / pxPerRealIn),
      y_in: (b[1] / pxPerRealIn),
      width_in: (b[2] - b[0] + 1) / pxPerRealIn,
      height_in: (b[3] - b[1] + 1) / pxPerRealIn,
    },
  }));
  return recordsFromSpec(page, items, true); // colour thumbnails for image logos
}

// Merge candidate letter boxes that belong to the same compound-path fill group
// (Ctrl+8 in Illustrator). `fillGroupsPx` are the compound-path bounding boxes in
// pixel space. Any candidates whose centres fall inside the same group box are
// replaced by a single union box; ungrouped candidates pass through unchanged.
function mergeByFillGroups(boxes: PxBbox[], fillGroupsPx: PxBbox[]): PxBbox[] {
  if (!fillGroupsPx.length) return boxes;
  const centerIn = (b: PxBbox, g: PxBbox) => {
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    return cx >= g[0] && cx <= g[2] && cy >= g[1] && cy <= g[3];
  };
  const groupArea = (g: PxBbox) => Math.max(1, g[2] - g[0]) * Math.max(1, g[3] - g[1]);
  const assigned = new Array(boxes.length).fill(-1);
  boxes.forEach((b, bi) => {
    let best = -1, bestArea = Infinity;
    fillGroupsPx.forEach((g, gi) => {
      // Assign to the SMALLEST group that contains the box's centre, so nested
      // compound paths merge at the tightest level.
      if (centerIn(b, g)) { const a = groupArea(g); if (a < bestArea) { bestArea = a; best = gi; } }
    });
    assigned[bi] = best;
  });
  const out: PxBbox[] = [];
  const usedGroup = new Map<number, PxBbox>();
  const groupMembers = new Map<number, number>();
  assigned.forEach((gi) => { if (gi >= 0) groupMembers.set(gi, (groupMembers.get(gi) || 0) + 1); });
  boxes.forEach((b, bi) => {
    const gi = assigned[bi];
    if (gi < 0 || (groupMembers.get(gi) || 0) < 2) { out.push(b); return; }
    const cur = usedGroup.get(gi);
    if (!cur) { usedGroup.set(gi, [b[0], b[1], b[2], b[3]]); }
    else { cur[0] = Math.min(cur[0], b[0]); cur[1] = Math.min(cur[1], b[1]); cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.max(cur[3], b[3]); }
  });
  for (const g of usedGroup.values()) out.push(g);
  return out;
}

const boxArea = (b: PxBbox) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const overlapArea = (a: PxBbox, b: PxBbox) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// Cluster boxes that HEAVILY overlap (one contains/covers most of the other) — a
// single letter's own inner+outer contours (e.g. the ring and counter of an "O")
// so they aren't torn apart. Separate letters barely overlap, so they stay apart.
function clusterHeavyOverlap(boxes: PxBbox[]): PxBbox[] {
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const ov = overlapArea(boxes[i], boxes[j]);
      const minA = Math.max(1, Math.min(boxArea(boxes[i]), boxArea(boxes[j])));
      if (ov / minA > 0.6) { const a = find(i), b = find(j); if (a !== b) parent[b] = a; }
    }
  }
  const groups = new Map<number, PxBbox>();
  boxes.forEach((b, i) => {
    const r = find(i), cur = groups.get(r);
    if (!cur) groups.set(r, [b[0], b[1], b[2], b[3]]);
    else { cur[0] = Math.min(cur[0], b[0]); cur[1] = Math.min(cur[1], b[1]); cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.max(cur[3], b[3]); }
  });
  return [...groups.values()];
}

// Merge a letter's inner COUNTERS (the enclosed holes of 8 6 9 0 O A P R 4) back
// into the letter. When a letter is drawn as an OUTLINE (contours only, no fill —
// common for cut/box-up artwork) each counter is a separate closed loop, so the
// raster sees it as its own connected component and it becomes a phantom record.
// A counter is a box fully inside a LARGER box. The parent-size cap keeps a real
// small letter that happens to sit inside a big LOGO's bbox from being swallowed —
// that must survive as its own record (a logo is far bigger than any letter).
// Background pixels reachable from the image border (flood through near-white).
// A letter's COUNTER (the hole of d e a o g 8 B …) is background NOT reachable from
// the border — it's sealed inside the letter — so a shape sitting in it is an inner
// island, not a free-standing neighbour. Scale-independent (works for a 1in or a 20in
// letter), unlike an absolute parent-size cap.
function reachableBgMask(rgb: Uint8Array, W: number, H: number): Uint8Array {
  const reach = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  let sp = 0;
  const isBg = (p: number) => rgb[p * 3] >= 245 && rgb[p * 3 + 1] >= 245 && rgb[p * 3 + 2] >= 245;
  const seed = (p: number) => { if (isBg(p) && !reach[p]) { reach[p] = 1; stack[sp++] = p; } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + (W - 1)); }
  while (sp > 0) {
    const q = stack[--sp], x = q % W, y = (q / W) | 0;
    if (x > 0) seed(q - 1); if (x < W - 1) seed(q + 1);
    if (y > 0) seed(q - W); if (y < H - 1) seed(q + W);
  }
  return reach;
}

// Merge a letter's inner COUNTERS/islands back into the letter so a d/e/a/o/g's hole
// island is one record with the letter — auto, no manual Group. A box is an inner
// island when the ring just OUTSIDE it is almost never border-reachable background
// (it's sealed inside a shape); it then merges into the SMALLEST box that contains it
// (its own letter, never a big logo that merely overlaps its bbox).
function mergeCounters(boxes: PxBbox[], reachableBg: Uint8Array, W: number, H: number): PxBbox[] {
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const inside = (s: PxBbox, big: PxBbox) => s[0] >= big[0] - 1 && s[1] >= big[1] - 1 && s[2] <= big[2] + 1 && s[3] <= big[3] + 1;
  const enclosed = (b: PxBbox): boolean => {
    const bw = b[2] - b[0], bh = b[3] - b[1];
    const m = Math.max(2, Math.round(0.18 * Math.min(bw, bh)));
    const ex0 = Math.max(0, b[0] - m), ey0 = Math.max(0, b[1] - m), ex1 = Math.min(W - 1, b[2] + m), ey1 = Math.min(H - 1, b[3] + m);
    const step = Math.max(1, Math.round(Math.min(bw, bh) / 20));
    let open = 0, checked = 0;
    for (let x = ex0; x <= ex1; x += step) { checked += 2; if (reachableBg[ey0 * W + x]) open++; if (reachableBg[ey1 * W + x]) open++; }
    for (let y = ey0; y <= ey1; y += step) { checked += 2; if (reachableBg[y * W + ex0]) open++; if (reachableBg[y * W + ex1]) open++; }
    return checked > 0 && open / checked < 0.12; // <12% of the ring is open (border-reachable) bg -> sealed inside
  };
  // A near-full-canvas shape is a FRAME / border / background rectangle, not a glyph.
  // Its bbox contains every letter, and a frame's ink seals the interior from the
  // border so every letter reads as "enclosed" — without this guard a framed wording
  // collapses into ONE giant record. A real letter whose counter another box is is
  // never canvas-sized, so never let content fold into such a shape.
  const isFrame = (b: PxBbox) => (b[2] - b[0] + 1) >= 0.85 * W && (b[3] - b[1] + 1) >= 0.85 * H;
  for (let i = 0; i < boxes.length; i++) {
    if (!enclosed(boxes[i])) continue;
    let best = -1, bestArea = Infinity;
    for (let j = 0; j < boxes.length; j++) {
      if (j === i || isFrame(boxes[j])) continue;
      if (boxArea(boxes[j]) > boxArea(boxes[i]) && inside(boxes[i], boxes[j]) && boxArea(boxes[j]) < bestArea) { bestArea = boxArea(boxes[j]); best = j; }
    }
    if (best >= 0) { const a = find(best), b = find(i); if (a !== b) parent[b] = a; }
  }
  const groups = new Map<number, PxBbox>();
  boxes.forEach((b, i) => {
    const r = find(i), cur = groups.get(r);
    if (!cur) groups.set(r, [b[0], b[1], b[2], b[3]]);
    else { cur[0] = Math.min(cur[0], b[0]); cur[1] = Math.min(cur[1], b[1]); cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.max(cur[3], b[3]); }
  });
  return [...groups.values()];
}

// Push apart sibling letter boxes that overlap, by cutting the shared strip at its
// midline (along the axis of smaller overlap). Stacked/interleaved letters have
// overlapping bounding boxes even when their shapes are separate; this makes each
// crop show only its own letter instead of a slice of the neighbour.
function separateSiblings(boxes: PxBbox[]): PxBbox[] {
  const out = boxes.map((b) => [b[0], b[1], b[2], b[3]] as PxBbox);
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      const ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
      const oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
      if (ox <= 0 || oy <= 0) continue;
      if (oy <= ox) {
        const [top, bot] = a[1] <= b[1] ? [a, b] : [b, a];
        const mid = Math.round((Math.max(top[1], bot[1]) + Math.min(top[3], bot[3])) / 2);
        top[3] = Math.min(top[3], mid); bot[1] = Math.max(bot[1], mid);
      } else {
        const [left, right] = a[0] <= b[0] ? [a, b] : [b, a];
        const mid = Math.round((Math.max(left[0], right[0]) + Math.min(left[2], right[2])) / 2);
        left[2] = Math.min(left[2], mid); right[0] = Math.max(right[0], mid);
      }
    }
  }
  return out;
}

// Split a merged blob into its letters using the vector fills inside it. Stacked
// letters that touch at native resolution (e.g. "A/Y/L") form one raster blob but
// are separate vector fills — break the blob at those fills. A dense illustration
// (a logo = many tiny fills) is left whole. Returns null when it shouldn't split.
function splitBlobByFills(blob: PxBbox, fillBoxesPx: PxBbox[]): PxBbox[] | null {
  const blobW = blob[2] - blob[0];
  const blobH = blob[3] - blob[1];
  const blobArea = Math.max(1, blobW * blobH);
  const inside = fillBoxesPx.filter((f) => {
    const cx = (f[0] + f[2]) / 2, cy = (f[1] + f[3]) / 2;
    return cx >= blob[0] && cx <= blob[2] && cy >= blob[1] && cy <= blob[3];
  });
  // < 2 fills = a single shape; > 8 = a dense illustration (logo) -> leave whole.
  if (inside.length < 2 || inside.length > 8) return null;
  const substantial = inside
    .filter((f) => {
      const w = f[2] - f[0], h = f[3] - f[1];
      return w * h >= 0.18 * blobArea && h >= 0.25 * blobH && w >= 0.25 * blobW;
    })
    .map((f) => [Math.max(blob[0], f[0]), Math.max(blob[1], f[1]), Math.min(blob[2], f[2]), Math.min(blob[3], f[3])] as PxBbox);
  if (substantial.length < 2) return null;
  // Merge a letter's own overlapping parts (inner+outer of "O"); a real letter with
  // parts collapses to one cluster, so a single-letter blob won't be split.
  const letters = clusterHeavyOverlap(substantial);
  if (letters.length < 2) return null;
  // Separate touching sibling boxes, then round to integer pixels (fractional coords
  // corrupt pixel indexing in the mask/crop and blow up the run time).
  return separateSiblings(letters).map((b) => [Math.round(b[0]), Math.round(b[1]), Math.round(b[2]), Math.round(b[3])] as PxBbox);
}

// Merge a letter's TITTLE (the dot of i / j, or an umlaut) into the stem right below
// it, so a dotted letter is ONE record — the dot floats free of the stem so the
// connected-shape rule would otherwise leave it as its own tiny record. A dot is a
// small ~square box sitting just above, and horizontally over, a much taller box of
// similar width (its stem). Scale-independent (all thresholds are relative).
function mergeTittles(boxes: PxBbox[]): PxBbox[] {
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const bw = (b: PxBbox) => b[2] - b[0] + 1, bh = (b: PxBbox) => b[3] - b[1] + 1, bcx = (b: PxBbox) => (b[0] + b[2]) / 2;
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i], aw = bw(a), ah = bh(a);
    if (aw <= 0 || ah <= 0) continue;
    const ratio = aw / ah;
    if (ratio < 0.4 || ratio > 3) continue; // a tittle is small & compact (square dot or a short dash)
    let best = -1, bestGap = Infinity;
    for (let j = 0; j < boxes.length; j++) {
      if (j === i) continue;
      const b = boxes[j];
      // The dot must be MUCH smaller than the stem — a real tittle is a small mark
      // (an i-dot is ~15-20% of its stem), not a whole glyph. Without a tight cap, a
      // CJK glyph part (the top of 皇) fused onto the char below (big 学), AND normal
      // letters above a GIANT glyph got swallowed (a 4.4in "LEVEL" letter above an
      // 11.5in "3" is 38% of it — slipped under a 40% cap). Keep it to real-tittle
      // proportions: dot height <= 30% AND area <= 15% of the stem.
      if (ah > bh(b) * 0.3) continue;                     // dot height <= 30% of stem height
      if (bw(a) * bh(a) > bw(b) * bh(b) * 0.15) continue; // dot area <= 15% of stem area
      if (b[1] <= a[3]) continue;                         // stem starts BELOW the dot's bottom
      const gap = b[1] - a[3];
      if (gap > ah * 2.5) continue;                       // dot sits close above the stem
      if (bcx(a) < b[0] - aw * 0.3 || bcx(a) > b[2] + aw * 0.3) continue; // dot centred over the stem
      if (aw < bw(b) * 0.35 || aw > bw(b) * 2.8) continue; // dot ≈ stem width (not over a wide letter)
      // Never merge ACROSS an intervening shape: if another box sits in the vertical
      // gap between the dot and this stem and overlaps the dot's column, that box —
      // not this far stem — is what's below the dot. Merging past it fuses unrelated
      // glyphs (this is how 皇's top jumped past 皇's bottom onto the 学 under it).
      let blocked = false;
      for (let k = 0; k < boxes.length; k++) {
        if (k === i || k === j) continue;
        const c = boxes[k];
        if (c[3] <= a[3] || c[1] >= b[1]) continue;       // c not vertically between dot & stem
        if (Math.min(a[2], c[2]) - Math.max(a[0], c[0]) > 0) { blocked = true; break; } // c in the column
      }
      if (blocked) continue;
      if (gap < bestGap) { bestGap = gap; best = j; }
    }
    if (best >= 0) { const ra = find(i), rb = find(best); if (ra !== rb) parent[ra] = rb; }
  }
  const groups = new Map<number, PxBbox>();
  boxes.forEach((b, i) => {
    const r = find(i), cur = groups.get(r);
    if (!cur) groups.set(r, [b[0], b[1], b[2], b[3]]);
    else { cur[0] = Math.min(cur[0], b[0]); cur[1] = Math.min(cur[1], b[1]); cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.max(cur[3], b[3]); }
  });
  return [...groups.values()];
}

// TRUE 2-D connected components of the drawn ink — one box per physically-connected
// shape (letters that don't touch are separate; a letter joined to an underline is
// one piece). Only a tiny close (~1 mm) bridges anti-aliasing, so distinct letters
// with a real gap stay apart. This is the box-up rule: "one record per connected
// shape; the customer groups pieces with the Group button when they want to."
function connectedShapeBoxes2D(rgb: Uint8Array, W: number, H: number, closePx: number): PxBbox[] {
  const ink = new Uint8Array(W * H);
  for (let p = 0, j = 0; p < W * H; p++, j += 3) if (rgb[j] < 245 || rgb[j + 1] < 245 || rgb[j + 2] < 245) ink[p] = 1;
  const cp = Math.max(1, closePx);
  const INF = cp + 1;
  const d = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) d[p] = ink[p] ? 0 : INF;
  const relax = (p: number, q: number, c: number) => { const v = d[q] + c; if (v < d[p]) d[p] = v; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = y * W + x;
    if (x > 0) relax(p, p - 1, 1); if (y > 0) relax(p, p - W, 1);
    if (x > 0 && y > 0) relax(p, p - W - 1, 1.414); if (x < W - 1 && y > 0) relax(p, p - W + 1, 1.414); }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const p = y * W + x;
    if (x < W - 1) relax(p, p + 1, 1); if (y < H - 1) relax(p, p + W, 1);
    if (x < W - 1 && y < H - 1) relax(p, p + W + 1, 1.414); if (x > 0 && y < H - 1) relax(p, p + W - 1, 1.414); }
  const dil = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) if (d[p] <= cp) dil[p] = 1;
  const label = new Int32Array(W * H);
  const stack = new Int32Array(W * H);
  const boxes: PxBbox[] = [];
  let next = 1;
  for (let s = 0; s < W * H; s++) {
    if (!dil[s] || label[s]) continue;
    let sp = 0; stack[sp++] = s; label[s] = next;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    while (sp > 0) {
      const q = stack[--sp]; const x = q % W, y = (q / W) | 0;
      if (ink[q]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      for (let dy = -1; dy <= 1; dy++) { const ny = y + dy; if (ny < 0 || ny >= H) continue;
        for (let dx = -1; dx <= 1; dx++) { const nx = x + dx; if (nx < 0 || nx >= W || (!dx && !dy)) continue;
          const np = ny * W + nx; if (dil[np] && !label[np]) { label[np] = next; stack[sp++] = np; } } }
    }
    next++;
    if (x1 >= x0 && y1 >= y0) boxes.push([x0, y0, x1, y1]);
  }
  return boxes;
}

export function rasterWordDimensions(page: RenderedPage, measurementScale = 1.0, maxItems = 120, renderScale = 1.0, fillGroupsPx: PxBbox[] = [], fillBoxesPx: PxBbox[] = [], logoClustersPx: PxBbox[] = [], clipBoxesPx: PxBbox[] = [], glyphCellsPx: PxBbox[] = []): RasterEntry[] {
  const { width: widthPx, height: heightPx, rgb } = page;
  const scale = renderScale || 2.0;
  // LED clearance = the letter's own MINIMUM overall dimension (its shortest side).
  // The LED module has to sit inside the letter, so a wide/tall letter (U, O) fits
  // while a thin letter (I, a thin stroke) does not. Measured from the record's
  // bounding box, not the stroke thickness. Flag if the shortest side < 1.2cm.
  const ledClearanceFor = (bbox: PxBbox): RasterEntry["led_clearance"] => {
    const wIn = ((bbox[2] - bbox[0] + 1) / scale / POINTS_PER_INCH) * measurementScale;
    const hIn = ((bbox[3] - bbox[1] + 1) / scale / POINTS_PER_INCH) * measurementScale;
    const cm = Math.min(wIn, hIn) * 2.54;
    return { too_small: cm < 1.2, min_clearance_cm: cm };
  };
  // Per-row lists of drawn-pixel x positions — used for content bbox + tight-bbox trims.
  const artByRow: number[][] = new Array(heightPx);
  for (let y = 0; y < heightPx; y++) {
    const xs: number[] = [];
    const base = y * widthPx * 3;
    for (let x = 0; x < widthPx; x++) {
      const i = base + x * 3;
      if (rgb[i] < 245 || rgb[i + 1] < 245 || rgb[i + 2] < 245) xs.push(x);
    }
    artByRow[y] = xs;
  }

  const entries: RasterEntry[] = [];
  let contentArtBbox: PxBbox | null = null;
  {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, any = false;
    for (let yy = 0; yy < heightPx; yy++) {
      const xs = artByRow[yy];
      if (!xs.length) continue;
      any = true;
      if (yy < minY) minY = yy;
      if (yy > maxY) maxY = yy;
      const a = xs[0], b = xs[xs.length - 1];
      if (a < minX) minX = a;
      if (b > maxX) maxX = b;
    }
    if (any) contentArtBbox = [minX, minY, maxX, maxY];
  }

  // One record per connected shape — never proximity- or overlap-group them.
  // The AI file's own grouping is NOT recoverable (Illustrator flattens it away
  // on PDF export), so we always keep shapes separate; the customer joins a
  // logo's pieces with the "Group" button when they want to.
  // TRUE 2-D connected components (a ~1.2 mm close bridges anti-aliasing only), so each
  // physically-connected shape is one record and distinct letters with a real gap stay
  // apart — matching the "one record per connected shape, group manually" rule. (The old
  // row-band grouping bridged neighbouring letters like M+R into one box.)
  // Close only enough to bridge the render's own anti-aliasing (~1 render px) — NOT a
  // real-mm distance, which at low DPI rounds up to several px and fuses tightly-kerned
  // letters (dermalogica's o-g, i-c-a). Tie it to render pixels so a big or a 1:10 sign
  // behave the same. 1px bridges the AA fringe; real gaps between letters stay open.
  const closePx = 1;
  const candidateBoxes: PxBbox[] = connectedShapeBoxes2D(rgb, widthPx, heightPx, closePx)
    .filter((box) => box[2] - box[0] + 1 >= 4 && box[3] - box[1] + 1 >= 4);
  // Keep pieces of the same compound path (Ctrl+8) together as one record, plus each
  // near-square CJK glyph cell (disconnected strokes of one character — no AI grouping
  // survives PDF export, so we rebuild the cell from the vector fills in analyze.ts).
  const mergeGroupsPx = glyphCellsPx.length ? fillGroupsPx.concat(glyphCellsPx) : fillGroupsPx;
  const fillGrouped = mergeByFillGroups(candidateBoxes, mergeGroupsPx);
  // Merge each letter's inner counter/island (the hole of d e a o g 8 B …) back into
  // the letter automatically — an island sealed inside a shape (its surrounding
  // background can't reach the image border) folds into the smallest box containing it,
  // at any letter size (no absolute parent-size cap).
  const reachableBg = reachableBgMask(rgb, widthPx, heightPx);
  const countered = mergeCounters(fillGrouped, reachableBg, widthPx, heightPx);
  // Drop a FRAME / border rectangle: a near-full-canvas box that WRAPS 2+ separate
  // content boxes. Artwork sometimes has a bounding rectangle / cut-line around the
  // whole design; it's not a manufacturable letter, and its outline seals the interior
  // (see mergeCounters). A real full-bleed logo has its own counters merged in, so it
  // wraps none — only a frame wraps the letters, so requiring 2+ contained boxes keeps
  // real single graphics safe. Left in, it shows as a spurious full-width "Letter".
  const nearCanvasBox = (b: PxBbox) => b[2] - b[0] + 1 >= 0.85 * widthPx && b[3] - b[1] + 1 >= 0.85 * heightPx;
  const wraps = (big: PxBbox, s: PxBbox) => s !== big && s[0] >= big[0] - 1 && s[1] >= big[1] - 1 && s[2] <= big[2] + 1 && s[3] <= big[3] + 1;
  const groupedBoxes = countered.filter((b) => !(nearCanvasBox(b) && countered.filter((o) => wraps(b, o)).length >= 2));
  // Split blobs that fused a few touching letters into their separate vector letters
  // (e.g. a stacked "A/Y/L" column). Dense logos (many fills) are left whole. Only
  // attempt it on record-sized blobs — the many tiny components (filtered out later)
  // would make the per-blob fill scan O(blobs x fills) and dominate the run time.
  const minRecordPx = (0.25 / measurementScale) * POINTS_PER_INCH * scale;
  // Splitting only helps letter designs (a handful of fills). A file with thousands
  // of fills is a detailed illustration where letter-splitting doesn't apply, and
  // the per-blob fill scan would be far too slow — skip it there.
  const canSplit = fillBoxesPx.length > 0 && fillBoxesPx.length <= 4000;
  // A box that IS a merged CJK glyph cell must NOT be split back into its strokes — that
  // would undo the character merge. Protect ONLY a box that matches a cell closely: it
  // must lie essentially INSIDE the cell (>=0.75 of the box) AND fill most of it
  // (>=0.6 of the cell). A blob that merely CONTAINS a cell but spills past it — e.g. a
  // tight "I"+"A" that touch into one component around the "A" cell — fails the first
  // test, so it still splits into its real letters.
  const isGlyphCell = (box: PxBbox): boolean => {
    if (!glyphCellsPx.length) return false;
    const a = boxArea(box);
    if (a <= 0) return false;
    for (const cell of glyphCellsPx) {
      const ov = overlapArea(box, cell);
      if (ov >= 0.75 * a && ov >= 0.6 * boxArea(cell)) return true;
    }
    return false;
  };
  const splitBoxes: PxBbox[] = [];
  for (const box of groupedBoxes) {
    const recordSized = box[2] - box[0] + 1 >= minRecordPx && box[3] - box[1] + 1 >= minRecordPx;
    const parts = canSplit && recordSized && !isGlyphCell(box) ? splitBlobByFills(box, fillBoxesPx) : null;
    if (parts && parts.length >= 2) splitBoxes.push(...parts);
    else splitBoxes.push(box);
  }
  // Fold each i/j tittle (dot) into the stem below it, then sort top-to-bottom.
  const mergedBoxes = mergeTittles(splitBoxes).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  // Snap each logo record to its vector-fill cluster box, so its reported size
  // matches the AI file (the raster box under-measures light-edged logos). For each
  // logo cluster, the raster candidate that overlaps it most IS the logo -> replace
  // its box with the cluster box. Guards: (1) the winner must cover MOST of the
  // cluster (bestOv > 0.5*clusterArea) so a letter merely sitting in a corner of the
  // cluster bbox can't be promoted, and a fragmented logo (no single dominant blob)
  // is left alone rather than mis-snapped; (2) a candidate already claimed by an
  // earlier cluster can't be claimed again. Letters (separate small clusters) are
  // untouched. NOTE: we deliberately do NOT remove other boxes inside the cluster
  // bbox — a real neighbour letter (e.g. an "A" in the logo's empty corner) sits
  // inside the bbox and must survive as its own record.
  const snappedLogos = new Set<PxBbox>();
  const claimed = new Set<number>();
  for (const cluster of logoClustersPx) {
    let best = -1, bestOv = 0;
    mergedBoxes.forEach((b, i) => { if (claimed.has(i)) return; const ov = overlapArea(b, cluster); if (ov > bestOv) { bestOv = ov; best = i; } });
    if (best >= 0 && bestOv > 0.5 * boxArea(cluster)) {
      const snapped: PxBbox = [Math.round(cluster[0]), Math.round(cluster[1]), Math.round(cluster[2]), Math.round(cluster[3])];
      mergedBoxes[best] = snapped;
      claimed.add(best);
      snappedLogos.add(snapped);
    }
  }
  // GENERAL vector-size snap. The raster box under-measures any record with LIGHT
  // edges (a gold gradient, a soft glow): near-white pixels (>=245) fall below the
  // art threshold, so the pixel box is smaller than the AI file (a gradient "運" read
  // 11.0x9.9in when the file is 11.6x11.0in). The vector FILLS are the true geometry —
  // the same source Illustrator measures. Grow each non-logo record box to the union
  // of the individual fills whose centre lies in it, so the box, size, highlight AND
  // LED are all measured from the true extent. Guard: accept the union only when it is
  // within [0.7x, 1.7x] of the raster box in BOTH dims, so light edges are recovered
  // but a record never balloons by swallowing an overlapping neighbour's fill. Snapped
  // boxes skip the mask tight-trim below (which would shrink them back to the ink core).
  // Fills AND clip paths are both true vector geometry (gradient art is a fill clipped
  // to a letter shape, so the clip bbox is the letter). Use both as the size source.
  const sizeVectorsPx = fillBoxesPx.concat(clipBoxesPx);
  const snappedFills = new Set<PxBbox>();
  if (sizeVectorsPx.length > 0 && sizeVectorsPx.length <= 8000) {
    for (let i = 0; i < mergedBoxes.length; i++) {
      const b = mergedBoxes[i];
      if (snappedLogos.has(b)) continue;
      let ux1 = Infinity, uy1 = Infinity, ux2 = -Infinity, uy2 = -Infinity, cnt = 0;
      for (const f of sizeVectorsPx) {
        const fcx = (f[0] + f[2]) / 2, fcy = (f[1] + f[3]) / 2;
        if (fcx < b[0] || fcx > b[2] || fcy < b[1] || fcy > b[3]) continue;
        if (f[0] < ux1) ux1 = f[0]; if (f[1] < uy1) uy1 = f[1]; if (f[2] > ux2) ux2 = f[2]; if (f[3] > uy2) uy2 = f[3]; cnt++;
      }
      if (cnt === 0) continue;
      const bw = b[2] - b[0], bh = b[3] - b[1], uw = ux2 - ux1, uh = uy2 - uy1;
      if (uw < bw * 0.7 || uw > bw * 1.7 || uh < bh * 0.7 || uh > bh * 1.7) continue;
      const snapped: PxBbox = [Math.round(ux1), Math.round(uy1), Math.round(ux2), Math.round(uy2)];
      mergedBoxes[i] = snapped;
      snappedFills.add(snapped);
    }
  }
  {
    for (const rawBox of mergedBoxes) {
      const isLogo = snappedLogos.has(rawBox) || snappedFills.has(rawBox);
      // Compute this record's own-shape mask ONCE and reuse it for the thumbnail,
      // the LED clearance and a TIGHT bbox. The tight bbox = the mask's real extent,
      // so a neighbour letter that merely clipped the corner is excluded from the
      // reported size, the highlight rectangle and the LED measurement.
      // Only small/medium boxes (where tightly-packed neighbours actually intrude)
      // are masked; a big letter or logo skips it — the connected-component flood
      // over millions of pixels would be far too slow and it doesn't need it.
      const rawArea = (rawBox[2] - rawBox[0] + 1) * (rawBox[3] - rawBox[1] + 1);
      const maskInfo = rawArea <= 600_000 ? connectedMaskForBbox(page, rawBox) : null;
      let bboxPx = rawBox;
      // For a snapped LOGO, keep the vector cluster box as the size/frame (the mask
      // is still used to clean the thumbnail). Only letters get the tight-bbox trim.
      if (maskInfo && !isLogo) {
        const { mask, width: mw, height: mh, x1: mx, y1: my } = maskInfo;
        let mnX = mw, mnY = mh, mxX = -1, mxY = -1;
        for (let ry = 0; ry < mh; ry++) {
          for (let rx = 0; rx < mw; rx++) {
            if (!mask[ry * mw + rx]) continue;
            if (rx < mnX) mnX = rx;
            if (rx > mxX) mxX = rx;
            if (ry < mnY) mnY = ry;
            if (ry > mxY) mxY = ry;
          }
        }
        if (mxX >= mnX && mxY >= mnY) bboxPx = [mx + mnX, my + mnY, mx + mxX, my + mxY];
      }
      const widthIn = ((bboxPx[2] - bboxPx[0] + 1) / scale / POINTS_PER_INCH) * measurementScale;
      const heightIn = ((bboxPx[3] - bboxPx[1] + 1) / scale / POINTS_PER_INCH) * measurementScale;
      // Keep a record if it's a normal-sized shape (≥0.25in both ways) OR a long
      // thin bar (a tally line / dash / letter stem): a substantial length with a
      // non-hairline width. This stops the 0.25in floor from silently dropping
      // narrow-but-real elements (e.g. 0.22in-wide, 1.58in-tall lines) so all the
      // artwork's content is counted.
      const longSide = Math.max(widthIn, heightIn);
      const shortSide = Math.min(widthIn, heightIn);
      const keep = (widthIn >= 0.25 && heightIn >= 0.25) || (longSide >= 0.6 && shortSide >= 0.1);
      if (keep) {
        let highlightPct: RasterEntry["highlight_pct"] = null;
        if (contentArtBbox) {
          const [cx1, cy1, cx2, cy2] = contentArtBbox;
          const cw = Math.max(1, cx2 - cx1 + 1);
          const ch = Math.max(1, cy2 - cy1 + 1);
          highlightPct = {
            left: (bboxPx[0] - cx1) / cw,
            top: (bboxPx[1] - cy1) / ch,
            width: (bboxPx[2] - bboxPx[0] + 1) / cw,
            height: (bboxPx[3] - bboxPx[1] + 1) / ch,
          };
        }
        let lowerArtwork = false;
        if (contentArtBbox) {
          const cy1 = contentArtBbox[1], cy2 = contentArtBbox[3];
          lowerArtwork = bboxPx[1] >= cy1 + (cy2 - cy1 + 1) * 0.55;
        }
        const looksLikeLogo = lowerArtwork; // quick mode: recognized is always None
        const labelPrefix = looksLikeLogo ? "Logo" : "Letter";
        const labelCount = 1 + entries.filter((item) => item.label.startsWith(labelPrefix)).length;
        const label = `${labelPrefix} ${labelCount}`;
        // Mask the thumbnail to this record's shape (neighbours clipped in the box
        // are whitened). Crop the ORIGINAL box so the letter keeps a little margin.
        // Big boxes (maskInfo === null) skip masking — a plain crop, no extra flood.
        // Shows the FAITHFUL original artwork (page.rgb), inner holes preserved.
        const cropUrl = rasterCropDataUrl(page, rawBox, 150, maskInfo != null, maskInfo, false);
        entries.push({
          label,
          image_data_url: cropUrl,
          width_in: snapDisplayMeasurement(widthIn),
          height_in: snapDisplayMeasurement(heightIn),
          bbox_in: {
            x_in: (bboxPx[0] / scale / POINTS_PER_INCH) * measurementScale,
            y_in: (bboxPx[1] / scale / POINTS_PER_INCH) * measurementScale,
            width_in: snapDisplayMeasurement(widthIn),
            height_in: snapDisplayMeasurement(heightIn),
          },
          highlight_pct: highlightPct,
          // LED clearance from the tight letter box (its shortest side).
          led_clearance: ledClearanceFor(bboxPx),
          // led_length_m (concentric-ring fill estimate) is stamped later in
          // analyze.ts so BOTH the raster and vector letter paths get it.
          source: "raster-outline",
        });
      }
    }
  }
  return entries.slice(0, maxItems);
}

// ── Coverage safety-net ─────────────────────────────────────────────────────
// A record can be silently DROPPED by any of the merge/filter passes above (the
// 0.25in keep floor, the 120-item cap, a failed glyph-cell merge, tight-trim
// discard, a frame drop, dedup, …). Instead of chasing each cause, this does a
// cause-agnostic check: it recomputes "ink" from the rendered pixels and
// subtracts EVERY kept record's box — any ink left over that is big enough to be
// a priced record is almost certainly a glyph we failed to count, so we flag it.
// It reuses the detector's OWN ink test and keep rule, so it can never warn about
// anything the pipeline would itself legitimately drop. Sealed white counters /
// holes / logo interiors are >=245 (never ink), so they never false-positive.
export type UncoveredRegion = {
  bbox_in: { x_in: number; y_in: number; width_in: number; height_in: number };
  width_in: number;
  height_in: number;
  highlight_pct: { left: number; top: number; width: number; height: number } | null;
};

export function findUncoveredRegions(
  page: RenderedPage,
  letters: { bbox_in?: { x_in: number; y_in: number; width_in: number; height_in: number } | null }[],
  renderScale: number,
  measurementScale: number,
): UncoveredRegion[] {
  const { width: W, height: H, rgb } = page;
  if (!(W > 0 && H > 0) || !(renderScale > 0) || !(measurementScale > 0)) return [];
  const k = (renderScale * POINTS_PER_INCH) / measurementScale; // real inches -> render px (same as applyLedLengths)
  if (!(k > 0)) return [];

  // Tunables — all in one place for calibration. Defaults mirror the detector's
  // own keep rule (raster.ts keep gate) so the net stays as quiet as the pipeline.
  const DILATE_IN = 0.05; // grow each record box by the house slack (recInRect) so AA fringe / tight-trim never leaks ink
  const MIN_BOTH_IN = 0.25; // a region >=0.25in both ways …
  const MIN_LONG_IN = 0.6, MIN_SHORT_IN = 0.1; // … OR a long-thin bar
  const MIN_PX = 4; // absolute floor (mirrors the detector's >=4px candidate floor) so sub-pixel noise can't pass at large measurementScale
  const MIN_FILL_FRAC = 0.08; // a region whose ink barely fills its bbox is a crop-mark / frame outline, not a glyph
  const MAX_AREA_FRAC = 0.4; // a blob covering >40% of the page is an opaque background (pdfium blackens it), not a missed glyph
  const MERGE_GAP_IN = 0.4; // reassemble a glyph's own strokes (vertical stroke separation reaches ~0.4in on large CJK); the directional keep-pair guard below stops separate side-by-side letters fusing
  const MAX_COMPONENTS = 4000; // pathological-fragmentation guard (halftone / stipple / scan-noise): above this, skip the net rather than block the event loop (mirrors the detector's fillBoxes cap)
  const MAX_REGIONS = 20;
  const pageArea = W * H;
  const minAreaPx = Math.max(MIN_PX * MIN_PX, Math.round(0.03 * k * (0.03 * k))); // drop true specks before the merge, but keep real stroke fragments so a shattered glyph can still reassemble

  // 1) Ink mask — identical test to detection.
  const ink = new Uint8Array(pageArea);
  for (let p = 0, j = 0; p < pageArea; p++, j += 3) if (rgb[j] < 245 || rgb[j + 1] < 245 || rgb[j + 2] < 245) ink[p] = 1;

  // 2) Covered mask — every detected record's (dilated) box blocks leftover, so a
  //    record's AA fringe / tight-trim slack never leaks. Flood SEEDS, though, come
  //    ONLY from ink inside the UN-dilated box (pass 1): seeding from the dilated mask
  //    would let the 0.05in margin drag a SEPARATE neighbour glyph that merely passes
  //    within 0.05in into 'covered' through the flood, hiding a real miss.
  const dilatePx = Math.max(2, Math.round(DILATE_IN * k));
  const covered = new Uint8Array(pageArea);
  const stack = new Int32Array(pageArea);
  const maxX = W - 1, maxY = H - 1;
  let sp = 0;
  // pass 1 — flood seeds: ink inside the UN-dilated record box only (deduped via `covered`).
  for (const L of letters) {
    const b = L && L.bbox_in;
    if (!b) continue;
    const sx1 = Math.max(0, Math.min(maxX, Math.round(b.x_in * k)));
    const sy1 = Math.max(0, Math.min(maxY, Math.round(b.y_in * k)));
    const sx2 = Math.max(0, Math.min(maxX, Math.round((b.x_in + b.width_in) * k)));
    const sy2 = Math.max(0, Math.min(maxY, Math.round((b.y_in + b.height_in) * k)));
    if (sx2 < sx1 || sy2 < sy1) continue;
    for (let y = sy1; y <= sy2; y++) { const base = y * W; for (let x = sx1; x <= sx2; x++) { const p = base + x; if (ink[p] && !covered[p]) { covered[p] = 1; stack[sp++] = p; } } }
  }
  // pass 2 — paint the DILATED box as covered (subtraction margin; NOT a flood seed).
  for (const L of letters) {
    const b = L && L.bbox_in;
    if (!b) continue;
    const rx1 = Math.max(0, Math.min(maxX, Math.round(b.x_in * k) - dilatePx));
    const ry1 = Math.max(0, Math.min(maxY, Math.round(b.y_in * k) - dilatePx));
    const rx2 = Math.max(0, Math.min(maxX, Math.round((b.x_in + b.width_in) * k) + dilatePx));
    const ry2 = Math.max(0, Math.min(maxY, Math.round((b.y_in + b.height_in) * k) + dilatePx));
    if (rx2 < rx1 || ry2 < ry1) continue;
    for (let y = ry1; y <= ry2; y++) { const base = y * W; for (let x = rx1; x <= rx2; x++) covered[base + x] = 1; }
  }

  // 3) Extend coverage THROUGH connected ink from those seeds. Any ink 8-connected to
  //    a record's UN-dilated box belongs to that record — e.g. a logo's legs / tail /
  //    mane rendered outside the tight body-band box it stores — so it must NOT be
  //    flagged. A genuinely dropped glyph is not ink-connected to any record's box, so
  //    it survives as leftover. (A glyph that physically TOUCHES a counted record is
  //    absorbed — an accepted blind spot, same family as the detector's own merges.)
  while (sp > 0) {
    const q = stack[--sp]; const x = q % W, y = (q / W) | 0;
    for (let dy = -1; dy <= 1; dy++) { const ny = y + dy; if (ny < 0 || ny >= H) continue;
      for (let dx = -1; dx <= 1; dx++) { const nx = x + dx; if (nx < 0 || nx >= W || (!dx && !dy)) continue;
        const np = ny * W + nx; if (ink[np] && !covered[np]) { covered[np] = 1; stack[sp++] = np; } } }
  }

  // 4) Leftover = ink not covered (reused as the visited mask during the CCL below).
  const leftover = new Uint8Array(pageArea);
  for (let p = 0; p < pageArea; p++) leftover[p] = ink[p] && !covered[p] ? 1 : 0;

  // 5) 8-connected components over the leftover ink → raw blobs. Specks are dropped
  //    inline (so noise never reaches the O(n^2) merge) and the blob count is hard-
  //    capped: a finely-fragmented upload (halftone / stipple / scan noise outside
  //    every record) bails the advisory rather than blocking analysis for the user.
  type Blob = { x0: number; y0: number; x1: number; y1: number; area: number; keep: boolean };
  const comps: Blob[] = [];
  let bail = false;
  for (let s = 0; s < pageArea && !bail; s++) {
    if (!leftover[s]) continue;
    sp = 0; stack[sp++] = s; leftover[s] = 0;
    let x0 = W, y0 = H, x1 = -1, y1 = -1, area = 0;
    while (sp > 0) {
      const q = stack[--sp]; const x = q % W, y = (q / W) | 0;
      area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) { const ny = y + dy; if (ny < 0 || ny >= H) continue;
        for (let dx = -1; dx <= 1; dx++) { const nx = x + dx; if (nx < 0 || nx >= W || (!dx && !dy)) continue;
          const np = ny * W + nx; if (leftover[np]) { leftover[np] = 0; stack[sp++] = np; } } }
    }
    if (x1 < x0 || y1 < y0 || area < minAreaPx) continue;
    const cwIn = (x1 - x0 + 1) / k, chIn = (y1 - y0 + 1) / k;
    const cLong = Math.max(cwIn, chIn), cShort = Math.min(cwIn, chIn);
    const compKeep = (cwIn >= MIN_BOTH_IN && chIn >= MIN_BOTH_IN) || (cLong >= MIN_LONG_IN && cShort >= MIN_SHORT_IN);
    comps.push({ x0, y0, x1, y1, area, keep: compKeep });
    if (comps.length > MAX_COMPONENTS) bail = true;
  }
  if (bail) return []; // pathological fragmentation — skip the advisory, never block the priced upload

  // 6) Merge blobs that sit close together — a shattered glyph's OWN strokes — so a
  //    missed character surfaces as one region, not a scatter of sub-strokes. Two
  //    guards keep SEPARATE dropped letters apart: (a) two blobs that each pass the
  //    keep rule fuse only when stacked (strong horizontal overlap = one character's
  //    vertically-separated strokes), never side by side on a line; (b) a sub-keep
  //    shard (a dot / accent / CJK radical) may attach to a neighbour but must never
  //    BRIDGE two groups that each already contain a countable blob — union-find is
  //    transitive, so an A-shard-B chain would otherwise re-fuse two separate letters.
  //    comps is capped above, so this O(n^2) pass is bounded.
  const gapPx = Math.max(dilatePx, Math.round(MERGE_GAP_IN * k));
  const parent = comps.map((_, i) => i);
  const rootHasKeep = comps.map((c) => c.keep);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < comps.length; i++) {
    for (let j = i + 1; j < comps.length; j++) {
      const a = comps[i], b = comps[j];
      const gapX = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
      const gapY = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
      if (gapX > gapPx || gapY > gapPx) continue; // too far apart to be one glyph
      const ra = find(i), rb = find(j);
      if (ra === rb) continue;
      if (a.keep && b.keep) {
        const overlapX = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const minW = Math.min(a.x1 - a.x0, b.x1 - b.x0) + 1;
        if (overlapX < 0.5 * minW) continue; // side-by-side countable letters → keep separate
      } else if (rootHasKeep[ra] && rootHasKeep[rb]) {
        continue; // a sub-keep shard must not bridge two already-countable groups
      }
      parent[rb] = ra;
      rootHasKeep[ra] = rootHasKeep[ra] || rootHasKeep[rb];
    }
  }
  const groups = new Map<number, Blob>();
  comps.forEach((c, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (!g) groups.set(r, { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, area: c.area, keep: c.keep });
    else { g.x0 = Math.min(g.x0, c.x0); g.y0 = Math.min(g.y0, c.y0); g.x1 = Math.max(g.x1, c.x1); g.y1 = Math.max(g.y1, c.y1); g.area += c.area; }
  });

  // 7) Gate each merged region with the detector's OWN keep rule + FP guards.
  const content = contentArtBboxPx(page);
  const regions: UncoveredRegion[] = [];
  for (const g of groups.values()) {
    const wPx = g.x1 - g.x0 + 1, hPx = g.y1 - g.y0 + 1;
    if (wPx < MIN_PX || hPx < MIN_PX) continue; // absolute px floor
    if (wPx >= 0.85 * W && hPx >= 0.85 * H) continue; // frame / full-canvas
    if (wPx * hPx > MAX_AREA_FRAC * pageArea) continue; // opaque full-page background
    const wIn = wPx / k, hIn = hPx / k;
    const longIn = Math.max(wIn, hIn), shortIn = Math.min(wIn, hIn);
    const keep = (wIn >= MIN_BOTH_IN && hIn >= MIN_BOTH_IN) || (longIn >= MIN_LONG_IN && shortIn >= MIN_SHORT_IN);
    if (!keep) continue;
    if (g.area / (wPx * hPx) < MIN_FILL_FRAC) continue; // thin outline / crop-mark
    let highlight_pct: UncoveredRegion["highlight_pct"] = null;
    if (content) {
      const [cx1, cy1, cx2, cy2] = content;
      const cw = Math.max(1, cx2 - cx1 + 1), ch = Math.max(1, cy2 - cy1 + 1);
      highlight_pct = { left: (g.x0 - cx1) / cw, top: (g.y0 - cy1) / ch, width: wPx / cw, height: hPx / ch };
    }
    regions.push({
      bbox_in: { x_in: g.x0 / k, y_in: g.y0 / k, width_in: wIn, height_in: hIn },
      width_in: wIn,
      height_in: hIn,
      highlight_pct,
    });
    if (regions.length >= MAX_REGIONS) break;
  }
  return regions;
}

export function rasterContentBbox(page: RenderedPage, renderScale = 1.0): Bbox | null {
  const { width, height, rgb } = page;
  const scale = renderScale || 2.0;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, any = false;
  for (let y = 0; y < height; y++) {
    const base = y * width * 3;
    for (let x = 0; x < width; x++) {
      const i = base + x * 3;
      // Use the same non-white test as letter detection (was dark-only < 105,
      // which missed coloured artwork like blue letters — that made the preview
      // crop fall back to the vector bbox and mis-align every highlight box).
      if (isArtworkPixel(rgb[i], rgb[i + 1], rgb[i + 2])) {
        any = true;
        if (x < x1) x1 = x;
        if (x > x2) x2 = x;
        if (y < y1) y1 = y;
        if (y > y2) y2 = y;
      }
    }
  }
  if (!any) return null;
  const pageHeightPt = height / scale;
  return [x1 / scale, pageHeightPt - (y2 + 1) / scale, (x2 + 1) / scale, pageHeightPt - y1 / scale];
}

// ---- letter crop thumbnails (PNG data URLs) ----
// Build a mask of just THIS record's shape. We flood-fill connected components in
// a region padded around the box, then keep only components that live MOSTLY
// inside the box. A neighbouring letter that merely pokes into the box has most of
// its body outside the box -> dropped. The record's own letter (and its own parts,
// e.g. the dot of an "i") sits fully inside -> kept. Never returns blank: if
// nothing qualifies, it falls back to the component with the most in-box pixels.
function connectedMaskForBbox(page: RenderedPage, bboxPx: PxBbox): { mask: Uint8Array; width: number; height: number; x1: number; y1: number } | null {
  const { width: imgW, height: imgH, rgb } = page;
  const [x1, y1, x2, y2] = bboxPx;
  const boxW = x2 - x1 + 1;
  const boxH = y2 - y1 + 1;
  // Padded region so we can see whether a component continues beyond the box.
  // Capped in absolute pixels so a big letter at high DPI doesn't flood a giant area.
  const padX = Math.min(80, Math.max(6, Math.round(boxW * 0.9)));
  const padY = Math.min(80, Math.max(6, Math.round(boxH * 0.9)));
  const rx1 = Math.max(0, x1 - padX), ry1 = Math.max(0, y1 - padY);
  const rx2 = Math.min(imgW - 1, x2 + padX), ry2 = Math.min(imgH - 1, y2 + padY);
  const rw = rx2 - rx1 + 1, rh = ry2 - ry1 + 1;
  const artwork = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    const gy = ry1 + y;
    for (let x = 0; x < rw; x++) {
      const i = (gy * imgW + (rx1 + x)) * 3;
      if (rgb[i] < 245 || rgb[i + 1] < 245 || rgb[i + 2] < 245) artwork[y * rw + x] = 1;
    }
  }
  // Box position within the region.
  const bL = x1 - rx1, bT = y1 - ry1, bR = bL + boxW - 1, bB = bT + boxH - 1;
  const visited = new Uint8Array(rw * rh);
  type Comp = { indices: number[]; inside: number };
  const components: Comp[] = [];
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const start = y * rw + x;
      if (visited[start]) continue;
      visited[start] = 1;
      if (!artwork[start]) continue;
      const stack = [start];
      const indices: number[] = [];
      let inside = 0;
      while (stack.length) {
        const current = stack.pop()!;
        indices.push(current);
        const px = current % rw;
        const py = (current / rw) | 0;
        if (px >= bL && px <= bR && py >= bT && py <= bB) inside++;
        const neigh = [[px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]];
        for (const [nx, ny] of neigh) {
          if (nx < 0 || nx >= rw || ny < 0 || ny >= rh) continue;
          const ni = ny * rw + nx;
          if (visited[ni]) continue;
          visited[ni] = 1;
          if (artwork[ni]) stack.push(ni);
        }
      }
      if (inside > 0) components.push({ indices, inside });
    }
  }
  if (!components.length) return null;
  const mask = new Uint8Array(boxW * boxH);
  const paint = (c: Comp) => {
    for (const idx of c.indices) {
      const px = idx % rw, py = (idx / rw) | 0;
      if (px >= bL && px <= bR && py >= bT && py <= bB) mask[(py - bT) * boxW + (px - bL)] = 1;
    }
  };
  // Keep ONLY this record's own shape = the connected component with the most
  // pixels inside the box. Any OTHER shape that merely overlaps the box — a
  // separate letter sitting inside a big logo's bounding box, or a neighbour that
  // clips the corner — is a different record and gets whitened out of this crop.
  let best = components[0];
  for (const c of components) if (c.inside > best.inside) best = c;
  paint(best);
  return { mask, width: boxW, height: boxH, x1, y1 };
}

/**
 * Build a downsample-bounded shape mask for one letter box and return its LED
 * fill length. Unlike the thumbnail mask (capped at 600k px so big letters skip
 * masking) this always produces a mask: for a large box it samples on a coarser
 * grid so the working area stays within a fixed pixel budget, then scales pxPerCm
 * to match. The largest connected component is kept so a neighbour clipping the
 * box corner cannot inflate the fillable area.
 */
export function ledLengthForBox(page: RenderedPage, bboxPx: PxBbox, pxPerCm: number): number {
  if (!pxPerCm || pxPerCm <= 0) return 0;
  const { width: imgW, height: imgH, rgb } = page;
  const [x1, y1, x2, y2] = bboxPx;
  const boxW = x2 - x1 + 1;
  const boxH = y2 - y1 + 1;
  if (boxW <= 1 || boxH <= 1) return 0;
  const BUDGET = 1_200_000;
  const area = boxW * boxH;
  const step = area > BUDGET ? Math.ceil(Math.sqrt(area / BUDGET)) : 1;
  const w = Math.max(1, Math.floor(boxW / step));
  const h = Math.max(1, Math.floor(boxH / step));
  if (w <= 1 || h <= 1) return 0;
  // Max-pool each step×step block into a mask that carries a 1px EMPTY frame
  // (pw×ph). The frame guarantees a clean "outside" so face-detection's border
  // flood is correct even when the letter touches the tight box edge, and so the
  // distance transform insets from every outer edge (the letter's extreme points
  // sit on the box border). A cell is artwork if ANY pixel in its block is — using
  // the block (not just the centre pixel) keeps a thin outline stroke connected
  // after downsampling, so the face flood can't leak through a sampling gap.
  const pw = w + 2, ph = h + 2;
  const mask = new Uint8Array(pw * ph);
  for (let cy = 0; cy < h; cy++) {
    const gy0 = y1 + cy * step;
    const gy1 = Math.min(y2, gy0 + step - 1);
    for (let cx = 0; cx < w; cx++) {
      const gx0 = x1 + cx * step;
      const gx1 = Math.min(x2, gx0 + step - 1);
      let hit = 0;
      for (let gy = gy0; gy <= gy1 && !hit; gy++) {
        const rowBase = gy * imgW;
        for (let gx = gx0; gx <= gx1; gx++) {
          const i = (rowBase + gx) * 3;
          if (rgb[i] < 245 || rgb[i + 1] < 245 || rgb[i + 2] < 245) { hit = 1; break; }
        }
      }
      if (hit) mask[(cy + 1) * pw + (cx + 1)] = 1;
    }
  }
  // The artwork draws each glyph as a hollow OUTLINE (channel-letter return), so
  // recover the solid letter FACE — but NOT its counters. A counter (the hole in
  // a/o/e/d, or a hole in a logo) gets no LED, so the face keeps a 1cm gap from the
  // counter edge too. faceMaskExcludingCounters() fills the face and leaves counters
  // empty; the distance transform then insets from both the outer and counter edges.
  const faced = faceMaskExcludingCounters(mask, pw, ph);
  keepLargestComponent(faced, pw, ph);
  return ledFillLengthMeters(faced, pw, ph, pxPerCm / step);
}

/**
 * Keep the letter FACE, drop its counters. An outline glyph draws each closed
 * shape as a stroke; the background one stroke inside the outermost edge is the
 * face (gets LED), the background two strokes in is a counter/hole (no LED — the
 * "a"/"o" hole, or a hole punched in a logo). Every background pixel is classified
 * by how many artwork boundaries separate it from the image border (a 0-1 BFS,
 * crossing artwork↔background costs 1). Outside background sits at 0 crossings, the
 * face at 2, a counter at 4, and so on — so background at ≡2 (mod 4) is face and is
 * kept; everything at ≡0 (mod 4) is outside/counter and stays empty. Artwork pixels
 * (the drawn strokes) are always part of the face.
 */
function faceMaskExcludingCounters(mask: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const depth = new Int32Array(n).fill(-1);
  const buckets: number[][] = [];
  const push = (i: number, d: number) => { (buckets[d] || (buckets[d] = [])).push(i); };
  const seedBorder = (i: number) => { if (depth[i] !== 0) { depth[i] = 0; push(i, 0); } };
  for (let x = 0; x < w; x++) { seedBorder(x); seedBorder((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seedBorder(y * w); seedBorder(y * w + w - 1); }
  for (let d = 0; d < buckets.length; d++) {
    const q = buckets[d];
    if (!q) continue;
    for (let qi = 0; qi < q.length; qi++) {
      const i = q[qi];
      if (depth[i] !== d) continue; // stale entry from a later relaxation
      const cx = i % w, cy = (i / w) | 0;
      const relax = (ni: number) => {
        const nd = d + (mask[i] === mask[ni] ? 0 : 1);
        if (depth[ni] === -1 || nd < depth[ni]) { depth[ni] = nd; push(ni, nd); }
      };
      if (cx > 0) relax(i - 1);
      if (cx < w - 1) relax(i + 1);
      if (cy > 0) relax(i - w);
      if (cy < h - 1) relax(i + w);
    }
  }
  // Decide whether the artwork is drawn as OUTLINE or SOLID. The background one
  // boundary in (depth ≡ 2 mod 4) is the letter FACE when the art is a hollow
  // outline (that region is big, the drawn strokes are thin) but is the COUNTER
  // when the art is solid (that region is a small hole inside a large fill). So
  // fill the depth-2 background only when it out-measures the drawn artwork.
  let maskCount = 0, innerCount = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i]) maskCount++;
    else if ((depth[i] & 3) === 2) innerCount++;
  }
  const outline = innerCount > maskCount;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (mask[i]) out[i] = 1;                              // solid fill / drawn stroke = face
    else if (outline && (depth[i] & 3) === 2) out[i] = 1; // outline art: background one stroke in = face
  }
  return out;
}

/** Zero every pixel that is not part of the largest 4-connected component. */
function keepLargestComponent(mask: Uint8Array, w: number, h: number): void {
  const n = w * h;
  const label = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  let bestId = -1;
  let bestSize = 0;
  let nextId = 0;
  for (let s = 0; s < n; s++) {
    if (!mask[s] || label[s] !== -1) continue;
    const id = nextId++;
    label[s] = id;
    stack.length = 0;
    stack.push(s);
    let size = 0;
    while (stack.length) {
      const c = stack.pop()!;
      size++;
      const cx = c % w;
      const cy = (c / w) | 0;
      if (cx > 0) { const ni = c - 1; if (mask[ni] && label[ni] === -1) { label[ni] = id; stack.push(ni); } }
      if (cx < w - 1) { const ni = c + 1; if (mask[ni] && label[ni] === -1) { label[ni] = id; stack.push(ni); } }
      if (cy > 0) { const ni = c - w; if (mask[ni] && label[ni] === -1) { label[ni] = id; stack.push(ni); } }
      if (cy < h - 1) { const ni = c + w; if (mask[ni] && label[ni] === -1) { label[ni] = id; stack.push(ni); } }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
  }
  if (bestId < 0) return;
  for (let i = 0; i < n; i++) if (label[i] !== bestId) mask[i] = 0;
}

/**
 * Estimated LED strip length (metres) to fill one record with concentric rings:
 * leave a 1cm gap from the outline, stick a 7mm LED strip, leave a 2cm gap, then
 * another ring, repeating inward until full.
 *
 * Rings spaced at pitch = 0.7cm (strip) + 2.0cm (gap) fill the area that sits at
 * least 1cm inside the outline, so the total strip centreline length is that
 * fillable area divided by the pitch (the standard area/pitch fill estimate).
 * The fillable area comes from a chamfer distance transform of the shape mask,
 * which naturally drops thin strokes that are too narrow for a ring.
 */
function ledFillLengthMeters(mask: Uint8Array, w: number, h: number, pxPerCm: number): number {
  if (!pxPerCm || pxPerCm <= 0 || w <= 0 || h <= 0) return 0;
  const n = w * h;
  const INF = 1e9;
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) dist[i] = mask[i] ? INF : 0;
  const dOrtho = 1;
  const dDiag = Math.SQRT2;
  // Forward pass (top-left to bottom-right).
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (dist[i] === 0) continue;
      let m = dist[i];
      if (x > 0) m = Math.min(m, dist[i - 1] + dOrtho);
      if (y > 0) m = Math.min(m, dist[i - w] + dOrtho);
      if (x > 0 && y > 0) m = Math.min(m, dist[i - w - 1] + dDiag);
      if (x < w - 1 && y > 0) m = Math.min(m, dist[i - w + 1] + dDiag);
      dist[i] = m;
    }
  }
  // Backward pass (bottom-right to top-left).
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (dist[i] === 0) continue;
      let m = dist[i];
      if (x < w - 1) m = Math.min(m, dist[i + 1] + dOrtho);
      if (y < h - 1) m = Math.min(m, dist[i + w] + dOrtho);
      if (x < w - 1 && y < h - 1) m = Math.min(m, dist[i + w + 1] + dDiag);
      if (x > 0 && y < h - 1) m = Math.min(m, dist[i + w - 1] + dDiag);
      dist[i] = m;
    }
  }
  const borderPx = 1.0 * pxPerCm; // leave 1cm empty from the outline
  let fillablePx = 0;
  for (let i = 0; i < n; i++) if (dist[i] >= borderPx) fillablePx++;
  const areaCm2 = fillablePx / (pxPerCm * pxPerCm);
  const pitchCm = 2.0; // ring centre-to-centre spacing (2cm)
  return areaCm2 / pitchCm / 100; // cm → metres
}

// Simple area-average downscale (thumbnail-only; visual parity with PIL LANCZOS).
function downscaleRgb(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh * 3);
  for (let dy = 0; dy < dh; dy++) {
    const sy0 = Math.floor((dy * sh) / dh);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * sh) / dh));
    for (let dx = 0; dx < dw; dx++) {
      const sx0 = Math.floor((dx * sw) / dw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * sw) / dw));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = sy0; sy < sy1 && sy < sh; sy++) {
        for (let sx = sx0; sx < sx1 && sx < sw; sx++) {
          const i = (sy * sw + sx) * 3;
          r += src[i]; g += src[i + 1]; b += src[i + 2]; n++;
        }
      }
      const o = (dy * dw + dx) * 3;
      out[o] = n ? Math.round(r / n) : 255;
      out[o + 1] = n ? Math.round(g / n) : 255;
      out[o + 2] = n ? Math.round(b / n) : 255;
    }
  }
  return out;
}

type MaskInfo = { mask: Uint8Array; width: number; height: number; x1: number; y1: number };

function rasterCropDataUrl(page: RenderedPage, bboxPx: PxBbox, maxSide = 150, maskShape = false, precomputedMask: MaskInfo | null = null, colorPixels = false): string {
  const { width: imgW, height: imgH, rgb } = page;
  // Detection/mask uses the normalised black-on-white buffer; the pixels we PAINT
  // come from the real-colour buffer when colorPixels is set (image/bitmap logos).
  const src = colorPixels ? page.rgbColor : rgb;
  const [x1, y1, x2, y2] = bboxPx;
  const pad = 16;
  const selectedMask = maskShape ? (precomputedMask ?? connectedMaskForBbox(page, bboxPx)) : null;
  const cx1 = Math.max(0, x1 - pad);
  const cy1 = Math.max(0, y1 - pad);
  const cx2 = Math.min(imgW, x2 + pad + 1);
  const cy2 = Math.min(imgH, y2 + pad + 1);
  const cw = cx2 - cx1;
  const ch = cy2 - cy1;
  const crop = new Uint8Array(cw * ch * 3);
  for (let yy = 0; yy < ch; yy++) {
    for (let xx = 0; xx < cw; xx++) {
      const gx = cx1 + xx;
      const gy = cy1 + yy;
      let r: number, g: number, b: number;
      let inMask = true;
      if (selectedMask) {
        const { mask, width: mw, x1: mx, y1: my } = selectedMask;
        inMask = mx <= gx && gx <= x2 && my <= gy && gy <= y2 && !!mask[(gy - my) * mw + (gx - mx)];
      }
      if (selectedMask && !inMask) { r = 255; g = 255; b = 255; }
      else { const i = (gy * imgW + gx) * 3; r = src[i]; g = src[i + 1]; b = src[i + 2]; }
      const o = (yy * cw + xx) * 3;
      crop[o] = r; crop[o + 1] = g; crop[o + 2] = b;
    }
  }
  // thumbnail: only downscale, preserve aspect
  let tw = cw, th = ch;
  let thumb: Uint8Array = crop;
  if (cw > maxSide || ch > maxSide) {
    const ratio = Math.min(maxSide / cw, maxSide / ch);
    tw = Math.max(1, Math.round(cw * ratio));
    th = Math.max(1, Math.round(ch * ratio));
    thumb = downscaleRgb(crop, cw, ch, tw, th);
  }
  // paste centered on white maxSide x maxSide canvas, encode PNG
  const png = new PNG({ width: maxSide, height: maxSide });
  png.data.fill(255);
  const ox = Math.floor((maxSide - tw) / 2);
  const oy = Math.floor((maxSide - th) / 2);
  for (let yy = 0; yy < th; yy++) {
    for (let xx = 0; xx < tw; xx++) {
      const si = (yy * tw + xx) * 3;
      const di = ((oy + yy) * maxSide + (ox + xx)) * 4;
      png.data[di] = thumb[si];
      png.data[di + 1] = thumb[si + 1];
      png.data[di + 2] = thumb[si + 2];
      png.data[di + 3] = 255;
    }
  }
  const buffer = PNG.sync.write(png);
  return "data:image/png;base64," + buffer.toString("base64");
}
