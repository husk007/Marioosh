/**
 * Warstwa oświetlenia 2D (lightmapa): ciemność w połowie rozdzielczości (miękkie krawędzie po skalowaniu),
 * z której źródła światła „wycinają” miękkie gradienty radialne, plus kolorowa poświata dodawana addytywnie.
 * Używana w ciemnych pokojach i w trybie Night Shift.
 */
import { makeCanvas } from './gfx';

const RES = 0.5;                         // lightmapa w połowie rozdzielczości wirtualnej
const SPR = 128;
const sprites = new Map<string, HTMLCanvasElement>();
/** miękki „krążek” światła: kolor → przezroczystość (krzywa wygładzona, bez twardego brzegu) */
function lightSprite(col: string): HTMLCanvasElement {
  let c = sprites.get(col); if (c) return c;
  c = makeCanvas(SPR, SPR); const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(SPR / 2, SPR / 2, 0, SPR / 2, SPR / 2, SPR / 2);
  gr.addColorStop(0, col); gr.addColorStop(0.25, withAlpha(col, 0.85)); gr.addColorStop(0.55, withAlpha(col, 0.4)); gr.addColorStop(0.8, withAlpha(col, 0.12)); gr.addColorStop(1, withAlpha(col, 0));
  g.fillStyle = gr; g.fillRect(0, 0, SPR, SPR);
  sprites.set(col, c); return c;
}
function withAlpha(col: string, a: number): string {
  if (col.startsWith('#')) { const n = parseInt(col.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }
  const m = col.match(/[\d.]+/g) ?? ['255', '255', '255', '1']; return `rgba(${m[0]},${m[1]},${m[2]},${a * (m[3] !== undefined ? +m[3] : 1)})`;
}

export interface Light { x: number; y: number; r: number; a: number; col?: string }

export class Lightmap {
  private c: HTMLCanvasElement; private g: CanvasRenderingContext2D;
  private lights: Light[] = [];
  constructor(private vw: number, private vh: number) {
    this.c = makeCanvas(Math.ceil(vw * RES), Math.ceil(vh * RES));
    this.g = this.c.getContext('2d')!;
  }
  begin(): void { this.lights.length = 0; }
  /** źródło światła w przestrzeni ekranu: promień r, siła a (0..1), opcjonalna barwa poświaty */
  add(x: number, y: number, r: number, a = 1, col?: string): void {
    if (x + r < 0 || y + r < 0 || x - r > this.vw || y - r > this.vh || a <= 0) return;
    this.lights.push({ x, y, r, a, col });
  }
  /**
   * Nakłada ciemność `ambient` (np. 'rgba(4,6,20,0.88)') z wyciętymi światłami, a potem addytywną kolorową poświatę.
   * `glow` — siła poświaty (0 = bez; ograniczenie błysków obniża ją w wywołującym).
   */
  apply(ctx: CanvasRenderingContext2D, ambient: string, glow: number): void {
    const g = this.g;
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.clearRect(0, 0, this.c.width, this.c.height);
    g.fillStyle = ambient; g.fillRect(0, 0, this.c.width, this.c.height);
    g.globalCompositeOperation = 'destination-out';
    const white = lightSprite('#ffffff');
    for (const L of this.lights) { g.globalAlpha = Math.min(1, L.a); g.drawImage(white, (L.x - L.r) * RES, (L.y - L.r) * RES, L.r * 2 * RES, L.r * 2 * RES); }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    const prevS = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';   // miękki gradient — dwuliniowe skalowanie wystarcza i jest tanie
    ctx.drawImage(this.c, 0, 0, this.vw, this.vh);
    if (glow > 0) {
      const op = ctx.globalCompositeOperation; ctx.globalCompositeOperation = 'lighter';
      for (const L of this.lights) if (L.col) { ctx.globalAlpha = Math.min(1, L.a * glow); const r = L.r * 0.75; ctx.drawImage(lightSprite(L.col), L.x - r, L.y - r, r * 2, r * 2); }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = op;
    }
    ctx.imageSmoothingEnabled = prevS;
  }
}

/** pojedyncza addytywna poświata (np. impuls na przewodzie, aureola złotej puszki) */
export function glowAt(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, col: string, a: number): void {
  if (a <= 0) return;
  const op = ctx.globalCompositeOperation, pa = ctx.globalAlpha, ps = ctx.imageSmoothingEnabled;
  ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.min(1, a); ctx.imageSmoothingEnabled = true;
  ctx.drawImage(lightSprite(col), x - r, y - r, r * 2, r * 2);
  ctx.globalCompositeOperation = op; ctx.globalAlpha = pa; ctx.imageSmoothingEnabled = ps;
}
