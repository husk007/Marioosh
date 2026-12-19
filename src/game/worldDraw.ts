/** Rysowanie świata gry (bez HUD). Wszystkie współrzędne w px świata, kamera w gfx.camX/camY. */
import { Gfx, Img, hiCanvas, lh, lw, makeCanvas, shade, tinted } from '../engine/gfx';
import { Lightmap, glowAt } from '../engine/lighting';
import { WORLDS } from '../data/worlds';
import { hdBackground } from '../sprites/hd';
import {
  BOSS_SIZE, LOOK, cloudLayer, bossSprite, bubbleSprite, cableSprite, checkpointSprite, companionSprite, crateSprite, ecoportSprite, enemySprite, exitSprite,
  freedSprite, heroSprite, HERO_H, HERO_W, lampSprite, lanternSprite, parallaxLayer, pulseSprite, rockSprite, shieldSprite, signSprite, skyImage, sparkSprite,
  statueSprite, switchSprite, type HeroFrame,
} from '../sprites/art';
import { INK, drawTerrain, prewarmWorld } from '../sprites/autotile';
import { TILE, VH, VW } from './constants';
import type { Enemy, PlayerEnt, RoomRT } from './entities';
import type { World } from './world';
import { calmOf, drawHeroFx, drawParticles, drawSwingArc, stoneOf, updateFx } from './fxDraw';
import { cablePulse, drawCableLine, drawDynamicTiles, drawItem, drawPlatform, drawWater } from './propsDraw';

const TAU = Math.PI * 2;
const tintCache = new WeakMap<Img, Map<string, Img>>();
function tint(img: Img, color: string, a: number): Img {
  const q = Math.round(a * 6) / 6; const key = color + q;
  let m = tintCache.get(img); if (!m) { m = new Map(); tintCache.set(img, m); }
  let r = m.get(key); if (!r) { r = tinted(img, color, q); m.set(key, r); }
  return r;
}

// ---------------------------------------------------------------- dekoracje interaktywne (wektor, kontur jak w paczce SVG)
const decorCache = new Map<string, Img>();
function decorImg(k: string, state: number): Img | null {
  const key = k + state; const hit = decorCache.get(key); if (hit) return hit;
  const size: Record<string, [number, number]> = { root: [36, 52], mirror: [36, 52], pillar: [36, 96], guard: [28, 44], statue: [32, 44] };
  const sz = size[k]; if (!sz) return null;
  const { c, g } = hiCanvas(sz[0], sz[1]); g.lineJoin = 'round'; g.lineCap = 'round';
  const shape = (fill: string | CanvasGradient, path: () => void, lw = 1) => { g.beginPath(); path(); g.fillStyle = fill; g.fill(); g.strokeStyle = INK; g.lineWidth = lw; g.stroke(); };
  const vg = (y0: number, y1: number, a: string, b: string) => { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, a); gr.addColorStop(1, b); return gr; };
  const hg = (x0: number, x1: number, a: string, m: string, b: string) => { const gr = g.createLinearGradient(x0, 0, x1, 0); gr.addColorStop(0, a); gr.addColorStop(0.45, m); gr.addColorStop(1, b); return gr; };
  switch (k) {
    case 'root':
      if (state === 0) {
        shape(hg(14, 22, '#4fae5c', '#2f7a3c', '#1f5a2a'), () => { g.moveTo(15, 52); g.bezierCurveTo(13, 36, 21, 26, 17, 10); g.lineTo(21, 10); g.bezierCurveTo(25, 26, 18, 38, 22, 52); g.closePath(); });
        shape('#3e8f4a', () => { g.ellipse(9, 27, 6.5, 2.6, -0.4, 0, TAU); }, 0.8); shape('#3e8f4a', () => { g.ellipse(27, 34, 6.5, 2.6, 0.4, 0, TAU); }, 0.8);
        shape(vg(0, 14, '#6fd088', '#2f7a3c'), () => { g.ellipse(18, 8, 13, 7, 0, 0, TAU); });
        shape('#e8507a', () => { g.arc(18, 6, 3.6, 0, TAU); }, 0.8); g.fillStyle = '#ffd0dc'; g.beginPath(); g.arc(16.8, 4.8, 1.1, 0, TAU); g.fill();
      } else {
        shape(vg(40, 52, '#7a5a34', '#4a3a22'), () => { g.moveTo(8, 52); g.quadraticCurveTo(10, 40, 18, 39); g.quadraticCurveTo(26, 40, 28, 52); g.closePath(); });
        shape('#2f7a3c', () => { g.ellipse(18, 49, 11, 3, 0, 0, TAU); }, 0.8);
      }
      break;
    case 'mirror':
      shape(hg(16, 20, '#9aa2b2', '#6a707c', '#4a5060'), () => { g.roundRect(16.2, 24, 3.6, 26, 1.4); });
      shape(vg(46, 52, '#8a92a2', '#4a5060'), () => { g.roundRect(8, 47.5, 20, 4.5, 2); });
      shape(state ? vg(2, 40, '#ffffff', '#8fd0ee') : vg(2, 40, '#8aa6bc', '#4c6a80'), () => { g.moveTo(18, 2); g.quadraticCurveTo(30, 12, 32, 20); g.quadraticCurveTo(30, 28, 18, 40); g.quadraticCurveTo(6, 28, 4, 20); g.quadraticCurveTo(6, 12, 18, 2); g.closePath(); }, 1.2);
      g.strokeStyle = state ? 'rgba(255,255,255,0.95)' : 'rgba(200,225,240,0.6)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(12, 12); g.lineTo(10, 22); g.stroke();
      if (state) { g.fillStyle = '#fff'; g.beginPath(); g.arc(18, 20, 3, 0, TAU); g.fill(); }
      break;
    case 'pillar':
      if (state === 0) {
        shape(hg(6, 30, '#b0aac0', '#8a8498', '#5a5468'), () => { g.roundRect(6, 8, 24, 80, 2); });
        g.strokeStyle = 'rgba(37,26,49,0.4)'; g.lineWidth = 0.8; for (const x of [12, 18, 24]) { g.beginPath(); g.moveTo(x, 12); g.lineTo(x, 84); g.stroke(); }
        shape(vg(0, 10, '#c8c2d6', '#8a8498'), () => { g.roundRect(2, 0.5, 32, 9, 3); }); shape(vg(86, 96, '#a09ab0', '#6a647a'), () => { g.roundRect(2, 86, 32, 9.5, 3); });
        g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(4, 1.6, 28, 0.9);
      } else {
        shape(vg(78, 96, '#9a94a8', '#5a5468'), () => { g.moveTo(2, 95.5); g.lineTo(3, 82); g.lineTo(10, 76); g.lineTo(16, 80); g.lineTo(24, 74); g.lineTo(33, 82); g.lineTo(34, 95.5); g.closePath(); });
        shape('#8a8498', () => { g.moveTo(8, 72); g.lineTo(17, 68); g.lineTo(19, 77); g.lineTo(9, 79); g.closePath(); }, 0.9);
      }
      break;
    case 'guard': case 'statue': {
      const W = sz[0], cx = W / 2, stoneC = k === 'guard' ? '#9a9aa4' : '#8a8a94';
      shape(vg(sz[1] - 6, sz[1], '#8a8a92', '#55555e'), () => { g.roundRect(cx - 10, sz[1] - 6, 20, 5.6, 2); });
      shape(hg(cx - 9, cx + 9, shade(stoneC, 1.25), stoneC, shade(stoneC, 0.7)), () => { g.moveTo(cx - 8, sz[1] - 6); g.quadraticCurveTo(cx - 10, 18, cx, 15); g.quadraticCurveTo(cx + 10, 18, cx + 8, sz[1] - 6); g.closePath(); });
      shape(vg(2, 18, shade(stoneC, 1.3), shade(stoneC, 0.8)), () => { g.ellipse(cx, 10, 7.2, 7.2, 0, 0, TAU); });
      const horn = (x: number, s: number) => shape(vg(-1, 6, '#f2ead8', '#b8ac94'), () => { g.moveTo(x - 1.6, 5.4); g.quadraticCurveTo(x - 0.5 * s, 1, x + 1.5 * s, -0.2); g.quadraticCurveTo(x + 0.6 * s, 2.6, x + 1.6, 5.4); g.closePath(); }, 0.7);
      horn(cx - 3.6, -1); if (k === 'statue') horn(cx + 3.6, 1);
      g.strokeStyle = 'rgba(37,26,49,0.5)'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(cx - 2, 22); g.lineTo(cx + 1, 28); g.lineTo(cx - 1, 33); g.stroke();
      break;
    }
  }
  decorCache.set(key, c); return c;
}

let lightmap: Lightmap | null = null;
const warmed = new WeakSet<RoomRT>();

// ---------------------------------------------------------------- tło: obraz planety, chmury, paralaksa, mgiełka
/**
 * Warstwy tła skalowane raz do rozdzielczości ekranu (wysoka jakość), a w każdej klatce tylko kopiowane 1:1
 * na pozycje wyrównane do pikseli urządzenia — bez kosztownego resamplingu (renderowanie programowe trzymało ok. 45 FPS).
 */
const prescaledCache = new WeakMap<object, { tag: string; c: HTMLCanvasElement }>();
function prescaled(key: object, tag: string, w: number, h: number, s: number, paint: (c: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const t = `${tag}|${w}|${h}|${s}`; const hit = prescaledCache.get(key);
  if (hit && hit.tag === t) return hit.c;
  const c = makeCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))) as HTMLCanvasElement;
  const x = c.getContext('2d')!; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.scale(c.width / w, c.height / h); paint(x);
  prescaledCache.set(key, { tag: t, c }); return c;
}
function blit(ctx: CanvasRenderingContext2D, c: HTMLCanvasElement, x: number, y: number, w: number, h: number, s: number): void {
  ctx.drawImage(c, Math.round(x * s) / s, Math.round(y * s) / s, w, h);
}
function drawBackground(w: World, g: Gfx): void {
  const ctx = g.ctx; const room = w.rt.room; const theme = WORLDS[room.world] ?? WORLDS[1]; const s = g.scale;
  ctx.imageSmoothingEnabled = false;
  // daleki plan: obraz planety z lekką paralaksą (ograniczoną — bez odsłaniania brzegów) + wtopiona mgiełka perspektywy powietrznej
  const bg = hdBackground(room.world) ?? skyImage(room.world, room.dark);
  const zoom = 1.06, BW = VW * zoom, BH = VH * zoom, ex = BW - VW, ey = BH - VH;
  const fx = Math.max(0, Math.min(1, g.camX / Math.max(1, room.w * TILE - VW))), fy = Math.max(0, Math.min(1, g.camY / Math.max(1, room.h * TILE - VH)));
  const far = prescaled(bg, `bg:${room.dark ? 1 : 0}:${theme.sky2}`, BW, BH, s, (c) => {
    c.drawImage(bg, 0, 0, BW, BH);
    // mgiełka oddzielająca tło od pierwszego planu (postacie i pociski zawsze czytelne); przesunięcie paralaksy ≤ 6% — niezauważalne
    const haze = c.createLinearGradient(0, 0, 0, BH); const hz = room.dark ? 'rgba(6,8,24,' : `rgba(${hexRgb(theme.sky2)},`;
    haze.addColorStop(0, hz + (room.dark ? '0.10)' : '0.06)')); haze.addColorStop(0.55, hz + (room.dark ? '0.18)' : '0.16)')); haze.addColorStop(1, hz + (room.dark ? '0.28)' : '0.30)'));
    c.fillStyle = haze; c.fillRect(0, 0, BW, BH);
  });
  blit(ctx, far, -fx * ex, -fy * ey, BW, BH, s);
  const clouds = cloudLayer(room.world);
  if (clouds && !room.dark) {
    const cw = lw(clouds), ch = lh(clouds); const cc = prescaled(clouds, 'cl', cw, ch, s, (c) => c.drawImage(clouds, 0, 0, cw, ch));
    const ox = -((g.camX * 0.05 + w.time * 4) % cw + cw) % cw; for (const dx of [0, cw]) if (ox + dx < VW) blit(ctx, cc, ox + dx, 10, cw, ch, s);
  }
  // trzy warstwy paralaksy z płynnym (subpikselowym względem świata) przesunięciem
  const parF = [0.12, 0.25, 0.45];
  for (let l = 0; l < 3; l++) {
    const img = parallaxLayer(room.world, l as 0 | 1 | 2); const ih = lh(img);
    const pc = prescaled(img, 'px', VW, ih, s, (c) => c.drawImage(img, 0, 0, VW, ih));
    const ox = -((g.camX * parF[l]) % 640 + 640) % 640; const oy = -(g.camY * 0.12 * (l + 1)) / 3 - 6;
    ctx.globalAlpha = room.dark ? 0.55 : 0.9;
    for (const dx of [0, 640]) if (ox + dx < VW && ox + dx + VW > 0) blit(ctx, pc, ox + dx, oy, VW, ih, s);
    ctx.globalAlpha = 1;
  }
}
function hexRgb(h: string): string { const n = parseInt(h.replace('#', ''), 16); return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`; }

export function drawWorld(w: World, g: Gfx): void {
  const rt = w.rt; const room = rt.room;
  const ctx = g.ctx; const calm = calmOf(w);
  if (!warmed.has(rt)) { warmed.add(rt); prewarmWorld(room.world, rt.grid); }
  updateFx(w);
  let sx = 0, sy = 0;
  if (w.shakeT > 0 && !w.opts.settings.reduceShake) { const k = Math.min(1, w.shakeT / 0.3); sx = (Math.random() - 0.5) * w.shakeA * 2 * k; sy = (Math.random() - 0.5) * w.shakeA * 2 * k; } else if (w.shakeT <= 0) w.shakeA = 0;
  g.camX = Math.round(w.cam.x + sx); g.camY = Math.round(w.cam.y + sy);
  const fr = Math.floor(w.time * 6) & 1;

  drawBackground(w, g);

  // teren statyczny (bufory chunków) + kafle animowane
  drawTerrain(ctx, rt, rt.grid, room.world, g.camX, g.camY, VW, VH, g.scale);
  drawDynamicTiles(w, g);
  const hasWater = drawWater(w, g);

  // elementy tła
  for (const d of rt.decor) { const im = decorImg(d.k, d.state); if (im) g.spr(im, d.x - lw(im) / 2, d.y - lh(im)); }
  for (const s of rt.signs) g.spr(signSprite(s.symbol), s.x - 12, s.y - 32);
  for (const l of rt.lamps) g.spr(lampSprite(calm ? 0 : fr), l.x - 8, l.y - 40);
  for (const l of rt.lanterns) g.spr(lanternSprite(l.lit), l.x - 10, l.y - 28);
  for (const c of rt.checkpoints) g.spr(checkpointSprite(c.on, calm ? 0 : fr), c.x - 12, c.y - 56);
  for (const e of rt.exits) if (!rt.boss || rt.boss.dead) g.spr(exitSprite(true, calm ? 0 : fr), e.x - 32, e.y - 84);
  for (const e of rt.ecos) g.spr(ecoportSprite(e.broken, calm ? 0 : fr), e.x - 24, e.y - 64);
  for (const s of rt.statues) {
    if (s.freed) { if (s.t < 2.5) { s.t += 1 / 60; g.spr(freedSprite(), s.x - 16 + s.t * 40, s.y - 44, { alpha: Math.max(0, 1 - s.t / 2.5) }); } }
    else g.spr(statueSprite(false, s.idx), s.x - 16, s.y - 44);
  }
  for (const s of rt.switches) g.spr(switchSprite(s.style, s.on), s.x - 14, s.y - 36);
  for (const c of rt.cables) if (c.revealed) drawCableLine(w, g, c);
  for (const c of rt.cables) if (c.revealed) {
    g.spr(cableSprite(c.color, c.face, 0), c.tx * TILE, c.ty * TILE - (c.face === 'up' ? 6 : 0));
    if (c.symbol !== undefined) g.spr(signSprite(c.symbol), c.tx * TILE + 4, c.ty * TILE - 42, { w: 24, h: 32 });
    if (c.locked || c.color === 'black') lockBadge(g, c.tx * TILE + 16, c.ty * TILE - 10);
  }
  for (const c of rt.crates) if (c.revealed) g.spr(crateSprite(c.hidden, c.used), c.tx * TILE, c.ty * TILE - (c.bump > 0 ? 5 : 0));
  for (const pl of rt.plats) drawPlatform(w, g, pl);

  // przedmioty
  for (const it of rt.items) drawItem(w, g, it);

  // wrogowie
  for (const e of rt.enemies) drawEnemy(g, e, w);
  // boss
  if (rt.boss) {
    const b = rt.boss; const S = BOSS_SIZE[b.id];
    const flick = !calm && Math.floor(w.time * 20) % 2 === 0;
    const mode = b.hurt > 0 && flick ? 1 : (b.st === 'stuck' || b.st === 'landed' || b.st === 'exposed' ? 2 : 0);
    const hide = b.dead && !calm && Math.floor(w.time * 18) % 2 === 0;
    const hurtShake = calm && b.hurt > 0 ? Math.sin(w.time * 60) * 1.5 : 0;
    if (!hide) g.spr(bossSprite(b.id, Math.floor(b.f * 5), mode), b.b.x + b.b.w / 2 - S.w / 2 + hurtShake, b.b.y + b.b.h - S.h, { flip: b.dir < 0, alpha: b.dead ? Math.max(0.2, b.deadT / 2.4) : 1 });
    if (b.st === 'windup' || b.st === 'aim') { const a = calm ? 0.85 : 0.6 + 0.4 * Math.sin(w.time * 30); warnBar(g, b.b.x - 4, b.b.y - 22, b.b.w + 8, a); }
  }

  // gracze
  const solo = !w.session.coop;
  if (solo) { const p = w.players[0]; const other = p.brother === 'M' ? 'D' : 'M'; const tr = p.trail[Math.max(0, p.trail.length - 28)]; if (tr && !p.dead) g.spr(heroSprite(other, 'idle', false, false), tr.x - HERO_W / 2, tr.y - HERO_H, { alpha: 0.55, flip: p.face < 0 }); if (tr) g.spr(companionSprite(calm ? 0 : Math.floor(w.time * 8)), tr.x - 8, tr.y - 66 + Math.sin(w.time * 5) * 3); }
  for (const p of w.players) drawSwingArc(g, w, p);
  for (const p of w.players) drawPlayer(g, p, w);

  // pociski, wiązki
  for (const pr of w.projs) {
    switch (pr.kind) {
      case 'spark': if (!calm) glowAt(ctx, pr.x - g.camX, pr.y - g.camY, 14, '#7fd6ff', 0.6); g.spr(sparkSprite(Math.floor(w.time * (calm ? 6 : 20))), pr.x - 7, pr.y - 7); break;
      case 'pulse': g.spr(pulseSprite(), pr.x - 6, pr.y - 6); break;
      case 'needle': { const a = Math.atan2(pr.vy, pr.vx); ctx.save(); ctx.translate(pr.x - g.camX, pr.y - g.camY); ctx.rotate(a); ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-4, -2); ctx.lineTo(-4, 2); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#f4f0d0'; ctx.beginPath(); ctx.moveTo(4, 0); ctx.lineTo(-3.2, -1.1); ctx.lineTo(-3.2, 1.1); ctx.closePath(); ctx.fill(); ctx.restore(); break; }
      case 'rock': case 'scrap': g.spr(rockSprite(), pr.x - 9, pr.y - 9, { rot: w.time * 4 }); break;
      case 'wave': { const x0 = pr.x - pr.r - g.camX, y0 = pr.y - 12 - g.camY; ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(x0 - 0.8, y0 - 0.8, pr.r * 2 + 1.6, 27.6, 6); ctx.fill(); ctx.fillStyle = '#e8c070'; ctx.beginPath(); ctx.roundRect(x0, y0, pr.r * 2, 26, 5.5); ctx.fill(); ctx.fillStyle = '#fff3c0'; ctx.beginPath(); ctx.roundRect(x0 + 2, y0 + 4, pr.r * 2 - 4, 8, 3); ctx.fill(); break; }
      case 'gust': ctx.strokeStyle = 'rgba(223,232,240,0.6)'; ctx.lineWidth = 2; ctx.lineCap = 'round'; for (let i = 0; i < 6; i++) { const x = pr.x + pr.vx * 0.06 * i - g.camX, y = pr.y - 30 + i * 9 - g.camY; ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 13, y - 3, x + 26, y); ctx.stroke(); } break;
      default: g.spr(bubbleSprite(), pr.x - 5, pr.y - 5);
    }
  }
  for (const b of w.beams) {
    const x0 = b.dir > 0 ? b.x : b.x - b.len;
    if (b.warn) { if (calm) g.rect(x0, b.y - 1, b.len, 2, '#ff6a8a', 0.55); else if (Math.floor(w.time * 16) % 2 === 0) g.rect(x0, b.y - 1, b.len, 2, '#ff6a8a', 0.8); }
    else { const col = b.owner === -2 ? '#7fd6ff' : '#c8a0ff'; g.rect(x0, b.y - 7, b.len, 14, col, 0.35); g.rect(x0, b.y - 3, b.len, 6, '#fff', calm ? 0.6 : 0.85); }
  }
  for (const m of rt.decor) if (m.k === 'mirror' && m.state === 1) g.rect(m.x - 2, m.y - 60, 4, 4, '#fff', calm ? 0.8 : 0.8 + 0.2 * Math.sin(w.time * 10));
  // cząsteczki logiki gry (wybuchy z World) — miękkie krążki zamiast kwadratów
  for (const pt of w.parts) { ctx.globalAlpha = Math.min(1, pt.life / pt.max * 1.5); ctx.fillStyle = pt.color; ctx.beginPath(); ctx.arc(pt.x - g.camX + pt.size / 2, pt.y - g.camY + pt.size / 2, pt.size * 0.62, 0, TAU); ctx.fill(); }
  ctx.globalAlpha = 1;
  drawParticles(w, g);

  // deszcz
  for (const r of rt.rains) {
    const camMid = g.camX + VW / 2; if (camMid < r.x0 - VW / 2 || camMid > r.x1 + VW / 2) continue;
    ctx.globalAlpha = 0.55; ctx.fillStyle = '#cfe6ff';
    for (let i = 0; i < 70; i++) { const x = (i * 97 + (w.time * 40)) % VW, y = (w.time * 420 + i * 53) % VH; ctx.fillRect(Math.round(x), Math.round(y), 1, 7); }
    ctx.globalAlpha = 1;
  }

  // oświetlenie: ciemne pokoje i Night Shift
  if (room.dark || w.opts.night) drawLighting(w, g, room.dark);
  if (room.world === 4 || hasWater) { ctx.globalAlpha = 0.1; ctx.fillStyle = '#2d80b4'; ctx.fillRect(0, 0, VW, VH); ctx.globalAlpha = 1; }
  if (w.flash > 0) { ctx.globalAlpha = calm ? Math.min(0.1, w.flash * 0.4) : Math.min(0.5, w.flash * 2); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, VW, VH); ctx.globalAlpha = 1; }
}

function lockBadge(g: Gfx, x: number, y: number): void {
  const ctx = g.ctx; const sx = x - g.camX, sy = y - g.camY;
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(sx - 5.5, sy - 3.5, 11, 9, 2); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(sx, sy - 3.5, 3.4, Math.PI, TAU); ctx.stroke();
  ctx.strokeStyle = '#c9ced6'; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.fillStyle = '#e0443a'; ctx.beginPath(); ctx.roundRect(sx - 4.8, sy - 2.8, 9.6, 7.6, 1.6); ctx.fill();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(sx, sy + 0.4, 1.2, 0, TAU); ctx.fill(); ctx.fillRect(sx - 0.5, sy + 0.6, 1, 2.6);
}
function warnBar(g: Gfx, x: number, y: number, w: number, a: number): void {
  const ctx = g.ctx; ctx.globalAlpha = a;
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(x - g.camX - 0.8, y - g.camY - 0.8, w + 1.6, 6.6, 3); ctx.fill();
  ctx.fillStyle = '#ff4a3a'; ctx.beginPath(); ctx.roundRect(x - g.camX, y - g.camY, w, 5, 2.5); ctx.fill();
  ctx.globalAlpha = 1;
}

function drawLighting(w: World, g: Gfx, dark: boolean): void {
  if (!lightmap) lightmap = new Lightmap(VW, VH);
  const L = lightmap; const calm = calmOf(w); const t = w.time; const rt = w.rt;
  const cx = (x: number) => x - g.camX, cy = (y: number) => y - g.camY;
  const flick = (seed: number) => (calm ? 0 : Math.sin(t * 7 + seed) * 0.04 + Math.sin(t * 13.3 + seed * 2) * 0.03);
  L.begin();
  for (const p of w.players) if (!p.dead) {
    const b = p.mv.body; L.add(cx(b.x + b.w / 2), cy(b.y + b.h / 2), dark ? 128 : 84, 0.95);
    if (p.upg[p.brother].coil) L.add(cx(b.x + b.w / 2), cy(b.y - 2), 42, 0.8, '#7fd6ff');
  }
  for (const l of rt.lanterns) if (l.lit) L.add(cx(l.x), cy(l.y - 14), 150 * (1 + flick(l.x)), 1, '#ffd98a');
  for (const l of rt.lamps) L.add(cx(l.x), cy(l.y - 34), 120 * (1 + flick(l.y)), 1, '#fff0a0');
  for (const c of rt.checkpoints) if (c.on) L.add(cx(c.x), cy(c.y - 40), 90, 0.9, '#8aff9a');
  for (const e of rt.exits) L.add(cx(e.x), cy(e.y - 40), 100, 0.9, '#fff3a0');
  for (const it of rt.items) if (it.kind === 'star' || it.kind === 'golden') L.add(cx(it.x), cy(it.y), 50, 0.8, '#ffd23f');
  for (const p of w.projs) if (p.kind === 'spark' || p.kind === 'pulse') L.add(cx(p.x), cy(p.y), 50, 0.9, p.kind === 'spark' ? '#7fd6ff' : '#c8a0ff');
  for (const c of rt.cables) if (c.revealed) {
    const pu = cablePulse(w, c); const a = calm ? 0.55 : 0.6 + 0.2 * Math.sin(t * 4 + c.tx);
    L.add(cx(c.tx * TILE + 16), cy(c.ty * TILE + (c.face === 'up' ? -4 : 36)), 48, a, pu.col);
    L.add(cx(pu.x), cy(pu.y), 30, calm ? 0.4 : 0.7, pu.col);
  }
  for (const b of w.beams) if (!b.warn) L.add(cx(b.dir > 0 ? b.x + b.len / 2 : b.x - b.len / 2), cy(b.y), Math.min(160, b.len / 2 + 30), 0.7, b.owner === -2 ? '#7fd6ff' : '#c8a0ff');
  L.apply(g.ctx, dark ? 'rgba(4,6,20,0.85)' : 'rgba(10,16,52,0.42)', calm ? 0.3 : dark ? 0.75 : 0.55);
}


function drawEnemy(g: Gfx, e: Enemy, w: World): void {
  const calm = calmOf(w);
  const state = ['stun', 'flipped', 'shellOff', 'retract', 'closed', 'land', 'rest'].includes(e.st) || (e.kind === 'rogopnacze' && e.st === 'up') || (e.kind === 'rogoroza' && e.st === 'closed') ? 1 : 0;
  let img = enemySprite(e.kind, Math.floor(e.f * 6), state);
  if (e.hurt > 0) { if (calm) img = tint(img, '#ffffff', 0.5); else if (Math.floor(w.time * 30) % 2 === 0) img = tint(img, '#ffffff', 0.9); }
  if (e.stun > 0) img = tint(img, '#7fd6ff', 0.5);
  const x = e.b.x + e.b.w / 2 - lw(img) / 2, y = e.b.y + e.b.h - lh(img) + 3;
  // cień kontaktowy dla wrogów naziemnych
  if (!e.flying && !e.dead && e.grounded) { const ctx = g.ctx; ctx.fillStyle = 'rgba(20,10,30,0.2)'; ctx.beginPath(); ctx.ellipse(e.b.x + e.b.w / 2 - g.camX, e.b.y + e.b.h - g.camY - 0.5, e.b.w * 0.55, 2, 0, 0, TAU); ctx.fill(); }
  g.spr(img, x, y, { flip: e.dir < 0, alpha: e.dead ? Math.max(0, e.deadT / 0.8) : 1, rot: e.dead ? e.deadT * 6 : 0 });
  if (e.st === 'alert' || e.st === 'flash' || e.st === 'open') alertMark(g, e.b.x + e.b.w / 2, y - 6);
  void LOOK;
}
/** znak ostrzeżenia „!” w dymku (nie tylko kolor — kształt) */
function alertMark(g: Gfx, x: number, y: number): void {
  const ctx = g.ctx; const sx = x - g.camX, sy = y - g.camY;
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(sx - 4.5, sy - 9.5, 9, 13, 3); ctx.fill();
  ctx.fillStyle = '#ff4a3a'; ctx.beginPath(); ctx.roundRect(sx - 3.8, sy - 8.8, 7.6, 11.6, 2.4); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(sx - 1, sy - 7.2, 2, 5.4, 1); ctx.fill(); ctx.beginPath(); ctx.arc(sx, sy + 0.6, 1.1, 0, TAU); ctx.fill();
}

export function heroFrameFor(p: PlayerEnt): HeroFrame {
  const mv = p.mv, b = mv.body;
  if (p.dead || p.hurtT > 0) return 'hurt';
  if (p.atk.phase !== 'none') return 'attack';
  if (mv.hang || mv.ledge) return 'hang';
  if (mv.climbing) return Math.abs(b.vy) < 5 && Math.abs(b.vx) < 5 ? 'climb0' : Math.floor(p.anim * 7) % 2 ? 'climb1' : 'climb0';
  if (mv.swimming) return 'swim';
  if (!b.onGround) { if (mv.pounding) return 'pound'; if (mv.wallSlide) return 'wall'; if (mv.gliding) return 'glide'; return b.vy > 90 ? 'fall' : 'jump'; }
  if (mv.rolling) return (['roll0', 'roll1', 'roll2', 'roll3'] as const)[Math.floor(p.anim * 14) & 3];
  if (mv.duck) return 'crouch';
  if (Math.abs(b.vx) > 12) return Math.floor(p.anim * (Math.abs(b.vx) > 200 ? 12 : 8)) % 2 ? 'walk1' : 'walk0';
  return 'idle';
}

function drawPlayer(g: Gfx, p: PlayerEnt, w: World): void {
  if (p.downed || (p.tele && p.tele.t < 0.3)) return;
  const b = p.mv.body; const U = p.upg[p.brother]; const calm = calmOf(w); const ctx = g.ctx;
  let img = heroSprite(p.brother, heroFrameFor(p), U.shield, w.opts.night);
  // skamienienie: ≥35% pęknięcia i przygaszenie, ≥65% mocniej, posąg (co-op) — pełny kamień z obrysem
  const tier = p.statue > 0 || p.petrify >= 100 ? 3 : p.petrify >= 65 ? 2 : p.petrify >= 35 ? 1 : 0;
  if (tier) img = stoneOf(img, tier as 1 | 2 | 3);
  if (p.tele) img = tint(img, '#fff', 0.8);
  const inv = p.invuln > 0 && !p.tele && p.statue <= 0;
  const alpha = inv ? (calm ? 0.62 : Math.floor(w.time * 20) % 2 === 0 ? 0.35 : 1) : 1;
  const mx = b.x + b.w / 2 - g.camX;
  if (U.star > 0) glowAt(ctx, mx, b.y + b.h / 2 - g.camY, 46, '#ffe27a', calm ? 0.45 : 0.5 + 0.2 * Math.sin(w.time * 6));
  // cień kontaktowy
  if (b.onGround && !p.dead) { ctx.fillStyle = 'rgba(20,10,30,0.22)'; ctx.beginPath(); ctx.ellipse(mx, b.y + b.h - g.camY - 0.5, 9, 2, 0, 0, TAU); ctx.fill(); }
  drawHeroFx(g, w, p, img, alpha);
  if (U.shield && !p.dead) g.spr(shieldSprite(), b.x + b.w / 2 - 20, b.y + b.h / 2 - 26, { alpha: calm ? 0.4 : 0.35 + 0.15 * Math.sin(w.time * 6) });
  if (U.coil && !p.dead) {     // mały generator na ramieniu
    const x = mx - 3 * p.face, y = b.y - g.camY - 3;
    ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(x - 3.4, y - 3.4, 6.8, 6.8, 2); ctx.fill();
    ctx.fillStyle = '#5a6c78'; ctx.beginPath(); ctx.roundRect(x - 2.8, y - 2.8, 5.6, 5.6, 1.6); ctx.fill();
    ctx.fillStyle = '#9fe4ff'; ctx.beginPath(); ctx.arc(x, y, 1.5, 0, TAU); ctx.fill();
    glowAt(ctx, x, y, 8, '#7fd6ff', calm ? 0.3 : 0.45 + 0.15 * Math.sin(w.time * 9));
  }
  if (U.magnet > 0 && !p.dead) { const x = mx, y = b.y - g.camY - 12; ctx.strokeStyle = INK; ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(x, y, 4, Math.PI, 0); ctx.stroke(); ctx.strokeStyle = '#d6403a'; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = '#e8ecf2'; ctx.fillRect(x - 5, y - 0.2, 2, 2); ctx.fillRect(x + 3, y - 0.2, 2, 2); }
  if (w.session.coop) g.text(p.idx === 0 ? '1P' : '2P', b.x + b.w / 2 - g.camX, b.y - 16 - g.camY, { size: 6, align: 'center', color: p.idx === 0 ? '#ff8a7a' : '#8aff9a' });
}
