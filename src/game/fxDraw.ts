/**
 * „Game juice” wyłącznie po stronie rysowania: obserwuje stan świata (bez jego zmiany) i dokłada
 * squash & stretch, przechylenie w biegu, smugę klucza, cząsteczki (kurz, krople, iskry, odłamki)
 * oraz fakturę skamienienia. Stan efektów trzymamy poza `World`, więc logika gry i testy determinizmu są nietknięte.
 */
import { makeCanvas, type Gfx, type Img } from '../engine/gfx';
import { Particles, PK } from '../engine/particles';
import { Rng } from '../engine/rng';
import { WORLDS } from '../data/worlds';
import { HERO_H, HERO_W } from '../sprites/art';
import { INK } from '../sprites/autotile';
import { TILE, VH, VW } from './constants';
import type { PlayerEnt, RoomRT } from './entities';
import { T } from './types';
import type { World } from './world';

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

interface HeroFx {
  sx: number; sy: number; vx: number; vy: number;       // skala (sprężyna) i jej prędkość
  lean: number; wasGround: boolean; airVy: number; wasPound: boolean; wasSwim: boolean; wasDash: boolean;
  swing: number; swingT: number; swingFace: number; runT: number; wallT: number; coilT: number;
}
interface FxState { parts: Particles; heroes: HeroFx[]; time: number; snaps: WeakMap<RoomRT, Uint8Array>; springs: Map<number, number> }
const states = new WeakMap<World, FxState>();
const newHero = (): HeroFx => ({ sx: 1, sy: 1, vx: 0, vy: 0, lean: 0, wasGround: true, airVy: 0, wasPound: false, wasSwim: false, wasDash: false, swing: -1, swingT: 0, swingFace: 1, runT: 0, wallT: 0, coilT: 0 });

export function fxState(w: World): FxState {
  let s = states.get(w);
  if (!s) { s = { parts: new Particles(), heroes: [newHero(), newHero()], time: w.time, snaps: new WeakMap(), springs: new Map() }; states.set(w, s); }
  return s;
}
/** ograniczenie błysków / migotania z ustawień gracza */
export const calmOf = (w: World): boolean => !!w.opts.settings.reduceFlashes;

function dustCol(world: number): string[] {
  const t = WORLDS[world] ?? WORLDS[1];
  switch (t.deco) {
    case 'ocean': return ['#cfeef6', '#a9d8e6'];
    case 'mountain': return ['#e8d4a8', '#d8bc87'];
    case 'horns': return ['#8a6a78', '#5a4a5e'];
    case 'city': return ['#9aa4cc', '#7a86b8'];
    case 'scrap': case 'factory': return ['#c8c8cc', '#a8aab2'];
    default: return ['#e4d6b8', '#c9b48e'];
  }
}

// ------------------------------------------------------------------ aktualizacja (wywoływana raz na klatkę rysowania)
export function updateFx(w: World): void {
  const S = fxState(w);
  const dt = clamp(w.time - S.time, 0, 0.05); S.time = w.time;
  const calm = calmOf(w);
  const P = S.parts; const world = w.rt.room.world; const dust = dustCol(world);
  if (dt > 0) for (const p of w.players) {
    const h = S.heroes[p.idx]; const mv = p.mv, b = mv.body;
    // sprężyna skali (powrót do 1,1)
    const k = 320, d = 18;
    h.vx += (k * (1 - h.sx) - d * h.vx) * dt; h.vy += (k * (1 - h.sy) - d * h.vy) * dt;
    h.sx += h.vx * dt; h.sy += h.vy * dt;
    if (p.dead || p.tele || p.downed) { h.wasGround = b.onGround; continue; }
    const fx = b.x + b.w / 2, feet = b.y + b.h;
    // przechylenie: w biegu w kierunku ruchu, w powietrzu łagodniej
    const leanT = mv.climbing || mv.swimming || p.statue > 0 ? 0 : clamp(b.vx / 320, -1, 1) * (b.onGround ? 0.11 : 0.05);
    h.lean += (leanT - h.lean) * Math.min(1, dt * 10);
    // lądowanie
    if (!h.wasGround && b.onGround) {
      const imp = clamp((h.airVy - 140) / 620, 0, 1);
      if (imp > 0) {
        h.sx = 1 + 0.26 * imp; h.sy = 1 - 0.24 * imp; h.vx = 0; h.vy = 0;
        const n = 3 + Math.round(imp * 7);
        P.burst(PK.Dust, n, fx - 5, feet - 1, { ang: Math.PI, spread: 0.6, speed: [25, 90], life: [0.3, 0.55], size: [1.6, 3.4], col: dust, grav: -30, drag: 5 });
        P.burst(PK.Dust, n, fx + 5, feet - 1, { ang: 0, spread: 0.6, speed: [25, 90], life: [0.3, 0.55], size: [1.6, 3.4], col: dust, grav: -30, drag: 5 });
      }
    }
    // wybicie
    if (h.wasGround && !b.onGround && b.vy < -120 && !mv.climbing) {
      h.sx = 0.84; h.sy = 1.17; h.vx = 0; h.vy = 0;
      P.burst(PK.Dust, 3, fx, feet - 1, { ang: -Math.PI / 2, spread: 2.6, speed: [15, 50], life: [0.25, 0.4], size: [1.4, 2.6], col: dust, grav: -10, drag: 6 });
    }
    if (!b.onGround) h.airVy = Math.max(b.vy, mv.pounding ? 900 : 0, h.wasGround ? 0 : h.airVy); else h.airVy = 0;
    // uderzenie w ziemię (Marioosh): iskry + pierścień kurzu
    if (h.wasPound && !mv.pounding && b.onGround) {
      h.sx = 1.34; h.sy = 0.7; h.vx = 0; h.vy = 0;
      P.burst(PK.Spark, calm ? 6 : 16, fx, feet - 1, { ang: -Math.PI / 2, spread: 2.8, speed: [120, 280], life: [0.25, 0.5], size: [0.9, 1.5], col: ['#fff3a0', '#ffd23f', '#ffb060'], grav: 700 });
      P.burst(PK.Dust, 12, fx, feet - 2, { ang: -Math.PI / 2, spread: Math.PI * 1.2, speed: [40, 130], life: [0.35, 0.6], size: [2, 4], col: dust, grav: -20, drag: 5, jx: 16 });
    }
    // kurz w biegu
    if (b.onGround && Math.abs(b.vx) > 150 && !mv.swimming) {
      h.runT -= dt;
      if (h.runT <= 0) { h.runT = Math.abs(b.vx) > 260 ? 0.07 : 0.11; const s = Math.sign(b.vx); P.spawn(PK.Dust, fx - s * 6, feet - 1.5, -s * (15 + Math.random() * 25), -10 - Math.random() * 15, 0.35 + Math.random() * 0.2, 1.4 + Math.random() * 1.6, dust[0], -20, 4); }
    }
    // ślizg po ścianie
    if (mv.wallSlide) {
      h.wallT -= dt;
      if (h.wallT <= 0) { h.wallT = 0.05; const wx = mv.wallSlide > 0 ? b.x + b.w : b.x; P.spawn(PK.Dust, wx, b.y + 6 + Math.random() * 6, -mv.wallSlide * (10 + Math.random() * 20), -20 - Math.random() * 25, 0.3 + Math.random() * 0.2, 1.3 + Math.random() * 1.4, dust[1], -10, 4); }
    }
    // woda: plusk przy wejściu/wyjściu, krople i bąble przy zrywie (dash)
    if (mv.swimming && !h.wasSwim) {
      P.burst(PK.Drop, 10, fx, b.y + 2, { ang: -Math.PI / 2, spread: 1.6, speed: [80, 190], life: [0.4, 0.7], size: [1, 1.8], col: '#bfe6f6', grav: 520 });
      P.burst(PK.Bubble, 6, fx, b.y + b.h / 2, { ang: -Math.PI / 2, spread: 1.4, speed: [10, 40], life: [0.6, 1.1], size: [0.8, 1.8], col: '#e6fbff', grav: -60, drag: 2, jx: 10, jy: 10 });
    } else if (!mv.swimming && h.wasSwim && b.vy < 0) {
      P.burst(PK.Drop, 7, fx, feet, { ang: -Math.PI / 2, spread: 1.2, speed: [60, 150], life: [0.35, 0.6], size: [1, 1.6], col: '#bfe6f6', grav: 520 });
    }
    const dashing = mv.dash > 0;
    if (dashing && !h.wasDash) {
      const back = Math.atan2(-b.vy, -b.vx);
      P.burst(mv.swimming ? PK.Bubble : PK.Drop, 9, fx, b.y + b.h / 2, { ang: back, spread: 1.1, speed: [40, 140], life: [0.35, 0.7], size: [0.9, 1.7], col: mv.swimming ? '#e6fbff' : '#bfe6f6', grav: mv.swimming ? -60 : 420, drag: mv.swimming ? 3 : 0 });
    }
    if (mv.swimming && (dashing || Math.hypot(b.vx, b.vy) > 170) && Math.random() < dt * 14) P.spawn(PK.Bubble, fx - Math.sign(b.vx) * 8, b.y + 8 + Math.random() * 10, -b.vx * 0.1, -30, 0.7, 0.8 + Math.random(), '#e6fbff', -50, 2);
    // cewka: iskierki przy barku
    const U = p.upg[p.brother];
    if (U.coil) { h.coilT -= dt; if (h.coilT <= 0) { h.coilT = calm ? 0.5 : 0.22; P.spawn(PK.Spark, fx + (Math.random() - 0.5) * 6, b.y - 4, (Math.random() - 0.5) * 60, -40 - Math.random() * 50, 0.25, 0.9, '#9fe4ff', 200); } }
    if (U.star > 0 && Math.random() < dt * (calm ? 4 : 12)) P.spawn(PK.Mote, fx + (Math.random() - 0.5) * 22, b.y + Math.random() * b.h, 0, -25, 0.6, 1.2, '#ffe27a', -10);
    // zamach kluczem — nowy numer zamachu uruchamia smugę
    if (p.atk.swing !== h.swing) { if (h.swing >= 0) { h.swingT = 0.2; h.swingFace = p.face; } h.swing = p.atk.swing; }
    h.swingT = Math.max(0, h.swingT - dt);
    h.wasGround = b.onGround; h.wasPound = mv.pounding; h.wasSwim = mv.swimming; h.wasDash = dashing;
  }
  // iskry z pocisków cewki
  if (dt > 0) for (const pr of w.projs) if ((pr.kind === 'spark' || pr.kind === 'pulse') && Math.random() < dt * (calm ? 10 : 30)) P.spawn(PK.Spark, pr.x, pr.y, -pr.vx * 0.15 + (Math.random() - 0.5) * 40, -pr.vy * 0.15 + (Math.random() - 0.5) * 40, 0.2, 0.8, pr.kind === 'spark' ? '#9fe4ff' : '#c8a0ff', 120);
  // zmiany kafli: rozbita posadzka / kruszące się płyty → odłamki
  const rt = w.rt; let snap = S.snaps.get(rt);
  if (!snap || snap.length !== rt.tiles.length) { snap = rt.tiles.slice(); S.snaps.set(rt, snap); }
  else {
    const tiles = rt.tiles, W = rt.grid.w;
    const tcol = WORLDS[world] ?? WORLDS[1];
    for (let i = 0; i < tiles.length; i++) if (snap[i] !== tiles[i]) {
      const was = snap[i], now = tiles[i]; snap[i] = now;
      if (now !== T.EMPTY || !(was === T.CRACKED || was === T.PLATFORM_BREAK || was === T.CRUMBLE)) continue;
      const cx = (i % W) * TILE + 16, cy = Math.floor(i / W) * TILE + (was === T.CRUMBLE ? 6 : 16);
      if (Math.abs(cx - (w.cam.x + VW / 2)) > VW || Math.abs(cy - (w.cam.y + VH / 2)) > VH) continue;
      P.burst(PK.Shard, was === T.CRUMBLE ? 6 : 10, cx, cy, { ang: -Math.PI / 2, spread: 2.4, speed: [60, 190], life: [0.5, 0.9], size: [1.6, 3.2], col: [tcol.ground, tcol.groundTop, tcol.dominant], grav: 760, jx: 20, jy: 12 });
      P.burst(PK.Dust, 6, cx, cy, { speed: [10, 50], life: [0.4, 0.7], size: [2.5, 4.5], col: dust, grav: -10, drag: 3, jx: 24, jy: 16 });
      if (was !== T.CRUMBLE) P.burst(PK.Spark, calm ? 4 : 10, cx, cy - 8, { ang: -Math.PI / 2, spread: 2.4, speed: [100, 220], life: [0.2, 0.4], size: [0.8, 1.3], col: ['#fff3a0', tcol.accent], grav: 600 });
    }
  }
  // kruszące się płyty: sypiący się pył
  if (dt > 0) for (const [i, c] of rt.crumble) if (!c.gone && Math.random() < dt * 18) { const W = rt.grid.w; P.spawn(PK.Dust, (i % W) * TILE + 2 + Math.random() * 28, Math.floor(i / W) * TILE + 11, (Math.random() - 0.5) * 10, 20 + Math.random() * 20, 0.5, 1 + Math.random() * 1.2, dust[1], 160, 1); }
  // sprężyny: „boing” po dotknięciu
  if (dt > 0) {
    for (const [k, v] of S.springs) { const nv = v - dt; if (nv <= 0) S.springs.delete(k); else S.springs.set(k, nv); }
    const W = rt.grid.w;
    for (const p of w.players) {
      if (p.dead) continue; const b = p.mv.body;
      const tx = Math.floor((b.x + b.w / 2) / TILE), ty = Math.floor((b.y + b.h + 2) / TILE);
      for (const [dx, dy] of [[0, 0], [0, -1], [1, 0], [-1, 0]]) { const i = (ty + dy) * W + tx + dx; const t = rt.tiles[i]; if ((t === T.SPRING_U || t === T.SPRING_L || t === T.SPRING_R) && !S.springs.has(i) && (b.vy < -260 || Math.abs(b.vx) > 330)) S.springs.set(i, 0.45); }
    }
  }
  P.update(dt);
}

export function drawParticles(w: World, g: Gfx): void {
  fxState(w).parts.draw(g.ctx, g.camX, g.camY, calmOf(w), VW, VH);
}

/** czas od ostatniego „boing” sprężyny (0 = spoczynek) */
export function springPhase(w: World, i: number): number { return fxState(w).springs.get(i) ?? 0; }

// ------------------------------------------------------------------ skamienienie: faktura pękającego kamienia
const stoneCache = new WeakMap<Img, Img[]>();
function silhouette(img: Img, col: string): HTMLCanvasElement {
  const c = makeCanvas(img.width, img.height); const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = col; g.fillRect(0, 0, c.width, c.height);
  return c;
}
/** tier 1 = ≥35%, 2 = ≥65%, 3 = posąg (pełny kamień z obrysem) */
export function stoneOf(img: Img, tier: 1 | 2 | 3): Img {
  let arr = stoneCache.get(img); if (!arr) { arr = []; stoneCache.set(img, arr); }
  const hit = arr[tier]; if (hit) return hit;
  const W = img.width, H = img.height, k = img.ss ?? 1;
  const body = makeCanvas(W, H); const g = body.getContext('2d')!;
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'saturation'; g.globalAlpha = [0, 0.55, 0.85, 1][tier]; g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'multiply'; g.globalAlpha = [0, 0.3, 0.55, 1][tier]; g.fillStyle = tier === 3 ? '#b8b0aa' : '#a49eae'; g.fillRect(0, 0, W, H);
  g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'source-atop';
  // cel-cieniowanie kamienia: światło z lewej-góry
  const lg = g.createLinearGradient(0, 0, W, H); lg.addColorStop(0, `rgba(255,250,240,${tier === 3 ? 0.28 : 0.12})`); lg.addColorStop(0.5, 'rgba(255,255,255,0)'); lg.addColorStop(1, `rgba(20,10,30,${tier === 3 ? 0.3 : 0.15})`);
  g.fillStyle = lg; g.fillRect(0, 0, W, H);
  // pęknięcia (deterministyczne)
  const rng = new Rng('stone-crack:' + tier); const n = [0, 3, 6, 8][tier];
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (let i = 0; i < n; i++) {
    let x = W * rng.range(0.25, 0.75), y = H * rng.range(0.15, 0.85);
    const pts: [number, number][] = [[x, y]];
    for (let s = 0; s < 4; s++) { x += rng.range(-0.09, 0.09) * W; y += rng.range(0.03, 0.09) * H; pts.push([x, y]); }
    const line = () => { g.beginPath(); pts.forEach(([px, py], j) => (j ? g.lineTo(px, py) : g.moveTo(px, py))); };
    line(); g.strokeStyle = INK; g.globalAlpha = tier === 1 ? 0.55 : 0.8; g.lineWidth = (tier === 1 ? 0.55 : 0.75) * k; g.stroke();
    g.save(); g.translate(0.5 * k, 0.4 * k); line(); g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 0.35 * k; g.stroke(); g.restore();
    g.globalAlpha = 1;
  }
  let out = body as Img;
  if (tier === 3) {
    // delikatny jasny obrys wokół posągu
    const c = makeCanvas(W, H) as Img; const o = c.getContext('2d')!;
    const sil = silhouette(img, 'rgba(236,230,246,0.95)'); const r = 1.1 * k;
    for (let a = 0; a < 8; a++) o.drawImage(sil, Math.cos((a / 8) * TAU) * r, Math.sin((a / 8) * TAU) * r);
    o.drawImage(body, 0, 0); out = c;
  }
  out.ss = img.ss; arr[tier] = out; return out;
}

// ------------------------------------------------------------------ bohater: transformacje i smuga klucza
/**
 * Rysuje sprite bohatera z proceduralnym „juice”: kotwica w stopach, squash & stretch, przechylenie.
 * Zwraca false, gdy nic nie narysowano.
 */
export function drawHeroFx(g: Gfx, w: World, p: PlayerEnt, img: Img, alpha: number): void {
  const S = fxState(w); const h = S.heroes[p.idx]; const b = p.mv.body; const ctx = g.ctx;
  const fx = b.x + b.w / 2 - g.camX, fy = b.y + b.h - g.camY;
  ctx.save();
  ctx.translate(Math.round(fx * 2) / 2, Math.round(fy * 2) / 2);
  if (p.dead) ctx.rotate(Math.min(1.6, (1.4 - p.deadT) * 3) * p.face);
  else ctx.rotate(h.lean);
  const sx = clamp(h.sx, 0.6, 1.5), sy = clamp(h.sy, 0.6, 1.5);
  ctx.scale((p.face < 0 && !p.dead ? -1 : 1) * sx, sy);
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, -HERO_W / 2, -HERO_H, HERO_W, HERO_H);
  ctx.restore();
  ctx.imageSmoothingEnabled = false;
}

/** smuga (motion arc) zamachu kluczem */
export function drawSwingArc(g: Gfx, w: World, p: PlayerEnt): void {
  const h = fxState(w).heroes[p.idx]; if (h.swingT <= 0 || p.dead) return;
  const t = 1 - h.swingT / 0.2;            // 0 → 1
  const b = p.mv.body; const ctx = g.ctx; const face = h.swingFace;
  const M = p.brother === 'M'; const R = M ? 27 : 23;
  const cx = b.x + b.w / 2 + face * 3 - g.camX, cy = b.y + b.h * 0.42 - g.camY;
  const a0 = -2.1, a1 = 0.95;
  const head = a0 + (a1 - a0) * (1 - Math.pow(1 - Math.min(1, t * 1.7), 3));
  const tail = Math.max(a0, head - 1.9 * (1 - t * 0.7));
  const col = M ? '255,214,150' : '190,230,255';
  const N = 12; ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < N; i++) {
    const u0 = i / N, u1 = (i + 1) / N; const aa = tail + (head - tail) * u0, ab = tail + (head - tail) * u1;
    const fade = u1 * (1 - t * 0.8);
    ctx.strokeStyle = `rgba(${col},${(0.75 * fade).toFixed(3)})`; ctx.lineWidth = 1 + 5 * u1;
    ctx.beginPath();
    const p0x = cx + Math.cos(aa) * R * face, p0y = cy + Math.sin(aa) * R, p1x = cx + Math.cos(ab) * R * face, p1y = cy + Math.sin(ab) * R;
    ctx.moveTo(p0x, p0y); ctx.lineTo(p1x, p1y); ctx.stroke();
  }
  // jasna krawędź prowadząca
  ctx.strokeStyle = `rgba(255,255,255,${(0.9 * (1 - t)).toFixed(3)})`; ctx.lineWidth = 1.2; ctx.beginPath();
  for (let i = 0; i <= 6; i++) { const a = head - 0.5 + (0.5 * i) / 6; const x = cx + Math.cos(a) * (R + 2) * face, y = cy + Math.sin(a) * (R + 2); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
  ctx.stroke(); ctx.restore();
}
