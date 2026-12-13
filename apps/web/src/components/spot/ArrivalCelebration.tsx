'use client';

import { Award, PartyPopper, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface ArrivalCelebrationProps {
  spotTitle: string;
  prefecture: string;
  selfDiscovered: boolean;
  onFinish: () => void;
}

const CONFETTI_COLORS = [
  '#5bbee4',
  '#38bdf8',
  '#facc15',
  '#f59e0b',
  '#10b981',
  '#fb7185',
  '#a78bfa',
  '#ffffff',
] as const;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rotation: number;
  vRot: number;
  tilt: number;
  vTilt: number;
  shape: 'rect' | 'circle' | 'star';
  alpha: number;
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  r: number,
) {
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const outerAngle = (i * 2 * Math.PI) / 5 - Math.PI / 2;
    const innerAngle = outerAngle + Math.PI / 5;
    const ox = Math.cos(outerAngle) * r;
    const oy = Math.sin(outerAngle) * r;
    const ix = Math.cos(innerAngle) * (r * 0.45);
    const iy = Math.sin(innerAngle) * (r * 0.45);
    if (i === 0) ctx.moveTo(ox, oy);
    else ctx.lineTo(ox, oy);
    ctx.lineTo(ix, iy);
  }
  ctx.closePath();
  ctx.fill();
}

export function ArrivalCelebration({
  spotTitle,
  prefecture,
  selfDiscovered,
  onFinish,
}: ArrivalCelebrationProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fadingOut, setFadingOut] = useState(false);
  const dismissedRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    setFadingOut(true);
    closeTimerRef.current = setTimeout(() => {
      onFinishRef.current();
    }, 260);
  }, []);

  useEffect(() => {
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate?.([40, 50, 40, 50, 100]);
      }
    } catch {
      // Ignore vibration errors
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKeyDown);

    const autoCloseTimer = setTimeout(dismiss, 4200);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const canvas = canvasRef.current;
    if (!canvas || prefersReducedMotion) {
      return () => {
        clearTimeout(autoCloseTimer);
        window.removeEventListener('keydown', onKeyDown);
      };
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return () => {
        clearTimeout(autoCloseTimer);
        window.removeEventListener('keydown', onKeyDown);
      };
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = window.innerWidth;
    let height = window.innerHeight;
    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const particles: Particle[] = [];
    const shapes: Particle['shape'][] = ['rect', 'rect', 'circle', 'star'];

    const spawnCannon = (
      originX: number,
      originY: number,
      baseAngleRad: number,
      spreadRad: number,
      count: number,
      minSpeed: number,
      maxSpeed: number,
    ) => {
      for (let i = 0; i < count; i++) {
        const angle = baseAngleRad + (Math.random() - 0.5) * spreadRad;
        const speed = minSpeed + Math.random() * (maxSpeed - minSpeed);
        particles.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: 7 + Math.random() * 8,
          color:
            CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)]!,
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.28,
          tilt: Math.random() * Math.PI * 2,
          vTilt: 0.08 + Math.random() * 0.14,
          shape: shapes[i % shapes.length]!,
          alpha: 1,
        });
      }
    };

    // 第1波: 左右下から中央上方へ向けてクラッカー2門発射
    const baseSpeed = Math.max(13, Math.min(22, height * 0.025));
    spawnCannon(
      width * 0.12,
      height * 0.92,
      -Math.PI / 3,
      0.55,
      62,
      baseSpeed * 0.78,
      baseSpeed * 1.25,
    );
    spawnCannon(
      width * 0.88,
      height * 0.92,
      (-2 * Math.PI) / 3,
      0.55,
      62,
      baseSpeed * 0.78,
      baseSpeed * 1.25,
    );

    // 第2波: 360ms後に中央上空から追いバースト
    const wave2Timer = setTimeout(() => {
      spawnCannon(
        width * 0.5,
        height * 0.34,
        -Math.PI / 2,
        Math.PI * 1.85,
        70,
        5,
        14,
      );
    }, 360);

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(2.2, (now - lastTime) / 16.667);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]!;
        p.vx *= Math.pow(0.985, dt);
        p.vy = p.vy * Math.pow(0.988, dt) + 0.38 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rotation += p.vRot * dt;
        p.tilt += p.vTilt * dt;

        if (p.y > height * 0.78) {
          p.alpha -= 0.022 * dt;
        }
        if (p.alpha <= 0 || p.y > height + 40) {
          particles.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.scale(1, Math.cos(p.tilt));
        ctx.fillStyle = p.color;

        if (p.shape === 'rect') {
          ctx.fillRect(-p.size * 0.45, -p.size * 0.85, p.size * 0.9, p.size * 1.7);
        } else if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.48, 0, Math.PI * 2);
          ctx.fill();
        } else {
          drawStar(ctx, p.size * 0.72);
        }
        ctx.restore();
      }

      if (particles.length > 0) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      clearTimeout(autoCloseTimer);
      clearTimeout(wave2Timer);
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [dismiss]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="聖地到着のお祝い"
      onClick={dismiss}
      className={`fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px] transition-opacity duration-250 ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <canvas
        ref={canvasRef}
        className="fixed inset-0 pointer-events-none"
        aria-hidden="true"
      />

      {/* 中央光輪パルス */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute w-48 h-48 rounded-full border-4 border-sky-400/80 animate-celebration-ring"
      />

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-sm rounded-3xl bg-white border-2 border-sky-200 shadow-2xl p-7 text-center space-y-3.5 animate-celebration-pop"
      >
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-sky-400 to-indigo-500 text-white flex items-center justify-center mx-auto shadow-lg">
          <PartyPopper className="w-9 h-9" />
        </div>

        <div className="flex justify-center">
          {selfDiscovered ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-black px-3.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
              <Award className="w-4 h-4" />
              コンパス自力発見達成！
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-black px-3.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
              <Sparkles className="w-4 h-4" />
              聖地到着達成！
            </span>
          )}
        </div>

        <div className="space-y-1">
          <p className="text-xs font-bold text-sky-700">{prefecture}</p>
          <h3 className="text-xl sm:text-2xl font-black text-slate-900 leading-snug">
            {spotTitle}
          </h3>
        </div>

        <p className="text-xs font-semibold text-slate-500">
          巡礼アルバムに写真やメモを残そう！
        </p>

        <button
          type="button"
          onClick={dismiss}
          className="w-full py-3 rounded-2xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:opacity-95 text-white text-sm font-extrabold shadow-md cursor-pointer"
        >
          聖地詳細を見る
        </button>
      </div>
    </div>
  );
}
