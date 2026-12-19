/**
 * Teren w stylu wektorowym (cel-shading, kontur jak w paczce SVG HD): autotiling + bufory offscreen.
 *
 * 1) „Kawałki” (pieces) — generowane raz na świat, w wysokiej rozdzielczości (PIECE_SS):
 *    - korpus kafla dla każdej z 16 masek odsłoniętych boków (góra/prawo/dół/lewo) × 4 warianty faktury:
 *      zaokrąglone narożniki wypukłe, twarde pasy światła/cienia, kontur tylko na odsłoniętych krawędziach,
 *      „czapa” powierzchni z highlightem na górnej krawędzi, wiszące detale pod spodem;
 *    - stoki, platformy jednokierunkowe (końce/środek), drabiny, liny, kratki, rysy kafli kruszalnych.
 * 2) „Chunki” — prostokąty 8×8 kafli składane z kawałków przez drawImage, keszowane (LRU) i przebudowywane
 *    tylko wtedy, gdy zmienią się kafle w chunku lub w jego obrzeżu (np. rozbita posadzka, otwarta brama).
 * W pętli gry teren to kilkanaście drawImage na klatkę, niezależnie od liczby kafli.
 * Moduł tylko czyta siatkę kafli — nie zmienia fizyki ani generatora poziomów.
 */
import { makeCanvas, shade, mix, type Img } from '../engine/gfx';
import { Rng } from '../engine/rng';
import { WORLDS, type WorldTheme } from '../data/worlds';
import { T } from '../game/types';
import { TILE } from '../game/constants';
import { isSlope, slopeH } from '../game/physics';

type G = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
/** kolor konturu jak w ilustracjach SVG (stroke #251a31) */
export const INK = '#251a31';
/** margines kawałka (źdźbła, wargi czapy, wiszące korzenie wystają poza kafel) */
const M = 8;
const PW = TILE + 2 * M;
/** supersampling kawałków — rysowane raz, potem skalowane do rozdzielczości chunków */
const PIECE_SS = 3;
const CH = 8;                       // chunk = 8×8 kafli
const CHUNK_PX = CH * TILE;

// --------------------------------------------------------------------------- klasyfikacja kafli
/** kafle tworzące jednolity „ląd” (łączą się krawędziami) */
export function isTerrain(t: number): boolean {
  return t === T.SOLID || t === T.ICE || t === T.OIL || t === T.SAND || t === T.CABLE || t === T.CRACKED || t === T.PLATFORM_BREAK;
}
/** kafle rysowane w chunkach (statyczne); pozostałe (zagrożenia, taśmy, sprężyny, bramy, kruszące) rysuje się co klatkę */
function isStatic(t: number): boolean {
  return isTerrain(t) || isSlope(t) || t === T.ONEWAY || t === T.LADDER || t === T.ROPE || t === T.CLIMB;
}

// --------------------------------------------------------------------------- styl planet
type CapKind = 'grass' | 'moss' | 'algae' | 'sand' | 'plate' | 'concrete' | 'roof' | 'grating' | 'obsidian';
type UnderKind = 'roots' | 'vines' | 'drips' | 'stalactites' | 'lip' | 'glow';
interface TerrainStyle {
  body: string; cap: CapKind; capCol: string; under: UnderKind; organic: boolean; radius: number; accent: string; plank: 'wood' | 'metal' | 'neon' | 'obsidian';
}
function styleOf(t: WorldTheme): TerrainStyle {
  switch (t.deco) {
    case 'forest': return { body: t.ground, cap: 'grass', capCol: t.groundTop, under: 'roots', organic: true, radius: 7, accent: t.accent, plank: 'wood' };
    case 'jungle': return { body: '#56603a', cap: 'moss', capCol: t.groundTop, under: 'vines', organic: true, radius: 7, accent: t.accent, plank: 'wood' };
    case 'ocean': return { body: t.ground, cap: 'algae', capCol: '#4fb8c8', under: 'drips', organic: true, radius: 8, accent: t.accent, plank: 'wood' };
    case 'mountain': return { body: t.ground, cap: 'sand', capCol: t.groundTop, under: 'stalactites', organic: true, radius: 6, accent: t.accent, plank: 'wood' };
    case 'scrap': return { body: '#6f6a6c', cap: 'plate', capCol: t.groundTop, under: 'lip', organic: false, radius: 4, accent: t.accent, plank: 'metal' };
    case 'factory': return { body: t.ground, cap: 'grating', capCol: t.groundTop, under: 'lip', organic: false, radius: 4, accent: t.secondary, plank: 'metal' };
    case 'city': return { body: '#2c3562', cap: 'roof', capCol: t.groundTop, under: 'lip', organic: false, radius: 5, accent: t.accent, plank: 'neon' };
    case 'horns': return { body: t.ground, cap: 'obsidian', capCol: t.groundTop, under: 'glow', organic: true, radius: 6, accent: t.accent, plank: 'obsidian' };
    default: return { body: t.ground, cap: 'concrete', capCol: t.groundTop, under: 'lip', organic: false, radius: 4, accent: t.accent, plank: 'metal' };
  }
}

// --------------------------------------------------------------------------- narzędzia rysunku
function canvasFor(w: number, h: number, ox = 0, oy = 0): { c: Img; g: G } {
  const c = makeCanvas(w * PIECE_SS, h * PIECE_SS) as Img; c.ss = PIECE_SS;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.scale(PIECE_SS, PIECE_SS); g.translate(ox, oy);
  g.lineCap = 'round'; g.lineJoin = 'round';
  return { c, g };
}
function vgrad(g: G, y0: number, y1: number, ...stops: string[]): CanvasGradient {
  const gr = g.createLinearGradient(0, y0, 0, y1); stops.forEach((s, i) => gr.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), s)); return gr;
}
/** rysuje element także przesunięty o okres kafla — faktura łączy się bezszwowo */
function wrap(fn: (dx: number, dy: number) => void, x: number, y: number, r: number): void {
  for (const dx of [-TILE, 0, TILE]) for (const dy of [-TILE, 0, TILE]) {
    if (x + dx + r < 0 || x + dx - r > TILE || y + dy + r < 0 || y + dy - r > TILE) continue;
    fn(dx, dy);
  }
}
/** kamyk w stylu cel: ciemny cień, płaskie wypełnienie, twardy odblask */
function pebble(g: G, x: number, y: number, rx: number, ry: number, col: string, rot = 0): void {
  g.save(); g.translate(x, y); g.rotate(rot);
  g.fillStyle = shade(col, 0.62); g.beginPath(); g.ellipse(0.35, 0.45, rx, ry, 0, 0, TAU); g.fill();
  g.fillStyle = col; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, TAU); g.fill();
  g.fillStyle = shade(col, 1.22); g.beginPath(); g.ellipse(-rx * 0.3, -ry * 0.35, rx * 0.45, ry * 0.32, 0, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(37,26,49,0.35)'; g.lineWidth = 0.4; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, TAU); g.stroke();
  g.restore();
}
function rivet(g: G, x: number, y: number, col: string, r = 1): void {
  g.fillStyle = shade(col, 0.5); g.beginPath(); g.arc(x + 0.25, y + 0.3, r, 0, TAU); g.fill();
  g.fillStyle = shade(col, 1.15); g.beginPath(); g.arc(x, y, r * 0.85, 0, TAU); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.6)'; g.beginPath(); g.arc(x - r * 0.3, y - r * 0.3, r * 0.32, 0, TAU); g.fill();
}
/** linia z obrysem (kable, korzenie, pnącza) */
function inkLine(g: G, path: () => void, w: number, col: string, hi?: string): void {
  path(); g.strokeStyle = INK; g.lineWidth = w + 0.9; g.stroke();
  path(); g.strokeStyle = col; g.lineWidth = w; g.stroke();
  if (hi) { g.save(); g.translate(-w * 0.15, -w * 0.2); path(); g.strokeStyle = hi; g.globalAlpha = 0.6; g.lineWidth = Math.max(0.35, w * 0.3); g.stroke(); g.restore(); }
}

// --------------------------------------------------------------------------- faktura wnętrza (bezszwowa, o niskim kontraście — czytelność pierwszego planu)
function paintFill(g: G, t: WorldTheme, S: TerrainStyle, rng: Rng, v: number): void {
  const base = S.body;
  g.fillStyle = base; g.fillRect(0, 0, TILE, TILE);
  // drobny szum dwutonowy
  for (let i = 0; i < 22; i++) { g.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.06)' : 'rgba(20,10,30,0.08)'; const x = rng.range(0, 31), y = rng.range(0, 31); g.beginPath(); g.arc(x, y, rng.range(0.3, 0.8), 0, TAU); g.fill(); }
  switch (t.deco) {
    case 'forest': case 'jungle': {
      // warstwy gleby (okresowe → bezszwowe)
      g.fillStyle = 'rgba(20,10,30,0.08)';
      for (const y0 of [10, 24]) { g.beginPath(); g.moveTo(0, y0); for (let x = 0; x <= TILE; x += 2) g.lineTo(x, y0 + Math.sin((x / TILE) * TAU + y0) * 1.3); g.lineTo(TILE, y0 + 3); g.lineTo(0, y0 + 3); g.closePath(); g.fill(); }
      const n = t.deco === 'jungle' ? 3 : 4;
      for (let i = 0; i < n; i++) { const x = rng.range(2, 30), y = rng.range(3, 29), rx = rng.range(1.6, 3.2), ry = rng.range(1.1, 2.2), col = shade(base, rng.range(1.15, 1.45)), rot = rng.range(-0.5, 0.5); wrap((dx, dy) => pebble(g, x + dx, y + dy, rx, ry, col, rot), x, y, 4); }
      if (v % 2 === 0 || t.deco === 'jungle') {   // korzeń
        const x = rng.range(6, 26), y = rng.range(4, 18);
        wrap((dx, dy) => inkLine(g, () => { g.beginPath(); g.moveTo(x + dx, y + dy - 5); g.bezierCurveTo(x + dx + 5, y + dy, x + dx - 4, y + dy + 4, x + dx + 2, y + dy + 11); }, 0.7, shade(base, 0.84)), x, y, 12);
      }
      if (t.deco === 'jungle') for (let i = 0; i < 2; i++) { const x = rng.range(3, 29), y = rng.range(4, 28); wrap((dx, dy) => { g.fillStyle = 'rgba(60,150,80,0.35)'; g.beginPath(); g.ellipse(x + dx, y + dy, 3.2, 1.8, rng.range(-0.4, 0.4), 0, TAU); g.fill(); }, x, y, 4); }
      break;
    }
    case 'ocean': {
      for (let i = 0; i < 4; i++) { const x = rng.range(2, 30), y = rng.range(3, 29), rx = rng.range(2, 3.8), ry = rng.range(1.5, 2.6), col = mix(base, '#4a86a8', rng.range(0.2, 0.5)); wrap((dx, dy) => pebble(g, x + dx, y + dy, rx, ry, col), x, y, 5); }
      if (v !== 3) { const x = rng.range(6, 26), y = rng.range(8, 24); g.strokeStyle = 'rgba(220,245,255,0.45)'; g.lineWidth = 0.6; g.beginPath(); for (let a = 0; a < 9; a += 0.3) { const r = 0.4 + a * 0.28; const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r; if (a === 0) g.moveTo(px, py); else g.lineTo(px, py); } g.stroke(); }
      for (let i = 0; i < 3; i++) { const x = rng.range(3, 29), y = rng.range(3, 29), r = rng.range(0.6, 1.3); g.strokeStyle = 'rgba(200,240,255,0.4)'; g.lineWidth = 0.4; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); }
      break;
    }
    case 'mountain': {
      for (let k = 0; k < 4; k++) {
        const y0 = 3 + k * 8; g.fillStyle = k % 2 ? 'rgba(255,240,210,0.10)' : 'rgba(80,45,25,0.12)';
        g.beginPath(); g.moveTo(0, y0); for (let x = 0; x <= TILE; x += 2) g.lineTo(x, y0 + Math.sin((x / TILE) * TAU + k * 1.7) * 1.4); g.lineTo(TILE, y0 + 4); for (let x = TILE; x >= 0; x -= 2) g.lineTo(x, y0 + 4 + Math.sin((x / TILE) * TAU + k * 1.7) * 1.4); g.closePath(); g.fill();
      }
      if (v === 1 || v === 3) {    // kryształki skamienienia (akcent świata)
        const x = rng.range(8, 24), y = rng.range(10, 24);
        for (let k = 0; k < 3; k++) { const a = -Math.PI / 2 + (k - 1) * 0.5, h = 3.6 - Math.abs(k - 1) * 1.2; g.save(); g.translate(x + (k - 1) * 1.6, y); g.rotate(a + Math.PI / 2); g.fillStyle = shade(t.accent, 0.7); g.beginPath(); g.moveTo(-1, 0); g.lineTo(0, -h); g.lineTo(1, 0); g.closePath(); g.fill(); g.fillStyle = shade(t.accent, 1.3); g.beginPath(); g.moveTo(-0.3, -0.2); g.lineTo(0, -h + 0.5); g.lineTo(0.35, -0.2); g.closePath(); g.fill(); g.restore(); }
      } else { const x = rng.range(6, 26), y = rng.range(6, 20); g.strokeStyle = 'rgba(50,28,16,0.4)'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 2.5, y + 4); g.lineTo(x - 0.5, y + 8); g.moveTo(x + 2.5, y + 4); g.lineTo(x + 5, y + 5.5); g.stroke(); }
      break;
    }
    case 'scrap': paintScrap(g, rng, v); break;
    case 'factory': paintFactory(g, t, rng, v); break;
    case 'plant': paintPlant(g, rng, v); break;
  }
  if (t.deco === 'city') {
    // cegła: rzędy 8 px, przesunięte o pół cegły
    for (let row = 0; row < 4; row++) {
      const y = row * 8, off = row % 2 ? 8 : 0;
      for (let x = -16 + off; x < TILE; x += 16) {
        const col = shade(base, rng.range(0.92, 1.14));
        g.fillStyle = col; g.fillRect(x + 0.6, y + 0.6, 14.8, 6.8);
        g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + 0.6, y + 0.6, 14.8, 1);
      }
    }
    if (v === 2) { g.fillStyle = 'rgba(255,229,138,0.35)'; g.fillRect(11, 17, 6, 3.5); g.fillStyle = 'rgba(255,229,138,0.7)'; g.fillRect(12, 18, 4, 1.5); }
  }
  if (t.deco === 'horns') {
    // bazalt: kanciaste okruchy + żarzące się żyłki
    for (let i = 0; i < 4; i++) {
      const x = rng.range(3, 29), y = rng.range(3, 29), r = rng.range(2.2, 3.6), col = shade(base, rng.range(1.2, 1.5)), rot = rng.range(0, TAU);
      wrap((dx, dy) => { g.save(); g.translate(x + dx, y + dy); g.rotate(rot); g.fillStyle = shade(col, 0.6); g.beginPath(); g.moveTo(-r, 0.6); g.lineTo(-r * 0.2, -r * 0.8); g.lineTo(r, -0.2); g.lineTo(r * 0.3, r * 0.75); g.closePath(); g.fill(); g.fillStyle = col; g.beginPath(); g.moveTo(-r, 0.2); g.lineTo(-r * 0.2, -r * 0.9); g.lineTo(r * 0.9, -0.4); g.lineTo(r * 0.1, r * 0.4); g.closePath(); g.fill(); g.restore(); }, x, y, 4);
    }
    if (v !== 1) { const x = rng.range(5, 27); g.strokeStyle = shade(t.accent, 0.85); g.globalAlpha = 0.7; g.lineWidth = 0.7; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 3, 9); g.lineTo(x - 2, 17); g.lineTo(x + 1, TILE); g.stroke(); g.strokeStyle = '#ffb0c4'; g.lineWidth = 0.25; g.stroke(); g.globalAlpha = 1; }
  }
}

// --------------------------------------------------------------------------- blachy: Złomowisko (W2) i Fermentownia (W7)
/** układy płyt w kaflu 32×32 (x, y, w, h) — różne podziały, więc szwy nie tworzą regularnej siatki */
const PLATE_LAYOUTS: [number, number, number, number][][] = [
  [[0, 0, 32, 32]],
  [[0, 0, 32, 13], [0, 13, 19, 19], [19, 13, 13, 19]],
  [[0, 0, 12, 32], [12, 0, 20, 20], [12, 20, 20, 12]],
  [[0, 0, 21, 12], [21, 0, 11, 12], [0, 12, 32, 20]],
];
/** płyta z fazą (cel): jasna krawędź góra/lewo, ciemna dół/prawo, ciemna szczelina wokół */
function plateRect(g: G, x: number, y: number, w: number, h: number, col: string, r = 1.4): void {
  const X = x + 0.55, Y = y + 0.55, W = w - 1.1, H = h - 1.1;
  g.fillStyle = 'rgba(20,10,30,0.5)'; g.fillRect(x, y, w, h);                                   // szczelina
  g.fillStyle = vgrad(g, Y, Y + H, shade(col, 1.1), col, shade(col, 0.86)); g.beginPath(); g.roundRect(X, Y, W, H, r); g.fill();
  g.save(); g.beginPath(); g.roundRect(X, Y, W, H, r); g.clip();
  g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(X, Y, W, 0.9); g.fillRect(X, Y, 0.9, H);
  g.fillStyle = 'rgba(20,10,30,0.24)'; g.fillRect(X, Y + H - 1, W, 1); g.fillRect(X + W - 1, Y, 1, H);
  g.restore();
}
/** Złomowisko: łaty z blach w różnych kolorach, wgniecenia, rdza spływająca od nitów, spawy i rysy */
function paintScrap(g: G, rng: Rng, v: number): void {
  const PAL = ['#7c7472', '#8a6650', '#66727e', '#737a60', '#857a70', '#6e6668'];
  for (const [x, y, w, h] of PLATE_LAYOUTS[v & 3]) {
    const col = shade(mix('#787070', PAL[rng.int(0, PAL.length - 1)], 0.55), rng.range(0.93, 1.06));   // łaty różne, ale w jednej tonacji
    plateRect(g, x, y, w, h, col, 1);
    g.save(); g.beginPath(); g.rect(x + 0.6, y + 0.6, w - 1.2, h - 1.2); g.clip();
    // wgniecenie: miękki cień + jasny brzeg od światła z góry
    if (w * h >= 200 && rng.chance(0.7)) {
      const dx = x + rng.range(w * 0.3, w * 0.7), dy = y + rng.range(h * 0.3, h * 0.7), rx = rng.range(2.5, Math.min(6, w * 0.3)), ry = rx * rng.range(0.5, 0.8);
      const dg = g.createRadialGradient(dx, dy - ry * 0.3, 0, dx, dy, rx); dg.addColorStop(0, 'rgba(20,10,30,0.16)'); dg.addColorStop(1, 'rgba(20,10,30,0)');
      g.fillStyle = dg; g.beginPath(); g.ellipse(dx, dy, rx, ry, 0, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.14)'; g.lineWidth = 0.4; g.beginPath(); g.ellipse(dx, dy, rx * 0.85, ry * 0.85, 0, 0.3, Math.PI - 0.3); g.stroke();
    }
    // rysy
    g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 0.35;
    for (let i = 0, n = rng.int(1, 3); i < n; i++) { const sx = x + rng.range(1, w - 1), sy = y + rng.range(1, h - 1), a = rng.range(-0.6, 0.6), l = rng.range(2, 6); g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + Math.cos(a) * l, sy + Math.sin(a) * l); g.stroke(); }
    // nity wzdłuż górnej krawędzi (nie w każdym rogu) + zacieki rdzy
    const nr = Math.max(1, Math.floor((w - 4) / 7));
    for (let i = 0; i < nr; i++) {
      const rx = x + 3 + (i * (w - 6)) / Math.max(1, nr - 1 || 1), ry = y + 2.6;
      if (nr > 1 && rng.chance(0.2)) continue;                                                       // brakujący nit
      if (rng.chance(0.45)) { const len = rng.range(3, Math.min(10, h - 4)); const rg = g.createLinearGradient(0, ry, 0, ry + len); rg.addColorStop(0, 'rgba(165,78,30,0.55)'); rg.addColorStop(1, 'rgba(165,78,30,0)'); g.fillStyle = rg; g.beginPath(); g.moveTo(rx - 0.9, ry); g.quadraticCurveTo(rx - 0.3, ry + len * 0.6, rx, ry + len); g.quadraticCurveTo(rx + 0.4, ry + len * 0.6, rx + 0.9, ry); g.closePath(); g.fill(); }
      rivet(g, rx, ry, col, 0.7);
    }
    // plama rdzy przy krawędzi
    if (rng.chance(0.4)) { const px = x + rng.range(1, w - 1), py = y + h - rng.range(1, 3); const rg = g.createRadialGradient(px, py, 0, px, py, 4); rg.addColorStop(0, 'rgba(150,70,28,0.45)'); rg.addColorStop(1, 'rgba(150,70,28,0)'); g.fillStyle = rg; g.fillRect(px - 4, py - 4, 8, 8); }
    g.restore();
  }
  // spaw na jednym ze szwów (wariant 1/3): koraliki ściegu
  if (v === 1 || v === 3) {
    const y = v === 1 ? 13 : 12; g.fillStyle = '#9a928a';
    for (let x = 1; x < 31; x += 1.6) { g.beginPath(); g.ellipse(x, y + Math.sin(x * 1.7) * 0.2, 0.95, 0.65, 0.4, 0, TAU); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,0.3)'; for (let x = 1; x < 31; x += 1.6) g.fillRect(x - 0.4, y - 0.5, 0.6, 0.3);
  }
}
/** Fermentownia: duże panele maszynowe — kratki wentylacyjne, kontrolki, pasy ostrzegawcze, rzadko świecący obwód */
function paintFactory(g: G, t: WorldTheme, rng: Rng, v: number): void {
  const base = '#4a5e6a';
  PLATE_LAYOUTS[[0, 2, 3, 1][v & 3]].forEach(([x, y, w, h], i) => {
    const col = shade(base, rng.range(0.88, 1.1));
    plateRect(g, x, y, w, h, col, 1.8);
    for (const [bx, by] of [[x + 2.4, y + 2.4], [x + w - 2.4, y + 2.4], [x + 2.4, y + h - 2.4], [x + w - 2.4, y + h - 2.4]]) {   // śruby z nacięciem
      rivet(g, bx, by, col, 0.75); g.strokeStyle = 'rgba(20,10,30,0.55)'; g.lineWidth = 0.3; g.beginPath(); g.moveTo(bx - 0.5, by - 0.2); g.lineTo(bx + 0.5, by + 0.2); g.stroke();
    }
    const kind = rng.chance(0.45) ? (v + i) % 4 : -1;                                               // detal tylko na części paneli
    if (kind === 0 && w >= 12 && h >= 10) {                                                          // kratka wentylacyjna
      const vw = Math.min(16, w - 8), vx = x + (w - vw) / 2, vy = y + h / 2 - 4;
      g.fillStyle = shade(col, 0.7); g.beginPath(); g.roundRect(vx, vy, vw, 8, 1.2); g.fill();
      for (let k = 0; k < 4; k++) { g.fillStyle = 'rgba(10,8,20,0.65)'; g.beginPath(); g.roundRect(vx + 1.2, vy + 1 + k * 1.75, vw - 2.4, 1, 0.5); g.fill(); g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(vx + 1.2, vy + 2 + k * 1.75, vw - 2.4, 0.35); }
    } else if (kind === 1 && w >= 10) {                                                              // kontrolki
      const lx = x + w - 6, ly = y + 6;
      for (const [k, c] of [['0', '#7fe8c8'], ['1', t.accent]] as [string, string][]) { const cx = lx - Number(k) * 3; g.fillStyle = INK; g.beginPath(); g.arc(cx, ly, 1.15, 0, TAU); g.fill(); g.fillStyle = c; g.beginPath(); g.arc(cx, ly, 0.8, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,0.7)'; g.beginPath(); g.arc(cx - 0.25, ly - 0.25, 0.25, 0, TAU); g.fill(); }
    } else if (kind === 2 && h >= 10 && w >= 14) {                                                   // pas ostrzegawczy u dołu panelu
      const by = y + h - 4.6; g.save(); g.beginPath(); g.rect(x + 1.6, by, w - 3.2, 2.4); g.clip();
      g.fillStyle = '#34363c'; g.fillRect(x, by, w, 2.4); g.fillStyle = '#b8963a'; for (let sx = x - 3; sx < x + w + 3; sx += 3) { g.beginPath(); g.moveTo(sx, by + 2.4); g.lineTo(sx + 1.5, by + 2.4); g.lineTo(sx + 3, by); g.lineTo(sx + 1.5, by); g.closePath(); g.fill(); }
      g.restore();
    } else if (kind === 3 && w >= 14) {                                                              // tabliczka znamionowa
      const px = x + 4, py = y + 4; g.fillStyle = '#9aaab2'; g.beginPath(); g.roundRect(px, py, 7, 3.6, 0.6); g.fill(); g.fillStyle = 'rgba(20,10,30,0.45)'; g.fillRect(px + 1, py + 1, 5, 0.4); g.fillRect(px + 1, py + 2.2, 3.5, 0.4);
    }
    // szczotkowany połysk
    g.save(); g.beginPath(); g.rect(x + 0.6, y + 0.6, w - 1.2, h - 1.2); g.clip(); g.fillStyle = 'rgba(255,255,255,0.06)'; g.beginPath(); g.moveTo(x + w * 0.2, y); g.lineTo(x + w * 0.45, y); g.lineTo(x + w * 0.2, y + h); g.lineTo(x - w * 0.05, y + h); g.closePath(); g.fill(); g.restore();
  });
  // rura biegnąca w poprzek (wariant 2) — z kołnierzami na końcach kafla, więc łączy się z sąsiadem
  if (v === 2) {
    inkLine(g, () => { g.beginPath(); g.moveTo(-1, 25); g.lineTo(TILE + 1, 25); }, 2.6, '#7c8c96', '#c6d2d8');
    for (const fx of [1.2, TILE - 1.2]) { g.fillStyle = INK; g.beginPath(); g.roundRect(fx - 1.3, 21.6, 2.6, 6.8, 0.6); g.fill(); g.fillStyle = '#93a3ac'; g.beginPath(); g.roundRect(fx - 0.9, 22, 1.8, 6, 0.5); g.fill(); }
  }
  // świecący obwód tylko w wariancie 1
  if (v === 1) { g.strokeStyle = 'rgba(127,232,223,0.6)'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(14, 4); g.lineTo(14, 9); g.lineTo(19, 9); g.stroke(); g.fillStyle = '#bff8f2'; g.beginPath(); g.arc(19, 9, 0.8, 0, TAU); g.fill(); }
}

/** Prądowo: betonowe płyty elektrowni — otwory po ściągach, zacieki, rysy (żółty akcent zostaje na krawędzi czapy) */
function paintPlant(g: G, rng: Rng, v: number): void {
  PLATE_LAYOUTS[[3, 0, 1, 2][v & 3]].forEach(([x, y, w, h]) => {
    const col = shade('#6a6772', rng.range(0.94, 1.06));
    plateRect(g, x, y, w, h, col, 0.8);
    g.save(); g.beginPath(); g.rect(x + 0.6, y + 0.6, w - 1.2, h - 1.2); g.clip();
    // otwory po ściągach szalunku (regularne, jak w prawdziwym betonie)
    for (const fx of [0.25, 0.75]) for (const fy of [0.3, 0.7]) if (w >= 12 && h >= 10) { const hx = x + w * fx, hy = y + h * fy; g.fillStyle = 'rgba(20,10,30,0.35)'; g.beginPath(); g.arc(hx, hy, 0.75, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,0.12)'; g.beginPath(); g.arc(hx + 0.2, hy + 0.3, 0.5, 0, Math.PI); g.fill(); }
    // zaciek spod górnej krawędzi
    if (rng.chance(0.5)) { const sx = x + rng.range(2, w - 2), len = rng.range(4, h - 2); const zg = g.createLinearGradient(0, y, 0, y + len); zg.addColorStop(0, 'rgba(30,24,40,0.22)'); zg.addColorStop(1, 'rgba(30,24,40,0)'); g.fillStyle = zg; g.fillRect(sx - 1.2, y, 2.4, len); }
    // rysa włoskowata
    if (rng.chance(0.35)) { let cx = x + rng.range(2, w - 2), cy = y + 1; g.strokeStyle = 'rgba(20,10,30,0.3)'; g.lineWidth = 0.35; g.beginPath(); g.moveTo(cx, cy); for (let k = 0; k < 4; k++) { cx += rng.range(-1.5, 1.5); cy += rng.range(1.5, 3); g.lineTo(cx, cy); } g.stroke(); }
    g.restore();
  });
}

// --------------------------------------------------------------------------- czapa (powierzchnia) i spód
/** dolna krawędź czapy: część wspólna dla wszystkich wariantów + część wariantu zerująca się na brzegach (łączenie bez szwów) */
function capEdge(S: TerrainStyle, x: number, v: number): number {
  const depth = S.cap === 'grass' ? 9.5 : S.cap === 'moss' ? 10 : S.cap === 'algae' ? 8.5 : S.cap === 'sand' ? 5.5 : S.cap === 'obsidian' ? 5 : S.cap === 'roof' ? 6 : 6.5;
  if (!S.organic && S.cap !== 'roof') return depth;
  if (S.cap === 'roof') return depth + Math.abs(Math.sin((x / 8) * Math.PI)) * 1.6;              // łuski dachówek
  const scallop = Math.abs(Math.sin((x / TILE) * Math.PI * 4)) * 1.4;                            // zaokrąglone „języki” trawy/mchu
  return depth + scallop + Math.sin((x / TILE) * Math.PI) * Math.sin((x / TILE) * TAU * 2 + v * 1.9) * 1.2;
}

function paintCap(g: G, t: WorldTheme, S: TerrainStyle, rng: Rng, v: number, L: boolean, R: boolean): void {
  const col = S.capCol, hi = shade(col, 1.32), lo = shade(col, 0.68);
  const x0 = L ? -1.6 : 0, x1 = R ? TILE + 1.6 : TILE;
  g.save();
  if (!L || !R) { g.beginPath(); g.rect(L ? -M : 0, -M, (R ? TILE + M : TILE) - (L ? -M : 0), TILE + M); g.clip(); }
  // kształt czapy
  const shape = () => {
    g.beginPath();
    g.moveTo(x0, L ? 2.4 : 0);
    if (L) g.quadraticCurveTo(x0, 0, x0 + 2.4, 0);
    g.lineTo(R ? x1 - 2.4 : x1, 0);
    if (R) g.quadraticCurveTo(x1, 0, x1, 2.4);
    const steps = 32;
    for (let i = steps; i >= 0; i--) {
      const x = (i / steps) * TILE; const xx = Math.min(x1 - (R ? 0.6 : 0), Math.max(x0 + (L ? 0.6 : 0), x));
      g.lineTo(xx, capEdge(S, x, v) + (L && x < 3 ? (3 - x) * 0.6 : 0) + (R && x > TILE - 3 ? (x - TILE + 3) * 0.6 : 0));
    }
    g.closePath();
  };
  // cień rzucany przez czapę na korpus (ambient occlusion, twarda krawędź cel)
  g.save(); g.translate(0, 1.6); shape(); g.fillStyle = 'rgba(20,10,30,0.28)'; g.fill(); g.restore();
  shape();
  g.fillStyle = vgrad(g, 0, S.organic ? 12 : 9, hi, col, col, lo); g.fill();
  // pas cienia na dole czapy (twardy)
  g.save(); shape(); g.clip(); g.fillStyle = 'rgba(20,10,30,0.18)'; g.beginPath(); for (let x = 0; x <= TILE; x += 2) g.lineTo(x, capEdge(S, x, v) - 1.8); g.lineTo(TILE + 2, TILE); g.lineTo(-2, TILE); g.closePath(); g.fill();
  // detale wewnątrz czapy
  switch (S.cap) {
    case 'plate': {
      g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(-2, 3.4, TILE + 4, 0.6);
      if (v !== 1) { g.beginPath(); g.rect(9, 1.6, 14, 3.4); g.clip(); for (let x = 5; x < 28; x += 4.4) { g.fillStyle = '#f2cf2e'; g.beginPath(); g.moveTo(x, 5); g.lineTo(x + 2.2, 5); g.lineTo(x + 4.4, 1.6); g.lineTo(x + 2.2, 1.6); g.closePath(); g.fill(); } }
      break;
    }
    case 'concrete': { g.fillStyle = 'rgba(20,10,30,0.25)'; g.fillRect(15.6, 0, 0.8, 7); g.fillStyle = '#e8c040'; g.fillRect(2, 2.6, 6, 1.2); g.fillRect(24, 2.6, 6, 1.2); break; }
    case 'grating': {
      g.fillStyle = 'rgba(20,10,30,0.35)'; for (let x = 1.5; x < TILE; x += 4) g.fillRect(x, 1.8, 2, 3);
      g.fillStyle = shade(S.accent, 1.2); g.globalAlpha = 0.7; g.fillRect(-2, 5.4, TILE + 4, 0.6); g.globalAlpha = 1;
      break;
    }
    case 'roof': { g.strokeStyle = 'rgba(20,10,30,0.35)'; g.lineWidth = 0.5; for (let x = 0; x <= TILE; x += 8) { g.beginPath(); g.arc(x + 4, 1.2, 4, 0.15, Math.PI - 0.15); g.stroke(); } g.fillStyle = S.accent; g.globalAlpha = 0.9; g.fillRect(-2, 0.9, TILE + 4, 0.7); g.globalAlpha = 1; break; }
    case 'sand': { for (let i = 0; i < 10; i++) { g.fillStyle = rng.chance(0.5) ? 'rgba(255,255,240,0.45)' : 'rgba(120,80,40,0.3)'; g.beginPath(); g.arc(rng.range(1, 31), rng.range(1.5, 4.5), rng.range(0.25, 0.55), 0, TAU); g.fill(); } break; }
    case 'obsidian': { g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 0.5; g.beginPath(); g.moveTo(4, 1.6); g.lineTo(9, 3.6); g.moveTo(20, 1.4); g.lineTo(26, 3.2); g.stroke(); break; }
    case 'grass': case 'moss': case 'algae': { g.fillStyle = 'rgba(255,255,255,0.12)'; for (let i = 0; i < 5; i++) { g.beginPath(); g.ellipse(rng.range(2, 30), rng.range(2, 4.5), rng.range(1.2, 2.4), 0.5, 0, 0, TAU); g.fill(); } break; }
  }
  g.restore();
  // kontur: krawędź górna (sylwetka) mocniej, dolna krawędź czapy delikatniej
  shape(); g.strokeStyle = INK; g.lineWidth = 0.55; g.globalAlpha = 0.65; g.stroke(); g.globalAlpha = 1;
  g.beginPath(); g.moveTo(L ? x0 : 0, L ? 2.4 : 0); if (L) g.quadraticCurveTo(x0, 0, x0 + 2.4, 0); g.lineTo(R ? x1 - 2.4 : x1, 0); if (R) g.quadraticCurveTo(x1, 0, x1, 2.4);
  g.strokeStyle = INK; g.lineWidth = 1.15; g.stroke();
  // highlight górnej krawędzi — platforma odcina się od tła
  g.strokeStyle = shade(col, 1.55); g.globalAlpha = 0.85; g.lineWidth = 0.7; g.beginPath(); g.moveTo(L ? x0 + 2 : 0, 1.05); g.lineTo(R ? x1 - 2 : TILE, 1.05); g.stroke(); g.globalAlpha = 1;
  // elementy ponad krawędzią (źdźbła, liście, kolce)
  if (S.cap === 'grass' || S.cap === 'moss' || S.cap === 'algae') {
    const n = S.cap === 'moss' ? 8 : S.cap === 'algae' ? 5 : 13;
    // tylny rząd ciemniejszych źdźbeł — gęstsza, „pełniejsza” trawa
    if (S.cap === 'grass') for (let i = 0; i < 9; i++) {
      const x = 2 + (i + rng.range(0.1, 0.9)) * ((TILE - 4) / 9), h = rng.range(2.2, 4);
      if ((!L && x < 2) || (!R && x > TILE - 2)) continue;
      g.fillStyle = shade(col, 0.78); g.beginPath(); g.moveTo(x - 1.5, 0.8); g.quadraticCurveTo(x, -h * 0.6, x + rng.range(-0.8, 0.8), -h); g.quadraticCurveTo(x + 0.3, -h * 0.4, x + 1.5, 0.8); g.closePath(); g.fill();
    }
    for (let i = 0; i < n; i++) {
      const x = 1 + (i + rng.range(0.1, 0.9)) * ((TILE - 2) / n); const h = rng.range(2.6, S.cap === 'algae' ? 6 : 5.6), lean = rng.range(-1.4, 1.4);
      if ((!L && x < 1.5) || (!R && x > TILE - 1.5)) continue;
      const bcol = S.cap === 'algae' ? (rng.chance(0.3) ? '#ff8aa0' : shade(col, 1.15)) : shade(col, rng.range(0.95, 1.3));
      g.fillStyle = bcol; g.strokeStyle = INK; g.lineWidth = 0.4;
      g.beginPath(); g.moveTo(x - 1.4, 0.6); g.quadraticCurveTo(x + lean * 0.3, -h * 0.5, x + lean, -h); g.quadraticCurveTo(x + 0.25, -h * 0.45, x + 1.4, 0.6); g.closePath(); g.fill(); g.globalAlpha = 0.55; g.stroke(); g.globalAlpha = 1;
    }
    if (S.cap === 'grass' && v === 1) for (const [fx, fc] of [[10, t.accent], [21, '#ffffff']] as [number, string][]) {
      g.strokeStyle = '#3a6a30'; g.lineWidth = 0.5; g.beginPath(); g.moveTo(fx, 0.5); g.lineTo(fx, -3.4); g.stroke();
      g.fillStyle = INK; g.beginPath(); g.arc(fx, -4, 1.55, 0, TAU); g.fill();
      g.fillStyle = fc; g.beginPath(); g.arc(fx, -4, 1.2, 0, TAU); g.fill(); g.fillStyle = '#ffe27a'; g.beginPath(); g.arc(fx, -4, 0.45, 0, TAU); g.fill();
    }
    if (S.cap === 'moss' && (L || R)) {     // zwisające liście na krawędzi
      for (const sx of [L ? x0 + 0.5 : NaN, R ? x1 - 0.5 : NaN]) if (!Number.isNaN(sx)) { g.fillStyle = shade(col, 0.9); g.strokeStyle = INK; g.lineWidth = 0.45; g.beginPath(); g.ellipse(sx, 9.5, 1.4, 3.4, sx < 16 ? 0.3 : -0.3, 0, TAU); g.fill(); g.stroke(); }
    }
  }
  if (S.cap === 'obsidian') {               // drobne rogi i żarząca się krawędź
    g.fillStyle = shade(t.accent, 1.1); g.globalAlpha = 0.85; g.fillRect(L ? x0 + 1.5 : 0, 0.15, (R ? x1 - 1.5 : TILE) - (L ? x0 + 1.5 : 0), 0.55); g.globalAlpha = 1;
    if (v === 2) for (const hx of [9, 23]) { g.fillStyle = '#e8dcc8'; g.strokeStyle = INK; g.lineWidth = 0.45; g.beginPath(); g.moveTo(hx - 1.2, 0.4); g.quadraticCurveTo(hx - 0.5, -2.2, hx + 1.4, -3.8); g.quadraticCurveTo(hx + 0.4, -1.6, hx + 1.1, 0.4); g.closePath(); g.fill(); g.stroke(); }
  }
  g.restore();
}

function paintUnder(g: G, S: TerrainStyle, rng: Rng, L: boolean, R: boolean): void {
  switch (S.under) {
    case 'roots': for (let i = 0; i < 2; i++) { const x = rng.range(6, 26), h = rng.range(2.5, 5); inkLine(g, () => { g.beginPath(); g.moveTo(x, 31); g.quadraticCurveTo(x + 1.5, 32 + h * 0.5, x - 0.5, 32 + h); }, 0.7, shade(S.body, 0.8)); } break;
    case 'vines': for (let i = 0; i < 2; i++) {
      const x = rng.range(5, 27), h = rng.range(4, 7.5);
      inkLine(g, () => { g.beginPath(); g.moveTo(x, 30); g.bezierCurveTo(x + 2, 32 + h * 0.3, x - 2, 32 + h * 0.7, x + 0.5, 32 + h); }, 0.8, '#3f8f4e');
      g.fillStyle = '#4db868'; g.strokeStyle = INK; g.lineWidth = 0.4; g.beginPath(); g.ellipse(x + 1.2, 32 + h * 0.55, 1.6, 0.9, 0.5, 0, TAU); g.fill(); g.stroke();
    } break;
    case 'drips': for (let i = 0; i < 2; i++) { const x = rng.range(5, 27), h = rng.range(1.5, 3); g.fillStyle = 'rgba(190,240,255,0.8)'; g.strokeStyle = INK; g.lineWidth = 0.4; g.beginPath(); g.moveTo(x - 1, 31.5); g.quadraticCurveTo(x, 32 + h * 2, x + 1, 31.5); g.closePath(); g.fill(); g.globalAlpha = 0.5; g.stroke(); g.globalAlpha = 1; } break;
    case 'stalactites': for (let i = 0; i < 2; i++) { const x = rng.range(5, 27), h = rng.range(2.5, 5); g.fillStyle = shade(S.body, 0.85); g.strokeStyle = INK; g.lineWidth = 0.5; g.beginPath(); g.moveTo(x - 2, 31.6); g.lineTo(x + 0.3, 32 + h); g.lineTo(x + 2, 31.6); g.closePath(); g.fill(); g.stroke(); } break;
    case 'glow': { const x = rng.range(8, 24); g.fillStyle = 'rgba(219,66,105,0.75)'; g.beginPath(); g.ellipse(x, 33, 1, 1.8, 0, 0, TAU); g.fill(); break; }
    case 'lip': { g.fillStyle = shade(S.body, 0.55); g.fillRect(L ? 2 : 0, 31.2, (R ? 30 : 32) - (L ? 2 : 0), 1.6); for (const x of [8, 24]) rivet(g, x, 29.4, S.body, 0.7); break; }
  }
}

// --------------------------------------------------------------------------- korpus kafla (maska odsłoniętych boków)
const MT = 1, MR = 2, MB = 4, ML = 8;
function bodyPath(g: G, m: number, r: number): void {
  const tl = m & MT && m & ML ? r : 0, tr = m & MT && m & MR ? r : 0, br = m & MB && m & MR ? r : 0, bl = m & MB && m & ML ? r : 0;
  g.beginPath(); g.roundRect(0, 0, TILE, TILE, [tl, tr, br, bl]);
}
/** kontur tylko na odsłoniętych krawędziach (sąsiednie kafle łączą się bez linii) */
function outlinePath(g: G, m: number, r: number): void {
  const t = m & MT, ri = m & MR, b = m & MB, l = m & ML;
  g.beginPath();
  if (t) { g.moveTo(l ? r : 0, 0); g.lineTo(ri ? TILE - r : TILE, 0); if (ri) g.arcTo(TILE, 0, TILE, r, r); }
  if (ri) { if (!t) g.moveTo(TILE, 0); g.lineTo(TILE, b ? TILE - r : TILE); if (b) g.arcTo(TILE, TILE, TILE - r, TILE, r); }
  if (b) { if (!ri) g.moveTo(TILE, TILE); g.lineTo(l ? r : 0, TILE); if (l) g.arcTo(0, TILE, 0, TILE - r, r); }
  if (l) { if (!b) g.moveTo(0, TILE); g.lineTo(0, t ? r : 0); if (t) g.arcTo(0, 0, r, 0, r); }
}

interface WorldPieces {
  style: TerrainStyle; fill: Img[]; body: Map<number, Img>; slope: Map<string, Img>; oneway: Img[]; ladder: Img; rope: Img; grate: Img;
  crack: Img; crackSmall: Img; ice: Img; oil: Img; sand: Img; plat: Img[];
}
const piecesCache = new Map<number, WorldPieces>();

function makeFill(t: WorldTheme, S: TerrainStyle, v: number): Img {
  const { c, g } = canvasFor(TILE, TILE);
  paintFill(g, t, S, new Rng(`fill3:${t.id}:${v}`), v);
  return c;
}

function makeBody(world: number, P: WorldPieces, m: number, v: number): Img {
  const t = WORLDS[world] ?? WORLDS[1]; const S = P.style;
  const { c, g } = canvasFor(PW, PW, M, M);
  const r = S.radius;
  const rng = new Rng(`body3:${world}:${m}:${v}`);
  g.save(); bodyPath(g, m, r); g.clip();
  g.drawImage(P.fill[v], 0, 0, TILE, TILE);
  // twarde pasy światła (lewa-góra) i cienia (prawa, dół)
  if (m & ML) { g.fillStyle = 'rgba(255,255,255,0.09)'; g.fillRect(0, 0, 2.4, TILE); }
  if (m & MR) { g.fillStyle = 'rgba(20,10,30,0.22)'; g.fillRect(TILE - 3, 0, 3, TILE); }
  if (m & MB) { g.fillStyle = 'rgba(20,10,30,0.30)'; g.fillRect(0, TILE - 4, TILE, 4); g.fillStyle = 'rgba(20,10,30,0.18)'; g.fillRect(0, TILE - 7, TILE, 3); }
  g.restore();
  outlinePath(g, m, r); g.strokeStyle = INK; g.lineWidth = 1.15; g.stroke();
  if (m & MB) paintUnder(g, S, rng, !!(m & ML), !!(m & MR));
  if (m & MT) paintCap(g, t, S, rng, v, !!(m & ML), !!(m & MR));
  return c;
}

/** stok: faktura przycięta do profilu + czapa wzdłuż powierzchni */
function makeSlope(world: number, P: WorldPieces, tt: number, v: number, exposedSide: boolean): Img {
  const t = WORLDS[world] ?? WORLDS[1]; const S = P.style;
  const { c, g } = canvasFor(PW, PW, M, M);
  const ya = TILE - slopeH(tt, 0), yb = TILE - slopeH(tt, TILE);
  g.save(); g.beginPath(); g.moveTo(0, TILE); g.lineTo(0, ya); g.lineTo(TILE, yb); g.lineTo(TILE, TILE); g.closePath(); g.clip();
  g.drawImage(P.fill[v], 0, 0, TILE, TILE);
  g.restore();
  const col = S.capCol, ang = Math.atan2(yb - ya, TILE);
  const depth = S.cap === 'sand' ? 5.5 : S.cap === 'obsidian' ? 5 : S.cap === 'grass' ? 9.5 : S.cap === 'moss' ? 10 : S.cap === 'algae' ? 8.5 : 7;
  const surf = (x: number) => ya + ((yb - ya) * x) / TILE;
  // czapa wzdłuż stoku
  // czapa może zejść poniżej kafla (do litego kafla pod stokiem) — inaczej w narożu powstaje „schodek”
  g.save(); g.beginPath(); g.rect(0, -M, TILE, TILE + 2 * M); g.clip();
  const shape = () => { g.beginPath(); g.moveTo(-0.5, surf(-0.5)); g.lineTo(TILE + 0.5, surf(TILE + 0.5)); for (let i = 0; i <= 17; i++) { const x = TILE + 0.5 - i * ((TILE + 1) / 17); g.lineTo(x, surf(x) + depth / Math.cos(ang) + (S.organic ? Math.abs(Math.sin((x / TILE) * Math.PI * 4)) * 1.2 : 0)); } g.closePath(); };
  g.save(); g.translate(0, 1.6); shape(); g.fillStyle = 'rgba(20,10,30,0.26)'; g.fill(); g.restore();
  { // gradient prostopadły do stoku — niezmienny wzdłuż powierzchni, więc sąsiednie kafle stoku łączą się bez szwu
    const mx = TILE / 2, my = surf(mx), nx = -Math.sin(ang), ny = Math.cos(ang);
    const gr = g.createLinearGradient(mx, my, mx + nx * (depth + 1), my + ny * (depth + 1));
    gr.addColorStop(0, shade(col, 1.3)); gr.addColorStop(0.5, col); gr.addColorStop(1, shade(col, 0.72));
    shape(); g.fillStyle = gr; g.fill();
  }
  shape(); g.strokeStyle = INK; g.lineWidth = 0.55; g.globalAlpha = 0.6; g.stroke(); g.globalAlpha = 1;
  if (S.cap === 'grass' || S.cap === 'moss' || S.cap === 'algae') {
    // źdźbła jak na płaskim terenie: tylny ciemniejszy rząd + przedni z konturem
    const rng = new Rng(`slope4:${world}:${tt}:${v}`);
    const blade = (x: number, h: number, wdt: number, lean: number, fill: string, stroke: boolean): void => {
      const y = surf(x); g.fillStyle = fill; g.beginPath(); g.moveTo(x - wdt, y + 0.8); g.quadraticCurveTo(x + lean * 0.3, y - h * 0.5, x + lean, y - h); g.quadraticCurveTo(x + 0.25, y - h * 0.45, x + wdt, y + 0.8); g.closePath(); g.fill();
      if (stroke) { g.strokeStyle = INK; g.lineWidth = 0.4; g.globalAlpha = 0.55; g.stroke(); g.globalAlpha = 1; }
    };
    if (S.cap === 'grass') for (let i = 0; i < 9; i++) blade(2 + (i + rng.range(0.1, 0.9)) * 3.1, rng.range(2.2, 4), 1.5, rng.range(-0.8, 0.8), shade(col, 0.78), false);
    const n = S.cap === 'moss' ? 8 : S.cap === 'algae' ? 5 : 13;
    for (let i = 0; i < n; i++) blade(1 + (i + rng.range(0.1, 0.9)) * (30 / n), rng.range(2.6, 5.4), 1.4, rng.range(-1.4, 1.4), S.cap === 'algae' && rng.chance(0.3) ? '#ff8aa0' : shade(col, rng.range(0.95, 1.3)), true);
  }
  g.beginPath(); g.moveTo(-0.5, surf(-0.5)); g.lineTo(TILE + 0.5, surf(TILE + 0.5)); g.strokeStyle = INK; g.lineWidth = 1.15; g.stroke();
  g.beginPath(); g.moveTo(0, surf(0) + 1.05); g.lineTo(TILE, surf(TILE) + 1.05); g.strokeStyle = shade(col, 1.55); g.globalAlpha = 0.85; g.lineWidth = 0.7; g.stroke(); g.globalAlpha = 1;
  g.restore();
  // odsłonięta pionowa ściana na wyższym końcu (szczyt bez sąsiada)
  if (exposedSide) { const hx = yb < ya ? TILE : 0, hy = Math.min(ya, yb); g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx, TILE); g.strokeStyle = INK; g.lineWidth = 1.15; g.stroke(); }
  return c;
}

/** platforma jednokierunkowa / ruchoma: część 0 = lewy koniec, 1 = środek, 2 = prawy koniec, 3 = pojedyncza */
function makePlank(world: number, S: TerrainStyle, part: number, moving: boolean): Img {
  const t = WORLDS[world] ?? WORLDS[1];
  const { c, g } = canvasFor(PW, 24, M, 4);
  const L = part === 0 || part === 3, R = part === 2 || part === 3;
  const x0 = L ? 0.6 : 0, x1 = R ? TILE - 0.6 : TILE, H = moving ? 9 : 8;
  const col = S.plank === 'wood' ? '#b0824e' : S.plank === 'neon' ? '#4a5690' : S.plank === 'obsidian' ? '#4a3a50' : moving ? '#8d93a2' : shade(S.capCol, 0.95);
  const rr: [number, number, number, number] = [L ? 3 : 0, R ? 3 : 0, R ? 3 : 0, L ? 3 : 0];
  // podpórki pod deską
  if (!moving) for (const sx of [L ? 5 : -99, R ? TILE - 7 : -99, !L && !R ? 15 : -99]) if (sx > -50) { g.fillStyle = shade(col, 0.55); g.strokeStyle = INK; g.lineWidth = 0.6; g.beginPath(); g.moveTo(sx, H); g.lineTo(sx + 2, H); g.lineTo(sx + 1.4, H + 4.5); g.lineTo(sx + 0.6, H + 4.5); g.closePath(); g.fill(); g.stroke(); }
  // cień pod spodem
  g.fillStyle = 'rgba(20,10,30,0.25)'; g.beginPath(); g.roundRect(x0, 2, x1 - x0, H + 1.4, rr); g.fill();
  g.fillStyle = vgrad(g, 0, H, shade(col, 1.32), col, shade(col, 0.66)); g.beginPath(); g.roundRect(x0, 0, x1 - x0, H, rr); g.fill();
  g.save(); g.beginPath(); g.roundRect(x0, 0, x1 - x0, H, rr); g.clip();
  g.fillStyle = 'rgba(20,10,30,0.22)'; g.fillRect(-2, H - 2, TILE + 4, 2);
  switch (S.plank) {
    case 'wood': g.strokeStyle = 'rgba(80,45,20,0.45)'; g.lineWidth = 0.45; g.beginPath(); g.moveTo(-2, 3.4); g.bezierCurveTo(8, 2.4, 18, 4.6, TILE + 2, 3.2); g.moveTo(-2, 5.6); g.bezierCurveTo(10, 6.4, 22, 4.8, TILE + 2, 5.8); g.stroke(); g.fillStyle = 'rgba(20,10,30,0.4)'; g.fillRect(TILE - 0.4, 0, 0.8, H); for (const x of [3.5, 28.5]) rivet(g, x, 4, '#8a8a92', 0.6); break;
    case 'metal': for (const x of [8, 16, 24]) { g.fillStyle = 'rgba(20,10,30,0.4)'; g.beginPath(); g.arc(x, H / 2 + 0.4, 1.5, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(x, H / 2 - 0.2, 1.3, Math.PI, TAU); g.fill(); } if (moving) { g.beginPath(); g.rect(-2, H - 2.6, TILE + 4, 2); g.clip(); for (let x = -4; x < TILE + 4; x += 4) { g.fillStyle = '#f2cf2e'; g.beginPath(); g.moveTo(x, H); g.lineTo(x + 2, H); g.lineTo(x + 4, H - 2.6); g.lineTo(x + 2, H - 2.6); g.closePath(); g.fill(); } } break;
    case 'neon': g.fillStyle = t.accent; g.fillRect(-2, H - 2.4, TILE + 4, 0.9); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(-2, 2.5, TILE + 4, 1.2); break;
    case 'obsidian': g.strokeStyle = t.accent; g.globalAlpha = 0.7; g.lineWidth = 0.5; g.beginPath(); g.moveTo(-2, H - 1.8); g.lineTo(TILE + 2, H - 1.8); g.stroke(); g.globalAlpha = 1; break;
  }
  g.restore();
  // kontur: góra/dół zawsze, boki tylko na końcach
  g.strokeStyle = INK; g.lineWidth = 1.05;
  g.beginPath();
  if (L) { g.moveTo(x0 + 3, H); g.arcTo(x0, H, x0, 0, 3); g.arcTo(x0, 0, x0 + 3, 0, 3); } else g.moveTo(0, 0);
  g.lineTo(R ? x1 - 3 : x1, 0); if (R) { g.arcTo(x1, 0, x1, H, 3); g.arcTo(x1, H, x1 - 3, H, 3); }
  g.lineTo(L ? x0 + 3 : 0, H); if (!L) { /* koniec otwarty */ }
  g.stroke();
  g.strokeStyle = shade(col, 1.6); g.globalAlpha = 0.85; g.lineWidth = 0.6; g.beginPath(); g.moveTo(L ? x0 + 2 : 0, 0.95); g.lineTo(R ? x1 - 2 : TILE, 0.95); g.stroke(); g.globalAlpha = 1;
  return c;
}

function makeLadder(S: TerrainStyle): Img {
  const { c, g } = canvasFor(TILE, TILE);
  const wood = S.plank === 'wood';
  const rail = wood ? '#c99a5e' : '#9aa2b2', rung = wood ? '#d9ad6e' : '#b4bccb';
  for (let y = 4; y < TILE; y += 8) { g.fillStyle = INK; g.beginPath(); g.roundRect(7.6, y - 0.4, 16.8, 3.2, 1.4); g.fill(); g.fillStyle = vgrad(g, y, y + 2.6, shade(rung, 1.2), shade(rung, 0.7)); g.beginPath(); g.roundRect(8, y, 16, 2.4, 1.1); g.fill(); }
  for (const x of [5.5, 23.5]) {
    g.fillStyle = INK; g.fillRect(x - 0.5, -1, 4, TILE + 2);
    const gr = g.createLinearGradient(x, 0, x + 3, 0); gr.addColorStop(0, shade(rail, 1.3)); gr.addColorStop(0.5, rail); gr.addColorStop(1, shade(rail, 0.6));
    g.fillStyle = gr; g.fillRect(x, -1, 3, TILE + 2);
  }
  return c;
}
function makeRope(world: number): Img {
  const { c, g } = canvasFor(TILE, TILE);
  const cx = 16;
  if (world === 7) {           // łańcuch
    for (let i = -1; i < 5; i++) { const y = i * 8 + 4; const vert = i % 2 === 0; g.strokeStyle = INK; g.lineWidth = 2.6; g.beginPath(); g.ellipse(cx, y, vert ? 2.6 : 1.1, 4.4, 0, 0, TAU); g.stroke(); g.strokeStyle = '#a8b2be'; g.lineWidth = 1.5; g.stroke(); g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 0.5; g.beginPath(); g.ellipse(cx - 0.5, y - 0.5, vert ? 2.2 : 0.8, 3.8, 0, Math.PI * 0.9, Math.PI * 1.6); g.stroke(); }
  } else if (world === 3) {    // pnącze z liśćmi
    inkLine(g, () => { g.beginPath(); g.moveTo(cx, -2); g.bezierCurveTo(cx + 3, 8, cx - 3, 22, cx, TILE + 2); }, 2.4, '#3a9a50', '#8ae09a');
    for (const [ly, s] of [[8, -1], [21, 1]] as [number, number][]) { g.fillStyle = '#4db868'; g.strokeStyle = INK; g.lineWidth = 0.5; g.beginPath(); g.ellipse(cx + s * 4, ly, 3.6, 1.6, s * 0.5, 0, TAU); g.fill(); g.stroke(); g.strokeStyle = '#2e7a40'; g.beginPath(); g.moveTo(cx + s * 1.2, ly + s * 0.3); g.lineTo(cx + s * 6.4, ly - s * 0.6); g.stroke(); }
  } else {                     // lina skręcana z oplotem
    g.fillStyle = INK; g.fillRect(cx - 2.6, -1, 5.2, TILE + 2);
    g.fillStyle = vgrad(g, 0, 1, '#c69a5c'); const gr = g.createLinearGradient(cx - 2, 0, cx + 2, 0); gr.addColorStop(0, '#e0b878'); gr.addColorStop(1, '#8a6232'); g.fillStyle = gr; g.fillRect(cx - 2, -1, 4, TILE + 2);
    g.strokeStyle = 'rgba(70,40,15,0.6)'; g.lineWidth = 0.7; for (let y = -4; y < TILE + 4; y += 3.2) { g.beginPath(); g.moveTo(cx - 2, y); g.lineTo(cx + 2, y + 2.6); g.stroke(); }
  }
  return c;
}
function makeGrate(world: number): Img {
  const { c, g } = canvasFor(TILE, TILE);
  const col = world === 3 ? '#4db868' : world === 6 ? '#7f8fc8' : '#a0a8b8';
  const bar = (x: number, y: number, w: number, h: number) => { g.fillStyle = INK; g.beginPath(); g.roundRect(x - 0.45, y - 0.45, w + 0.9, h + 0.9, 1); g.fill(); g.fillStyle = col; g.beginPath(); g.roundRect(x, y, w, h, 0.8); g.fill(); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x + 0.3, y + 0.3, w > h ? w - 0.6 : 0.6, w > h ? 0.6 : h - 0.6); };
  for (const x of [2, 14, 26]) bar(x, -1, 2.6, TILE + 2);
  for (const y of [3, 15, 27]) bar(-1, y, TILE + 2, 2.2);
  for (const x of [3.3, 15.3, 27.3]) for (const y of [4.1, 16.1, 28.1]) rivet(g, x, y, col, 0.6);
  if (world === 3) for (const [lx, ly] of [[8, 9], [21, 22]]) { g.fillStyle = '#6fd088'; g.strokeStyle = INK; g.lineWidth = 0.4; g.beginPath(); g.ellipse(lx, ly, 2.6, 1.3, 0.6, 0, TAU); g.fill(); g.stroke(); }
  return c;
}
function makeCrack(accent: string, small: boolean): Img {
  const { c, g } = canvasFor(TILE, TILE);
  const path = () => {
    g.beginPath();
    if (small) { g.moveTo(5, 0.5); g.lineTo(10, 5); g.lineTo(8, 9.5); g.moveTo(19, 0.5); g.lineTo(16, 6); g.lineTo(21, 10); g.lineTo(26, 7); }
    else { g.moveTo(6, 0); g.lineTo(13, 13); g.lineTo(8, 22); g.lineTo(10, TILE); g.moveTo(13, 13); g.lineTo(25, 10); g.lineTo(30, 19); g.moveTo(25, 10); g.lineTo(21, 1); g.moveTo(8, 22); g.lineTo(3, 26); }
  };
  path(); g.strokeStyle = INK; g.lineWidth = small ? 1.6 : 2.2; g.stroke();
  path(); g.strokeStyle = accent; g.lineWidth = small ? 0.5 : 0.7; g.stroke();
  // wyszczerbienia przy rysach (twarde światło)
  g.fillStyle = 'rgba(255,255,255,0.22)'; g.beginPath(); g.moveTo(13.6, 12); g.lineTo(18, 11.2); g.lineTo(14.6, 14); g.closePath(); g.fill();
  return c;
}
function makeSurface(kind: 'ice' | 'oil' | 'sand'): Img {
  const { c, g } = canvasFor(PW, PW, M, M);
  // nalot na górnej części kafla (wtapia się w korpus) + własna „skorupa” powierzchni z konturem i highlightem
  const tintTop = kind === 'ice' ? 'rgba(200,238,255,0.55)' : kind === 'oil' ? 'rgba(24,14,44,0.6)' : 'rgba(236,206,146,0.55)';
  const tintBot = tintTop.replace(/[\d.]+\)$/, '0)');
  g.fillStyle = vgrad(g, 0, 14, tintTop, tintBot); g.fillRect(0, 0, TILE, 14);
  const crust = kind === 'ice' ? ['#f2fbff', '#bfe6ff', '#86c4ea'] : kind === 'oil' ? ['#3a2a58', '#231638', '#160c26'] : ['#fbe8bc', '#f0d8a6', '#c9a872'];
  g.fillStyle = vgrad(g, -1.4, 4.4, ...crust);
  g.beginPath();
  if (kind === 'sand') { g.moveTo(-0.5, 4.2); g.lineTo(-0.5, 0.4); for (let x = 0; x <= TILE; x += 8) g.quadraticCurveTo(x + 4, -1.4, x + 8, 0.4); g.lineTo(TILE + 0.5, 4.2); g.closePath(); }
  else g.roundRect(-0.5, -1.2, TILE + 1, 5.2, 1.8);
  g.fill(); g.strokeStyle = INK; g.lineWidth = 0.75; g.stroke();
  if (kind === 'ice') {
    g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(2, -0.2); g.lineTo(30, -0.2); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.7)'; g.beginPath(); g.moveTo(5, 9); g.lineTo(11, 7.5); g.moveTo(19, 12); g.lineTo(25, 10.5); g.stroke();
    for (const x of [7, 22]) { g.fillStyle = '#d8f2ff'; g.strokeStyle = INK; g.lineWidth = 0.45; g.beginPath(); g.moveTo(x - 1.5, 3.8); g.lineTo(x, 8); g.lineTo(x + 1.5, 3.8); g.closePath(); g.fill(); g.stroke(); }
  } else if (kind === 'oil') {
    const gr = g.createLinearGradient(0, 0, TILE, 0); gr.addColorStop(0, 'rgba(127,214,200,0)'); gr.addColorStop(0.35, 'rgba(127,214,200,0.75)'); gr.addColorStop(0.6, 'rgba(200,140,255,0.6)'); gr.addColorStop(1, 'rgba(127,214,200,0)');
    g.fillStyle = gr; g.fillRect(2, -0.4, TILE - 4, 1.1);
    for (const x of [9, 24]) { g.fillStyle = '#231638'; g.strokeStyle = INK; g.lineWidth = 0.45; g.beginPath(); g.ellipse(x, 5, 1.2, 2, 0, 0, TAU); g.fill(); g.stroke(); }
  } else {
    for (let i = 0; i < 9; i++) { g.fillStyle = i % 2 ? 'rgba(150,110,60,0.55)' : 'rgba(255,250,225,0.8)'; g.beginPath(); g.arc(2 + i * 3.4, 1.6 + (i % 3) * 0.8, 0.45, 0, TAU); g.fill(); }
  }
  return c;
}

export function worldPieces(world: number): WorldPieces {
  const hit = piecesCache.get(world); if (hit) return hit;
  const t = WORLDS[world] ?? WORLDS[1]; const S = styleOf(t);
  const fill = [0, 1, 2, 3].map((v) => makeFill(t, S, v));
  const P: WorldPieces = {
    style: S, fill, body: new Map(), slope: new Map(),
    oneway: [0, 1, 2, 3].map((p) => makePlank(world, S, p, false)),
    plat: [0, 1, 2, 3].map((p) => makePlank(world, S, p, true)),
    ladder: makeLadder(S), rope: makeRope(world), grate: makeGrate(world),
    crack: makeCrack(t.accent, false), crackSmall: makeCrack(shade(t.accent, 1.2), true),
    ice: makeSurface('ice'), oil: makeSurface('oil'), sand: makeSurface('sand'),
  };
  piecesCache.set(world, P); return P;
}
function bodyPiece(world: number, P: WorldPieces, m: number, v: number): Img {
  const key = m * 4 + v; let img = P.body.get(key);
  if (!img) { img = makeBody(world, P, m, v); P.body.set(key, img); }
  return img;
}
function slopePiece(world: number, P: WorldPieces, t: number, v: number, side: boolean): Img {
  const key = `${t}:${v & 1}:${side ? 1 : 0}`; let img = P.slope.get(key);
  if (!img) { img = makeSlope(world, P, t, v & 1, side); P.slope.set(key, img); }
  return img;
}

// --------------------------------------------------------------------------- chunki
export interface TileGrid { w: number; h: number; tiles: Uint8Array }
function at(gr: TileGrid, x: number, y: number): number {
  if (x < 0 || x >= gr.w || y < 0 || y >= gr.h) return T.SOLID;   // krańce poziomu: bez krawędzi
  return gr.tiles[y * gr.w + x];
}
const solidN = (t: number): boolean => isTerrain(t) || isSlope(t);
/** wariant faktury — deterministyczny z pozycji (te same kafle zawsze wyglądają tak samo) */
const variantAt = (x: number, y: number): number => { let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) % 4; };

/** maska odsłoniętych boków kafla terenu */
export function maskAt(gr: TileGrid, x: number, y: number): number {
  let m = 0;
  const up = at(gr, x, y - 1), dn = at(gr, x, y + 1), lf = at(gr, x - 1, y), rt = at(gr, x + 1, y);
  if (!solidN(up)) m |= MT;
  if (!solidN(dn) && y + 1 < gr.h) m |= MB;
  if (!solidN(lf)) m |= ML;
  if (!solidN(rt)) m |= MR;
  return m;
}
interface Chunk { c: HTMLCanvasElement; sig: number; used: number; ss: number }
class ChunkCache {
  private map = new Map<string, Chunk>();
  private frame = 0;
  constructor(public world: number, private max = 20) {}
  tick(): void { this.frame++; }
  get(gr: TileGrid, cx: number, cy: number, ss: number): HTMLCanvasElement {
    const key = cx + ',' + cy;
    const sig = signature(gr, cx, cy);
    let ch = this.map.get(key);
    if (!ch || ch.sig !== sig || ch.ss !== ss) {
      const c = ch && ch.ss === ss ? ch.c : makeCanvas(CHUNK_PX * ss, CHUNK_PX * ss);
      buildChunk(c, gr, this.world, cx, cy, ss);
      ch = { c, sig, used: this.frame, ss }; this.map.set(key, ch);
      if (this.map.size > this.max) this.evict();
    }
    ch.used = this.frame;
    return ch.c;
  }
  private evict(): void {
    let oldK = '', oldU = Infinity;
    for (const [k, v] of this.map) if (v.used < oldU) { oldU = v.used; oldK = k; }
    if (oldK) this.map.delete(oldK);
  }
}
/** podpis zawartości chunka (z obrzeżem 1 kafla, bo sąsiedzi zmieniają krawędzie) */
function signature(gr: TileGrid, cx: number, cy: number): number {
  let h = 2166136261 >>> 0;
  const x0 = cx * CH - 1, y0 = cy * CH - 1;
  for (let y = y0; y <= y0 + CH + 1; y++) for (let x = x0; x <= x0 + CH + 1; x++) { const t = at(gr, x, y); h ^= isStatic(t) ? t : 0; h = Math.imul(h, 16777619) >>> 0; }
  return h;
}
function buildChunk(c: HTMLCanvasElement, gr: TileGrid, world: number, cx: number, cy: number, ss: number): void {
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.setTransform(ss, 0, 0, ss, -cx * CHUNK_PX * ss, -cy * CHUNK_PX * ss);
  const P = worldPieces(world);
  // kafle z obrzeżem: ich wystające elementy (źdźbła, korzenie) mogą sięgać do tego chunka
  const x0 = cx * CH - 1, y0 = cy * CH - 1, x1 = cx * CH + CH, y1 = cy * CH + CH;
  // 1) korpus terenu + ściemnianie z głębokością
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (x < 0 || y < 0 || x >= gr.w || y >= gr.h) continue;
    const t = gr.tiles[y * gr.w + x]; if (!isTerrain(t)) continue;
    const X = x * TILE, Y = y * TILE;
    const m = maskAt(gr, x, y), v = variantAt(x, y);
    g.drawImage(bodyPiece(world, P, m, v), X - M, Y - M, PW, PW);
    if (t === T.CRACKED) g.drawImage(P.crack, X, Y, TILE, TILE);
    else if (t === T.PLATFORM_BREAK) g.drawImage(P.crackSmall, X, Y, TILE, TILE);
    else if (t === T.ICE || t === T.OIL || t === T.SAND) {
      if (m & MT) g.drawImage(t === T.ICE ? P.ice : t === T.OIL ? P.oil : P.sand, X - M, Y - M, PW, PW);
    }
  }
  // 2) stoki
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (x < 0 || y < 0 || x >= gr.w || y >= gr.h) continue;
    const t = gr.tiles[y * gr.w + x]; if (!isSlope(t)) continue;
    const highRight = slopeH(t, TILE) > slopeH(t, 0);
    const side = !solidN(at(gr, highRight ? x + 1 : x - 1, y));
    g.drawImage(slopePiece(world, P, t, variantAt(x, y), side), x * TILE - M, y * TILE - M, PW, PW);
  }
  // 3) drabiny, liny, kratki, platformy jednokierunkowe
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (x < 0 || y < 0 || x >= gr.w || y >= gr.h) continue;
    const t = gr.tiles[y * gr.w + x]; const X = x * TILE, Y = y * TILE;
    switch (t) {
      case T.LADDER: g.drawImage(P.ladder, X, Y, TILE, TILE); break;
      case T.ROPE: g.drawImage(P.rope, X, Y, TILE, TILE); break;
      case T.CLIMB: g.drawImage(P.grate, X, Y, TILE, TILE); break;
      case T.ONEWAY: {
        const l = at(gr, x - 1, y) === T.ONEWAY || isTerrain(at(gr, x - 1, y)), r = at(gr, x + 1, y) === T.ONEWAY || isTerrain(at(gr, x + 1, y));
        const part = l && r ? 1 : l ? 2 : r ? 0 : 3;
        g.drawImage(P.oneway[part], X - M, Y - 4, PW, 24);
        break;
      }
    }
  }
}
const caches = new WeakMap<object, ChunkCache>();
/**
 * Rysuje statyczny teren widocznego obszaru z buforów chunków.
 * `key` — obiekt pokoju (osobny bufor dla każdego pokoju), `ss` — gęstość pikseli ekranu (skala wirtualna).
 */
export function drawTerrain(ctx: CanvasRenderingContext2D, key: object, gr: TileGrid, world: number, camX: number, camY: number, vw: number, vh: number, scale: number): void {
  let cache = caches.get(key);
  if (!cache || cache.world !== world) { cache = new ChunkCache(world); caches.set(key, cache); }
  cache.tick();
  const ss = Math.max(1, Math.min(3, Math.ceil(scale - 0.01)));
  const cx0 = Math.max(0, Math.floor(camX / CHUNK_PX)), cx1 = Math.min(Math.ceil(gr.w / CH) - 1, Math.floor((camX + vw) / CHUNK_PX));
  const cy0 = Math.max(0, Math.floor(camY / CHUNK_PX)), cy1 = Math.min(Math.ceil(gr.h / CH) - 1, Math.floor((camY + vh) / CHUNK_PX));
  const prevSmooth = ctx.imageSmoothingEnabled;
  // skala całkowita = piksel chunka na piksel ekranu; ułamkowa — wygładzanie
  ctx.imageSmoothingEnabled = Math.abs(scale - ss) > 0.01; ctx.imageSmoothingQuality = 'high';
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
    const c = cache.get(gr, cx, cy, ss);
    ctx.drawImage(c, cx * CHUNK_PX - camX, cy * CHUNK_PX - camY, CHUNK_PX, CHUNK_PX);
  }
  ctx.imageSmoothingEnabled = prevSmooth;
}

/** kawałki platform (dla ruchomych platform i podglądów) */
export function plankPieces(world: number, moving: boolean): Img[] { const P = worldPieces(world); return moving ? P.plat : P.oneway; }
export const PLANK_M = M;
/** wstępne wygenerowanie kawałków świata (przy wczytaniu poziomu, żeby nie było przycięć w trakcie gry) */
export function prewarmWorld(world: number, gr: TileGrid): void {
  const P = worldPieces(world);
  for (let y = 0; y < gr.h; y++) for (let x = 0; x < gr.w; x++) if (isTerrain(gr.tiles[y * gr.w + x])) bodyPiece(world, P, maskAt(gr, x, y), variantAt(x, y));
}

// --------------------------------------------------------------------------- kruszejąca płyta (rysowana co klatkę: drży, pęka)
const crumbleCache = new Map<string, Img>();
/** stage: 0 = cała, 1 = pęka (po nadepnięciu) */
export function crumblePiece(world: number, stage: 0 | 1): Img {
  const key = world + ':' + stage; const hit = crumbleCache.get(key); if (hit) return hit;
  const t = WORLDS[world] ?? WORLDS[1]; const S = styleOf(t);
  const { c, g } = canvasFor(PW, 24, M, 4);
  const col = mix(S.body, S.capCol, 0.45), H = 12;
  g.fillStyle = 'rgba(20,10,30,0.25)'; g.beginPath(); g.roundRect(0.5, 2, TILE - 1, H, 3); g.fill();
  // trzy bryłki zamiast jednej płyty — wyraźnie „sypkie”
  const chunks: [number, number][] = [[0.5, 11], [11.8, 9], [21.2, 10.3]];
  chunks.forEach(([x, w], i) => {
    const y = stage && i === 1 ? 1.2 : 0;
    g.fillStyle = vgrad(g, y, y + H, shade(col, 1.3), col, shade(col, 0.62)); g.beginPath(); g.roundRect(x, y, w, H - (i === 1 ? 1 : 0), [i === 0 ? 3 : 1.2, i === 2 ? 3 : 1.2, 3, 3]); g.fill();
    g.strokeStyle = INK; g.lineWidth = 0.9; g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(x + 1.2, y + 1, w - 2.4, 0.7);
    for (let k = 0; k < 3; k++) { g.fillStyle = 'rgba(20,10,30,0.25)'; g.beginPath(); g.arc(x + 2 + ((k * 3.7 + i * 2.3) % (w - 3)), y + 5 + (k % 2) * 3, 0.6, 0, TAU); g.fill(); }
  });
  if (stage) { g.strokeStyle = INK; g.lineWidth = 0.8; g.beginPath(); g.moveTo(4, 0.5); g.lineTo(6.5, 5); g.lineTo(5, 10); g.moveTo(26, 1); g.lineTo(24, 6); g.lineTo(27, 11); g.stroke(); }
  crumbleCache.set(key, c); return c;
}
