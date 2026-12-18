/**
 * Lekki, czysto wizualny system cząsteczek (pula w tablicach typowanych, bez alokacji w pętli).
 * Nie należy do stanu gry — nie wpływa na fizykę ani determinizm (używa Math.random wyłącznie do wyglądu).
 */
export const PK = { Dust: 0, Drop: 1, Spark: 2, Shard: 3, Bubble: 4, Mote: 5 } as const;
export type PKind = (typeof PK)[keyof typeof PK];

const INK = '#251a31';
const TAU = Math.PI * 2;

export class Particles {
  readonly cap: number;
  n = 0;
  private x: Float32Array; private y: Float32Array; private vx: Float32Array; private vy: Float32Array;
  private life: Float32Array; private max: Float32Array; private size: Float32Array; private rot: Float32Array; private vr: Float32Array;
  private grav: Float32Array; private drag: Float32Array; private kind: Uint8Array; private col: string[];

  constructor(cap = 420) {
    this.cap = cap;
    const f = () => new Float32Array(cap);
    this.x = f(); this.y = f(); this.vx = f(); this.vy = f(); this.life = f(); this.max = f(); this.size = f(); this.rot = f(); this.vr = f(); this.grav = f(); this.drag = f();
    this.kind = new Uint8Array(cap); this.col = new Array<string>(cap).fill('#fff');
  }

  clear(): void { this.n = 0; }

  spawn(kind: PKind, x: number, y: number, vx: number, vy: number, life: number, size: number, col: string, grav = 0, drag = 0): void {
    let i = this.n;
    if (i >= this.cap) { i = (Math.random() * this.cap) | 0; } else this.n++;     // pełna pula: nadpisz losową
    this.kind[i] = kind; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.life[i] = life; this.max[i] = life;
    this.size[i] = size; this.col[i] = col; this.grav[i] = grav; this.drag[i] = drag; this.rot[i] = Math.random() * TAU; this.vr[i] = (Math.random() - 0.5) * 14;
  }

  /** wiele cząsteczek naraz w stożku kierunkowym (kąt w radianach, rozrzut) */
  burst(kind: PKind, n: number, x: number, y: number, o: { ang?: number; spread?: number; speed?: [number, number]; life?: [number, number]; size?: [number, number]; col: string | string[]; grav?: number; drag?: number; jx?: number; jy?: number }): void {
    const ang = o.ang ?? -Math.PI / 2, spread = o.spread ?? TAU;
    const [s0, s1] = o.speed ?? [40, 120], [l0, l1] = o.life ?? [0.3, 0.6], [z0, z1] = o.size ?? [1.5, 3];
    for (let k = 0; k < n; k++) {
      const a = ang + (Math.random() - 0.5) * spread, s = s0 + Math.random() * (s1 - s0);
      const c = Array.isArray(o.col) ? o.col[(Math.random() * o.col.length) | 0] : o.col;
      this.spawn(kind, x + (Math.random() - 0.5) * (o.jx ?? 0), y + (Math.random() - 0.5) * (o.jy ?? 0), Math.cos(a) * s, Math.sin(a) * s, l0 + Math.random() * (l1 - l0), z0 + Math.random() * (z1 - z0), c, o.grav ?? 0, o.drag ?? 0);
    }
  }

  update(dt: number): void {
    if (dt <= 0) return;
    let j = 0;
    for (let i = 0; i < this.n; i++) {
      const l = this.life[i] - dt; if (l <= 0) continue;
      const d = Math.exp(-this.drag[i] * dt);
      const vx = this.vx[i] * d, vy = (this.vy[i] + this.grav[i] * dt) * d;
      // kompaktowanie w miejscu: żywe cząsteczki przesuwamy na początek tablic
      this.x[j] = this.x[i] + vx * dt; this.y[j] = this.y[i] + vy * dt; this.vx[j] = vx; this.vy[j] = vy; this.life[j] = l; this.max[j] = this.max[i];
      this.size[j] = this.size[i]; this.rot[j] = this.rot[i] + this.vr[i] * dt; this.vr[j] = this.vr[i]; this.grav[j] = this.grav[i]; this.drag[j] = this.drag[i];
      this.kind[j] = this.kind[i]; this.col[j] = this.col[i];
      j++;
    }
    this.n = j;
  }

  /**
   * Rysuje cząsteczki. `calm` (ograniczenie błysków): iskry bez mieszania addytywnego i bez migotania.
   */
  draw(ctx: CanvasRenderingContext2D, camX: number, camY: number, calm: boolean, vw: number, vh: number): void {
    if (!this.n) return;
    const prevA = ctx.globalAlpha, prevOp = ctx.globalCompositeOperation;
    // 1) zwykłe (kurz, krople, odłamki, bąble)
    for (let i = 0; i < this.n; i++) {
      const k = this.kind[i]; if (k === PK.Spark || k === PK.Mote) continue;
      const x = this.x[i] - camX, y = this.y[i] - camY; if (x < -20 || y < -20 || x > vw + 20 || y > vh + 20) continue;
      const t = this.life[i] / this.max[i], s = this.size[i];
      switch (k) {
        case PK.Dust: {
          const r = s * (1.6 - t * 0.9);
          ctx.globalAlpha = Math.min(1, t * 1.6) * 0.55; ctx.fillStyle = this.col[i];
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
          ctx.globalAlpha *= 0.6; ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.35, r * 0.45, 0, TAU); ctx.fill();
          break;
        }
        case PK.Drop: {
          ctx.globalAlpha = Math.min(1, t * 2);
          const a = Math.atan2(this.vy[i], this.vx[i]);
          ctx.save(); ctx.translate(x, y); ctx.rotate(a);
          ctx.fillStyle = INK; ctx.beginPath(); ctx.ellipse(0, 0, s * 1.5 + 0.4, s * 0.75 + 0.4, 0, 0, TAU); ctx.fill();
          ctx.fillStyle = this.col[i]; ctx.beginPath(); ctx.ellipse(0, 0, s * 1.5, s * 0.75, 0, 0, TAU); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.arc(s * 0.4, -s * 0.25, s * 0.3, 0, TAU); ctx.fill();
          ctx.restore();
          break;
        }
        case PK.Shard: {
          ctx.globalAlpha = Math.min(1, t * 2.5);
          ctx.save(); ctx.translate(x, y); ctx.rotate(this.rot[i]);
          ctx.fillStyle = this.col[i]; ctx.strokeStyle = INK; ctx.lineWidth = 0.6;
          ctx.beginPath(); ctx.moveTo(-s, -s * 0.4); ctx.lineTo(s * 0.2, -s); ctx.lineTo(s, s * 0.3); ctx.lineTo(-s * 0.3, s * 0.8); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.beginPath(); ctx.moveTo(-s * 0.6, -s * 0.4); ctx.lineTo(s * 0.1, -s * 0.75); ctx.lineTo(0, -s * 0.2); ctx.closePath(); ctx.fill();
          ctx.restore();
          break;
        }
        case PK.Bubble: {
          ctx.globalAlpha = Math.min(1, t * 2) * 0.8; ctx.strokeStyle = this.col[i]; ctx.lineWidth = 0.6;
          ctx.beginPath(); ctx.arc(x, y, s, 0, TAU); ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.arc(x - s * 0.35, y - s * 0.35, s * 0.28, 0, TAU); ctx.fill();
          break;
        }
      }
    }
    // 2) iskry i drobiny światła — addytywnie (bez tego przy ograniczeniu błysków)
    if (!calm) ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < this.n; i++) {
      const k = this.kind[i]; if (k !== PK.Spark && k !== PK.Mote) continue;
      const x = this.x[i] - camX, y = this.y[i] - camY; if (x < -20 || y < -20 || x > vw + 20 || y > vh + 20) continue;
      const t = this.life[i] / this.max[i], s = this.size[i];
      if (k === PK.Spark) {
        const len = 0.028;
        ctx.globalAlpha = calm ? 0.7 * t : Math.min(1, t * 1.8);
        ctx.strokeStyle = this.col[i]; ctx.lineWidth = s;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - this.vx[i] * len, y - this.vy[i] * len); ctx.stroke();
        if (!calm) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = s * 0.45; ctx.stroke(); }
      } else {
        ctx.globalAlpha = (calm ? 0.5 : 0.85) * Math.sin(Math.PI * t);
        ctx.fillStyle = this.col[i]; ctx.beginPath(); ctx.arc(x, y, s, 0, TAU); ctx.fill();
      }
    }
    ctx.globalAlpha = prevA; ctx.globalCompositeOperation = prevOp;
  }
}
