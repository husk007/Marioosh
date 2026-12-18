/**
 * Elementy animowane rysowane co klatkę (wszystko w px świata, kamera z Gfx):
 * sprężyny, taśmociągi, kruszące się płyty, woda z falą, ruchome platformy, przewody z oplotem i impulsem,
 * opakowania kaucyjne z blikami. Respektuje ograniczenie błysków (`calm`).
 */
import { makeCanvas, type Gfx, type Img } from '../engine/gfx';
import { glowAt } from '../engine/lighting';
import { CABLE_COL, itemSprite, tileset } from '../sprites/art';
import { INK, PLANK_M, crumblePiece, isTerrain, plankPieces } from '../sprites/autotile';
import { TILE, VH, VW } from './constants';
import type { CableEnt, Item, Plat } from './entities';
import { calmOf, springPhase } from './fxDraw';
import { T } from './types';
import type { World } from './world';

const TAU = Math.PI * 2;
type C2 = CanvasRenderingContext2D;

// ------------------------------------------------------------------ kafle animowane
function spring(ctx: C2, X: number, Y: number, dir: 'u' | 'r' | 'l', ph: number): void {
  // ph: czas pozostały „boing” (0.45 → 0): wysunięcie z wygasającą oscylacją
  const ext = ph > 0 ? Math.sin((0.45 - ph) * 34) * (ph / 0.45) * 5 : 0;
  ctx.save(); ctx.translate(X + 16, Y + 16);
  if (dir === 'r') ctx.rotate(Math.PI / 2); else if (dir === 'l') ctx.rotate(-Math.PI / 2);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // podstawa
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(-11.5, 10.5, 23, 6, 2); ctx.fill();
  let gr = ctx.createLinearGradient(0, 11, 0, 16); gr.addColorStop(0, '#9aa2b2'); gr.addColorStop(1, '#4a5060'); ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(-11, 11, 22, 5, 1.6); ctx.fill();
  // spirala
  const top = -5 - ext, bot = 11;
  const coil = () => { ctx.beginPath(); ctx.moveTo(-6, bot); const n = 4; for (let i = 1; i <= n * 2; i++) ctx.lineTo(i % 2 ? 6 : -6, bot + ((top - bot) * i) / (n * 2)); };
  coil(); ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.stroke();
  coil(); ctx.strokeStyle = '#d8dce8'; ctx.lineWidth = 1.8; ctx.stroke();
  coil(); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 0.5; ctx.stroke();
  // nakładka
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(-12.5, top - 5.5, 25, 7, 3); ctx.fill();
  gr = ctx.createLinearGradient(0, top - 5, 0, top + 1); gr.addColorStop(0, '#fff08a'); gr.addColorStop(0.5, '#ffd23f'); gr.addColorStop(1, '#c8941a');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(-12, top - 5, 24, 6, 2.6); ctx.fill();
  ctx.fillStyle = '#7a5a12'; for (const x of [-6, 0, 6]) { ctx.beginPath(); ctx.moveTo(x - 2, top - 0.8); ctx.lineTo(x, top - 3.6); ctx.lineTo(x + 2, top - 0.8); ctx.closePath(); ctx.fill(); }
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillRect(-10, top - 4.4, 20, 0.7);
  ctx.restore();
}

function conveyor(ctx: C2, X: number, Y: number, dir: -1 | 1, L: boolean, R: boolean, time: number): void {
  const x0 = X + (L ? 0.5 : 0), x1 = X + TILE - (R ? 0.5 : 0);
  // obudowa
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(x0 - 0.5, Y - 0.5, x1 - x0 + 1, 31, [L ? 6 : 0, R ? 6 : 0, R ? 4 : 0, L ? 4 : 0]); ctx.fill();
  let gr = ctx.createLinearGradient(0, Y, 0, Y + 30); gr.addColorStop(0, '#6e7688'); gr.addColorStop(1, '#383c4c');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(x0, Y, x1 - x0, 30, [L ? 5.5 : 0, R ? 5.5 : 0, R ? 3.5 : 0, L ? 3.5 : 0]); ctx.fill();
  // taśma (guma) z przesuwającymi się szewronami
  ctx.save(); ctx.beginPath(); ctx.rect(x0, Y, x1 - x0, 8); ctx.clip();
  ctx.fillStyle = '#2b2735'; ctx.fillRect(x0, Y, x1 - x0, 8);
  const off = (((time * 34 * dir) % 10) + 10) % 10;
  ctx.fillStyle = '#ffd23f';
  for (let x = X - 10 + off; x < X + TILE + 10; x += 10) {
    ctx.beginPath();
    if (dir > 0) { ctx.moveTo(x, Y + 1.6); ctx.lineTo(x + 3, Y + 4); ctx.lineTo(x, Y + 6.4); ctx.lineTo(x + 1.8, Y + 4); }
    else { ctx.moveTo(x + 3, Y + 1.6); ctx.lineTo(x, Y + 4); ctx.lineTo(x + 3, Y + 6.4); ctx.lineTo(x + 1.2, Y + 4); }
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(x0, Y, x1 - x0, 0.8);
  ctx.restore();
  ctx.strokeStyle = INK; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x0, Y + 8); ctx.lineTo(x1, Y + 8); ctx.stroke();
  // rolki z obracającymi się szprychami
  const ang = (time * 34 * dir) / 5;
  for (const rx of [X + 8, X + 24]) {
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(rx, Y + 18, 5.6, 0, TAU); ctx.fill();
    gr = ctx.createRadialGradient(rx - 1.5, Y + 16.5, 0.5, rx, Y + 18, 5.2); gr.addColorStop(0, '#c9ced6'); gr.addColorStop(1, '#5a5e6e');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(rx, Y + 18, 5, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#2a2638'; ctx.lineWidth = 0.9;
    for (let k = 0; k < 3; k++) { const a = ang + (k * TAU) / 3; ctx.beginPath(); ctx.moveTo(rx, Y + 18); ctx.lineTo(rx + Math.cos(a) * 4.2, Y + 18 + Math.sin(a) * 4.2); ctx.stroke(); }
    ctx.fillStyle = '#e8ecf2'; ctx.beginPath(); ctx.arc(rx, Y + 18, 1.2, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = 'rgba(20,10,30,0.3)'; ctx.fillRect(x0, Y + 26, x1 - x0, 4);
}

/** kafle animowane widocznego obszaru (zagrożenia, taśmy, sprężyny, kruszące, bramy) */
export function drawDynamicTiles(w: World, g: Gfx): void {
  const rt = w.rt, room = rt.room, ctx = g.ctx; const calm = calmOf(w);
  const ts = tileset(room.world);
  const tx0 = Math.max(0, Math.floor(g.camX / TILE) - 1), tx1 = Math.min(room.w - 1, Math.floor((g.camX + VW) / TILE) + 1);
  const ty0 = Math.max(0, Math.floor(g.camY / TILE) - 1), ty1 = Math.min(room.h - 1, Math.floor((g.camY + VH) / TILE) + 1);
  const fr = calm ? 0 : Math.floor(w.time * 6) & 1;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
    const i = ty * room.w + tx; const t = rt.tiles[i];
    const X = tx * TILE - g.camX, Y = ty * TILE - g.camY;
    switch (t) {
      case T.HAZARD: g.spr(ts.hazard[fr], tx * TILE, ty * TILE, calm ? { alpha: 0.9 } : {}); break;
      case T.SPRING_U: spring(ctx, X, Y, 'u', springPhase(w, i)); break;
      case T.SPRING_R: spring(ctx, X, Y, 'r', springPhase(w, i)); break;
      case T.SPRING_L: spring(ctx, X, Y, 'l', springPhase(w, i)); break;
      case T.CONVL: case T.CONVR: conveyor(ctx, X, Y, t === T.CONVL ? -1 : 1, rt.tiles[i - 1] !== t, rt.tiles[i + 1] !== t, w.time); break;
      case T.CRUMBLE: {
        const c = rt.crumble.get(i); const active = !!c && !c.gone;
        // drżenie płynne (sinus), nie losowe szarpnięcia
        const sh = active ? Math.sin(w.time * 70 + tx) * 0.9 : 0;
        ctx.drawImage(crumblePiece(room.world, active ? 1 : 0), X - PLANK_M + sh, Y - 4, TILE + 2 * PLANK_M, 24);
        break;
      }
      case T.GATE: g.spr(ts.gate, tx * TILE, ty * TILE, { alpha: 0.95 }); break;
    }
  }
  ctx.imageSmoothingEnabled = false;
}

// ------------------------------------------------------------------ woda
export function drawWater(w: World, g: Gfx): boolean {
  const rt = w.rt, room = rt.room, ctx = g.ctx; const calm = calmOf(w);
  const tx0 = Math.max(0, Math.floor(g.camX / TILE) - 1), tx1 = Math.min(room.w - 1, Math.floor((g.camX + VW) / TILE) + 1);
  const ty0 = Math.max(0, Math.floor(g.camY / TILE) - 1), ty1 = Math.min(room.h - 1, Math.floor((g.camY + VH) / TILE) + 1);
  let any = false; const t = w.time;
  const wave = (x: number) => Math.sin(x * 0.075 + t * 2.1) * 1.5 + Math.sin(x * 0.19 - t * 1.35) * 0.7;
  for (let ty = ty0; ty <= ty1; ty++) {
    let run = -1;
    for (let tx = tx0; tx <= tx1 + 1; tx++) {
      const wet = tx <= tx1 && room.water[ty * room.w + tx] === 1;
      if (wet && run < 0) { run = tx; continue; }
      if (wet || run < 0) continue;
      any = true;
      const x0 = run * TILE, x1 = tx * TILE, Y = ty * TILE;
      const surface = ty === 0 || !room.water[(ty - 1) * room.w + run];
      const sx0 = x0 - g.camX, sx1 = x1 - g.camX, sy = Y - g.camY;
      if (surface) {
        // tafla: falujący brzeg, półprzezroczysty gradient, jasna linia i przesuwające się odbłyski
        ctx.beginPath(); ctx.moveTo(sx0, sy + TILE);
        for (let x = x0; x <= x1; x += 4) ctx.lineTo(x - g.camX, sy + 3 + wave(x));
        ctx.lineTo(sx1, sy + 3 + wave(x1)); ctx.lineTo(sx1, sy + TILE); ctx.closePath();
        const gr = ctx.createLinearGradient(0, sy, 0, sy + TILE); gr.addColorStop(0, 'rgba(120,212,240,0.5)'); gr.addColorStop(0.35, 'rgba(60,150,200,0.36)'); gr.addColorStop(1, 'rgba(45,128,180,0.32)');
        ctx.fillStyle = gr; ctx.fill();
        ctx.beginPath(); for (let x = x0; x <= x1; x += 4) { const y = sy + 3 + wave(x); if (x === x0) ctx.moveTo(x - g.camX, y); else ctx.lineTo(x - g.camX, y); }
        ctx.strokeStyle = 'rgba(37,26,49,0.35)'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.strokeStyle = 'rgba(230,251,255,0.9)'; ctx.lineWidth = 1; ctx.stroke();
        // odbłyski (płynny ruch; przy ograniczeniu błysków stała jasność)
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
        for (let s = Math.floor(x0 / 40) * 40; s < x1; s += 40) {
          const gx = s + ((t * 9 + s * 0.37) % 40); if (gx < x0 + 2 || gx > x1 - 6) continue;
          ctx.globalAlpha = calm ? 0.45 : 0.35 + 0.45 * Math.abs(Math.sin(t * 1.7 + s));
          const y = sy + 6 + wave(gx) * 0.6; ctx.beginPath(); ctx.moveTo(gx - g.camX, y); ctx.lineTo(gx + 5 - g.camX, y); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = 'rgba(45,128,180,0.32)'; ctx.fillRect(sx0, sy, sx1 - sx0, TILE);
        // kaustyki: delikatne jasne fale pod wodą
        ctx.strokeStyle = 'rgba(200,245,255,0.09)'; ctx.lineWidth = 1.2; ctx.beginPath();
        for (let x = x0; x <= x1; x += 6) { const y = sy + 16 + Math.sin(x * 0.11 + t * 1.2 + ty) * 3; if (x === x0) ctx.moveTo(x - g.camX, y); else ctx.lineTo(x - g.camX, y); }
        ctx.stroke();
      }
      run = -1;
    }
  }
  return any;
}

// ------------------------------------------------------------------ ruchome platformy
export function drawPlatform(w: World, g: Gfx, pl: Plat): void {
  const ctx = g.ctx; const calm = calmOf(w);
  if (!pl.solid && pl.mode === 'phase') {
    ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(154,208,255,0.5)'; ctx.lineWidth = 1; ctx.strokeRect(pl.x - g.camX + 0.5, pl.y - g.camY + 0.5, pl.w - 1, 8); ctx.restore(); return;
  }
  if (!pl.solid) return;
  const pieces = plankPieces(w.rt.room.world, true);
  const n = Math.max(1, Math.round(pl.w / TILE));
  // ostrzeżenie: drżenie + przygaszenie zamiast migania
  const shake = pl.warn ? Math.sin(w.time * 60) * 1.2 : 0;
  const x = pl.x - g.camX + shake, y = pl.y - g.camY;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = pl.warn ? 0.72 : 1;
  for (let i = 0; i < n; i++) {
    const part = n === 1 ? 3 : i === 0 ? 0 : i === n - 1 ? 2 : 1;
    ctx.drawImage(pieces[part], x + i * TILE - PLANK_M, y - 4, TILE + 2 * PLANK_M, 24);
  }
  ctx.globalAlpha = 1; ctx.imageSmoothingEnabled = false;
  // silniczek pod platformą (h/v) z delikatną poświatą
  if (pl.mode === 'h' || pl.mode === 'v') {
    const cx = x + pl.w / 2;
    ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(cx - 5.5, y + 8.5, 11, 5, 2); ctx.fill();
    ctx.fillStyle = '#5a6272'; ctx.beginPath(); ctx.roundRect(cx - 5, y + 9, 10, 4, 1.6); ctx.fill();
    ctx.fillStyle = '#9fe4ff'; ctx.beginPath(); ctx.arc(cx, y + 11, 1.3, 0, TAU); ctx.fill();
    glowAt(ctx, cx, y + 13, 9, '#7fd6ff', calm ? 0.25 : 0.35 + 0.12 * Math.sin(w.time * 5));
  }
}

// ------------------------------------------------------------------ przewody: elastyczny kabel z oplotem, wtyczką i impulsem
interface CablePath { x0: number; y0: number; c1x: number; c1y: number; c2x: number; c2y: number; x1: number; y1: number }
function cablePath(w: World, c: CableEnt): CablePath {
  const rt = w.rt; const W = rt.grid.w;
  const X = c.tx * TILE, Y = c.ty * TILE;
  const solid = (tx: number, ty: number) => tx >= 0 && tx < W && ty >= 0 && ty < rt.grid.h && isTerrain(rt.tiles[ty * W + tx]);
  const free = (tx: number, ty: number) => tx >= 0 && tx < W && ty >= 0 && ty < rt.grid.h && rt.tiles[ty * W + tx] === T.EMPTY;
  const up = c.face === 'up';
  // strona, po której kabel wraca do gruntu/sufitu: tam gdzie jest podłoże i wolne miejsce
  const okR = up ? solid(c.tx + 1, c.ty) && free(c.tx + 1, c.ty - 1) : solid(c.tx + 1, c.ty) && free(c.tx + 1, c.ty + 1);
  const s = okR ? 1 : -1;
  const sy = up ? Y - 2 : Y + TILE + 2;          // bok obudowy gniazda
  const gy = up ? Y : Y + TILE;                   // powierzchnia gruntu/sufitu
  const lift = up ? -1 : 1;
  const x0 = X + 16 + s * 10, x1 = X + 16 + s * 38;
  return { x0, y0: sy + lift * 6, c1x: x0 + s * 10, c1y: sy + lift * 14, c2x: x1 - s * 4, c2y: gy + lift * 12, x1, y1: gy + lift * 3 };
}
function bez(p: CablePath, t: number): [number, number] {
  const u = 1 - t;
  return [u * u * u * p.x0 + 3 * u * u * t * p.c1x + 3 * u * t * t * p.c2x + t * t * t * p.x1, u * u * u * p.y0 + 3 * u * u * t * p.c1y + 3 * u * t * t * p.c2y + t * t * t * p.y1];
}
/** pozycja impulsu (do lightmapy) */
export function cablePulse(w: World, c: CableEnt): { x: number; y: number; col: string } {
  const p = cablePath(w, c); const k = calmOf(w) ? 0.25 : 0.55; const ph = (w.time * k + c.tx * 0.137) % 1;
  const [x, y] = bez(p, 1 - ph); return { x, y, col: CABLE_COL[c.color] };
}
export function drawCableLine(w: World, g: Gfx, c: CableEnt): void {
  const ctx = g.ctx; const p = cablePath(w, c); const col = CABLE_COL[c.color]; const calm = calmOf(w);
  const ox = -g.camX, oy = -g.camY;
  if (p.x0 + ox < -60 || p.x0 + ox > VW + 60 || p.y0 + oy < -60 || p.y0 + oy > VH + 60) return;
  const path = () => { ctx.beginPath(); ctx.moveTo(p.x0 + ox, p.y0 + oy); ctx.bezierCurveTo(p.c1x + ox, p.c1y + oy, p.c2x + ox, p.c2y + oy, p.x1 + ox, p.y1 + oy); };
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  path(); ctx.strokeStyle = INK; ctx.lineWidth = 5.2; ctx.stroke();
  path(); ctx.strokeStyle = col; ctx.lineWidth = 3.8; ctx.stroke();
  // oplot: ukośne prążki (przerywana linia ciemniejsza) + odblask
  path(); ctx.setLineDash([1.2, 2.2]); ctx.strokeStyle = 'rgba(20,10,30,0.45)'; ctx.lineWidth = 3.6; ctx.stroke(); ctx.setLineDash([]);
  ctx.save(); ctx.translate(-0.5, -0.9); path(); ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 0.8; ctx.stroke(); ctx.restore();
  // wtyczka wbita w grunt
  const [ax, ay] = bez(p, 0.97); const ang = Math.atan2(p.y1 - ay, p.x1 - ax);
  ctx.translate(p.x1 + ox, p.y1 + oy); ctx.rotate(ang);
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(-7.5, -3.6, 8, 7.2, 1.8); ctx.fill();
  const gr = ctx.createLinearGradient(0, -3, 0, 3); gr.addColorStop(0, '#d8dee8'); gr.addColorStop(1, '#6a7282');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(-7, -3.1, 7, 6.2, 1.5); ctx.fill();
  ctx.fillStyle = col; ctx.fillRect(-5.6, -3.1, 1.6, 6.2);
  ctx.fillStyle = '#c9a85a'; ctx.fillRect(0, -2.2, 3, 1); ctx.fillRect(0, 1.2, 3, 1);
  ctx.restore();
  // impuls światła biegnący do gniazda
  const pu = cablePulse(w, c);
  glowAt(ctx, pu.x + ox, pu.y + oy, calm ? 8 : 11, col, calm ? 0.35 : 0.8);
  if (!calm) { ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(pu.x + ox, pu.y + oy, 1.3, 0, TAU); ctx.fill(); }
}

// ------------------------------------------------------------------ opakowania kaucyjne: bliki, unoszenie, aureola
const glintCache = new WeakMap<Img, Img[]>();
const GLINT_FRAMES = 8;
function glintFrame(img: Img, f: number): Img {
  let arr = glintCache.get(img); if (!arr) { arr = []; glintCache.set(img, arr); }
  const hit = arr[f]; if (hit) return hit;
  const c = makeCanvas(img.width, img.height) as Img; c.ss = img.ss; const x = c.getContext('2d')!;
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = 'source-atop';
  const W = img.width, H = img.height; const pos = -0.4 + (1.8 * f) / (GLINT_FRAMES - 1);
  const gr = x.createLinearGradient(W * (pos - 0.3), 0, W * (pos + 0.3), H);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.56, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, W, H);
  arr[f] = c; return c;
}
const SHINY = new Set(['pet', 'can', 'golden', 'battery', 'crystal', 'shard', 'signet', 'star']);
function twinkle(ctx: C2, x: number, y: number, r: number, a: number): void {
  if (a <= 0.02) return;
  ctx.globalAlpha = a; ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r); ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r); ctx.fill();
  ctx.globalAlpha = 1;
}
export function drawItem(w: World, g: Gfx, it: Item): void {
  const ctx = g.ctx; const calm = calmOf(w); const t = w.time;
  const bob = it.fixed ? Math.sin(t * 2.6 + it.x * 0.1) * 2 : 0;
  const x = it.x - 10, y = it.y - 10 + bob;
  const sx = x - g.camX, sy = y - g.camY;
  if (sx < -40 || sx > VW + 40 || sy < -40 || sy > VH + 40) return;
  const base = itemSprite(it.kind, 0);
  if (it.ghost) { g.spr(base, x, y, { alpha: 0.3 }); return; }
  if (it.kind === 'golden') {
    // aureola: miękka poświata + krążące drobiny
    const pulse = calm ? 0 : Math.sin(t * 3) * 0.08;
    glowAt(ctx, sx + 10, sy + 10, 20, '#ffd23f', 0.32 + pulse);
    const op = ctx.globalCompositeOperation; if (!calm) ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 6; k++) {
      const a = t * (calm ? 0.8 : 1.6) + (k * TAU) / 6; const ox = Math.cos(a) * 13, oy = Math.sin(a) * 5 - 1;
      ctx.globalAlpha = (oy < 0 ? 0.45 : 0.9) * (calm ? 0.6 : 1); ctx.fillStyle = '#ffe9a0'; ctx.beginPath(); ctx.arc(sx + 10 + ox, sy + 10 + oy, 1.1, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = op;
  }
  let img = base;
  if (SHINY.has(it.kind)) {
    // blik przesuwa się po opakowaniu co ~2 s (przy ograniczeniu błysków rzadziej)
    const period = calm ? 3.6 : 2.2; const ph = ((t + it.x * 0.013) % period) / period; const win = 0.22;
    if (ph < win) img = glintFrame(base, Math.min(GLINT_FRAMES - 1, Math.floor((ph / win) * GLINT_FRAMES)));
    g.spr(img, x, y);
    const tw = calm ? 0.5 : Math.max(0, Math.sin((t + it.x * 0.02) * 4.2)) * 0.95;
    twinkle(ctx, sx + 15, sy + 4, it.kind === 'golden' ? 3.2 : 2.4, tw);
  } else g.spr(img, x, y);
}
