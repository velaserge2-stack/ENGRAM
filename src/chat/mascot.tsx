import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import { getStatus, messages, subscribe } from './history';
import type { Level, RoleId } from './roles';
import './mascot.css';

/** Nombre fijo de la mascota (no se traduce). */
export const MASCOT_NAME = 'GREX';

export type MascotState = 'idle' | 'listening' | 'thinking' | 'responding' | 'error' | 'joy' | 'sleep';
type PulseKind = 'joy' | 'error';

let activePulse: PulseKind | null = null;
let pulseTimer: ReturnType<typeof setTimeout> | undefined;
const pulseSubs = new Set<() => void>();

/** Dispara un pulso temporal ('joy' | 'error') en la mascota y notifica a los suscriptores. */
export function pulseMascot(kind: PulseKind, ms = 1800): void {
  if (pulseTimer !== undefined) clearTimeout(pulseTimer);
  activePulse = kind;
  pulseSubs.forEach((f) => f());
  pulseTimer = setTimeout(() => {
    pulseTimer = undefined;
    activePulse = null;
    pulseSubs.forEach((f) => f());
  }, ms);
}

/** Estado de la mascota: error si el turno falló · responding con texto en curso · thinking sin texto aún · pulse · listening con foco o texto en el campo · sleep · idle. */
export function mascotState(
  typing: boolean,
  msgs = messages(),
  st = getStatus(),
  opts?: { pulse?: PulseKind | null; sleep?: boolean },
): MascotState {
  const last = msgs[msgs.length - 1];
  if (!st.busy && last?.role === 'error') return 'error';
  if (st.busy) return last?.role === 'assistant' && last.text ? 'responding' : 'thinking';
  if (opts?.pulse) return opts.pulse;
  if (typing) return 'listening';
  return opts?.sleep ? 'sleep' : 'idle';
}

export interface MascotProps {
  state?: MascotState;
  size?: number | undefined;
  mode?: RoleId;
  socratic?: boolean;
  level?: Level;
  accent?: boolean;
  animate?: boolean;
  onTap?: () => void;
}

const isDocHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);

/** Se actualiza con el historial (turnos aunque el panel esté cerrado), pulsos e inactividad. */
export function useMascotState(typing = false, opts?: { pomoBreak?: boolean; idleMs?: number }): MascotState {
  const pomoBreak = Boolean(opts?.pomoBreak);
  const idleMs = opts?.idleMs ?? 60_000;
  const [, rawBump] = useReducer((n: number) => n + 1, 0);
  const bump = () => rawBump(0);
  const [sleep, setSleep] = useState(pomoBreak);
  const sleepRef = useRef(sleep);
  sleepRef.current = sleep;
  const typingRef = useRef(typing);
  typingRef.current = typing;
  const idleMsRef = useRef(idleMs);
  idleMsRef.current = idleMs;
  const prevPomo = useRef(pomoBreak);
  const pomoBreakRef = useRef(!!opts?.pomoBreak);
  pomoBreakRef.current = pomoBreak;
  const sleepTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearSleepTimer = () => {
    if (sleepTimerRef.current !== undefined) {
      clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = undefined;
    }
  };

  const armSleepTimer = () => {
    clearSleepTimer();
    if (isDocHidden() || typingRef.current || sleepRef.current) return;
    sleepTimerRef.current = setTimeout(() => {
      sleepTimerRef.current = undefined;
      sleepRef.current = true;
      setSleep(true);
    }, idleMsRef.current);
  };

  const wake = () => {
    if (sleepRef.current) {
      sleepRef.current = false;
      setSleep(false);
    }
    armSleepTimer();
  };

  useEffect(() => {
    const onHist = () => { wake(); bump(); };
    const onPulse = () => { wake(); bump(); };
    const onVis = () => {
      if (isDocHidden()) clearSleepTimer();
      else armSleepTimer();
    };
    const onAct = () => { if (!pomoBreakRef.current) wake(); };
    const unsubHist = subscribe(onHist);
    pulseSubs.add(onPulse);
    window.addEventListener('pointerdown', onAct, { capture: true, passive: true });
    window.addEventListener('keydown', onAct, { capture: true, passive: true });
    document.addEventListener('visibilitychange', onVis);
    armSleepTimer();
    return () => {
      clearSleepTimer();
      unsubHist();
      pulseSubs.delete(onPulse);
      window.removeEventListener('pointerdown', onAct, true);
      window.removeEventListener('keydown', onAct, true);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  useEffect(() => {
    if (typing) wake();
    else armSleepTimer();
  }, [typing]);

  useEffect(() => {
    if (prevPomo.current === pomoBreak) return;
    prevPomo.current = pomoBreak;
    if (pomoBreak) {
      clearSleepTimer();
      sleepRef.current = true;
      setSleep(true);
    } else {
      wake();
    }
  }, [pomoBreak]);

  useEffect(() => {
    armSleepTimer();
  }, [idleMs]);

  return mascotState(typing, messages(), getStatus(), { pulse: activePulse, sleep });
}

// Árbitro de animación única: como mucho una mascota montada con animate!==false queda activa (conectada al DOM, mayor size, desempate más reciente).
interface AnimEntry { id: number; size: number; seq: number; el: () => SVGSVGElement | null; bump: () => void }
const activeAnim = new Map<number, AnimEntry>();
let activeAnimId: number | null = null;
let animIdSeq = 0;
let animOrderSeq = 0;

function pickActiveAnim(): void {
  let best: AnimEntry | null = null;
  let bestConn = false;
  for (const e of activeAnim.values()) {
    const conn = Boolean(e.el()?.isConnected);
    if (!best || (conn && !bestConn) || (conn === bestConn && (e.size > best.size || (e.size === best.size && e.seq > best.seq)))) {
      best = e;
      bestConn = conn;
    }
  }
  const nextId = best ? best.id : null;
  if (nextId === activeAnimId) return;
  const prevId = activeAnimId;
  activeAnimId = nextId;
  if (prevId !== null) activeAnim.get(prevId)?.bump();
  if (nextId !== null) activeAnim.get(nextId)?.bump();
}

// Las animaciones se pausan con la pestaña oculta (clase en <html>; la lee mascot.css).
if (typeof document !== 'undefined' && 'hidden' in document) {
  const sync = () => document.documentElement.classList.toggle('mascot-hidden', document.hidden);
  document.addEventListener('visibilitychange', sync);
  sync();
}

const CLOUD_PATH =
  'M40 148C14 146 6 118 24 104C22 88 40 76 56 80C58 50 84 28 108 36C128 42 134 62 132 72C142 62 168 62 176 82C184 100 170 114 160 116C176 128 172 148 150 150C120 156 80 156 40 148Z';

const MOUTH: Record<RoleId, string> = {
  tutor: 'M91 133 q11 10 22 0',
  examinador: 'M93 136 h18',
  investigador: 'M91 133 q11 9 22 -1',
  creador: 'M91 131 q11 15 22 0 z',
  analista: 'M92 136 q9 4 21 -4',
};

const CONFETTI: readonly [number, number, string, string, number][] = [
  [42, 48, '-22px', '-26px', 4.5],
  [64, 24, '-12px', '-30px', 3.8],
  [102, 16, '0px', '-32px', 4.5],
  [140, 24, '14px', '-28px', 3.8],
  [162, 48, '24px', '-22px', 4.5],
  [170, 82, '26px', '-8px', 3.8],
];

const star = (cx: number, cy: number, r: number) =>
  `M${cx} ${cy - r}Q${cx} ${cy} ${cx + r} ${cy}Q${cx} ${cy} ${cx} ${cy + r}Q${cx} ${cy} ${cx - r} ${cy}Q${cx} ${cy} ${cx} ${cy - r}Z`;

function Accessory({ mode, small }: { mode: RoleId; small: boolean }) {
  if (mode === 'tutor') {
    const sw = small ? 5 : 3.4;
    return (
      <>
        <circle class="accs" cx="82" cy="104" r="18" fill="none" stroke="#1b1c1f" stroke-width={sw} />
        <circle class="accs" cx="122" cy="104" r="18" fill="none" stroke="#1b1c1f" stroke-width={sw} />
        <path class="accs" d="M100 103 q2 -4 4 0 M64 102 L52 99 M140 102 L152 99" fill="none" stroke="#1b1c1f" stroke-width={sw} stroke-linecap="round" />
        {!small && (
          <path d="M71 95 q5 -5 10 -2 M111 95 q5 -5 10 -2" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".75" />
        )}
      </>
    );
  }
  if (mode === 'examinador') {
    return (
      <g transform="rotate(-6 102 34)">
        <path d="M80 34 v12 q22 8 44 0 v-12 z" fill="#1b1c1f" />
        <polygon class="accf" points="102,16 142,30 102,44 62,30" fill="#2a2c33" stroke="#1b1c1f" stroke-width="2" stroke-linejoin="round" />
        <circle class="accf" cx="102" cy="30" r="3" fill="#2a2c33" />
        {!small && (
          <g class="tassel">
            <path class="accs" d="M102 30 q22 2 28 12 v14" fill="none" stroke="#2a2c33" stroke-width="2.4" stroke-linecap="round" />
            <ellipse class="accf" cx="130" cy="58" rx="3.5" ry="5.5" fill="#2a2c33" />
          </g>
        )}
      </g>
    );
  }
  if (mode === 'investigador') {
    return (
      <g class="lupa sweep">
        <line class="accs" x1="141" y1="123" x2="164" y2="146" stroke="#2a2c33" stroke-width={small ? 8 : 7} stroke-linecap="round" />
        <circle class="accs" cx="122" cy="104" r="26" fill="rgba(255,255,255,.16)" stroke="#2a2c33" stroke-width={small ? 5.5 : 4.2} />
        {!small && <path d="M106 90 a18 18 0 0 1 20 -6" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".8" />}
      </g>
    );
  }
  if (mode === 'creador') {
    return (
      <>
        <g transform="rotate(-13 100 36)">
          <path d="M98 15 q2 -6 6 -6" fill="none" stroke="#1b1c1f" stroke-width="3.2" stroke-linecap="round" />
          <path d="M64 40 C60 22 82 14 104 16 C126 18 142 26 138 40 Z" fill="#1b1c1f" />
          <path class="accs" d="M66 40 q34 7 70 0" fill="none" stroke="#2a2c33" stroke-width="4" stroke-linecap="round" />
        </g>
        <path class="spark accf" d={star(160, 44, 13)} fill="#1b1c1f" />
        {!small && <path class="spark accf" d={star(28, 86, 9)} fill="#1b1c1f" />}
      </>
    );
  }
  return (
    <>
      <rect x="64" y="92" width="35" height="24" rx="8" fill="#1b1c1f" />
      <rect x="105" y="92" width="35" height="24" rx="8" fill="#1b1c1f" />
      <path d="M99 101 h6 M64 100 L52 98 M140 100 L152 98" fill="none" stroke="#1b1c1f" stroke-width="3.6" stroke-linecap="round" />
      {!small && (
        <>
          <path d="M70 97 h10 M111 97 h10" stroke="#fff" stroke-width="1.8" stroke-linecap="round" opacity=".35" />
          <g class="bars">
            <rect x="148" y="120" width="34" height="28" rx="6" fill="#fff" stroke="#1b1c1f" stroke-width="2.4" />
            <rect class="accf" x="155" y="135" width="4" height="8" rx="1" fill="#1b1c1f" />
            <rect class="accf" x="163" y="129" width="4" height="14" rx="1" fill="#1b1c1f" />
            <rect class="accf" x="171" y="125" width="4" height="18" rx="1" fill="#1b1c1f" />
          </g>
        </>
      )}
    </>
  );
}

/** GREX: nube blanca redondeada 3D con accesorios por modo (decorativa: el botón que la contiene pone el aria-label). */
export function Mascot(p: MascotProps) {
  const state = p.state ?? 'idle';
  const size = p.size ?? 44;
  const mode = p.mode ?? 'tutor';
  const socratic = p.socratic ?? false;
  const level = p.level ?? '';
  const accent = p.accent ?? false;
  const animate = p.animate ?? true;
  const small = size <= 36;

  const rawId = useId();
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const blink = useMemo(
    () => ({ '--blink': `${(4 + Math.random() * 2).toFixed(2)}s`, '--blink-delay': `${(Math.random() * 3).toFixed(2)}s` }),
    [],
  );

  const svgRef = useRef<SVGSVGElement>(null);
  const instId = useRef(++animIdSeq).current;
  const [, rawBumpAnim] = useReducer((n: number) => n + 1, 0);
  const bumpAnim = () => rawBumpAnim(0);

  const isLive = animate && activeAnimId === instId;

  useLayoutEffect(() => {
    if (!animate) return;
    activeAnim.set(instId, { id: instId, size, seq: ++animOrderSeq, el: () => svgRef.current, bump: bumpAnim });
    pickActiveAnim();
    if (isLive !== (activeAnimId === instId)) bumpAnim();
    return () => {
      activeAnim.delete(instId);
      pickActiveAnim();
    };
  }, [instId, animate, size]);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!isLive || state === 'sleep' || state === 'joy' || reduced) return;

    let rafId: number | null = null;
    let px = 0;
    let py = 0;
    const flush = () => {
      rafId = null;
      const svg = svgRef.current;
      if (!svg) return;
      const r = svg.getBoundingClientRect();
      const dx = px - (r.left + r.width / 2);
      const dy = py - (r.top + r.height / 2);
      const lx = Math.max(-5, Math.min(5, (dx / 120) * 5));
      const ly = Math.max(-4, Math.min(4, (dy / 120) * 4));
      svg.style.setProperty('--lx', `${lx.toFixed(2)}px`);
      svg.style.setProperty('--ly', `${ly.toFixed(2)}px`);
    };
    const onPtr = (e: PointerEvent) => {
      px = e.clientX ?? 0;
      py = e.clientY ?? 0;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(flush);
    };
    window.addEventListener('pointermove', onPtr, { passive: true });
    window.addEventListener('pointerdown', onPtr, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPtr);
      window.removeEventListener('pointerdown', onPtr);
      if (rafId !== null) cancelAnimationFrame(rafId);
      svgRef.current?.style.removeProperty('--lx');
      svgRef.current?.style.removeProperty('--ly');
    };
  }, [isLive, state]);

  const prevMode = useRef(mode);
  const [swap, setSwap] = useState(false);
  useEffect(() => {
    if (prevMode.current === mode) return;
    prevMode.current = mode;
    setSwap(true);
    const t = setTimeout(() => setSwap(false), 850);
    return () => clearTimeout(t);
  }, [mode]);

  const [tap, setTap] = useState(false);
  const [dizzy, setDizzy] = useState(false);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dizzyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tapCountRef = useRef(0);
  const tapStartRef = useRef(-Infinity);

  useEffect(() => () => {
    if (tapTimerRef.current !== undefined) clearTimeout(tapTimerRef.current);
    if (dizzyTimerRef.current !== undefined) clearTimeout(dizzyTimerRef.current);
  }, []);

  const handleClick = () => {
    p.onTap?.();
    setTap(true);
    if (tapTimerRef.current !== undefined) clearTimeout(tapTimerRef.current);
    tapTimerRef.current = setTimeout(() => {
      tapTimerRef.current = undefined;
      setTap(false);
    }, 550);

    const now = Date.now();
    if (now - tapStartRef.current > 1200) {
      tapStartRef.current = now;
      tapCountRef.current = 1;
    } else {
      tapCountRef.current += 1;
    }
    if (tapCountRef.current >= 3) {
      tapCountRef.current = 0;
      tapStartRef.current = -Infinity;
      setDizzy(true);
      if (dizzyTimerRef.current !== undefined) clearTimeout(dizzyTimerRef.current);
      dizzyTimerRef.current = setTimeout(() => {
        dizzyTimerRef.current = undefined;
        setDizzy(false);
      }, 1800);
    }
  };

  return (
    <svg
      ref={svgRef}
      class={`mascot grex${accent ? ' acento' : ''}${!isLive ? ' still' : ''}${swap ? ' swap' : ''}${tap ? ' tap' : ''}${dizzy ? ' dizzy' : ''}`}
      data-state={state}
      data-mode={mode}
      width={size}
      height={Math.round(size * 0.95)}
      viewBox="0 0 200 190"
      aria-hidden="true"
      focusable="false"
      style={blink}
      onClick={handleClick}
    >
      <defs>
        <radialGradient id={`${id}b`} cx="40%" cy="32%" r="65%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="68%" stop-color="#f2f4f8" />
          <stop offset="100%" stop-color="#d8dde6" />
        </radialGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1b1c1f" stop-opacity=".08" />
          <stop offset="100%" stop-color="#1b1c1f" stop-opacity=".2" />
        </linearGradient>
        <radialGradient id={`${id}h`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity=".9" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
        </radialGradient>
      </defs>

      <ellipse class="shadow" cx="100" cy="166" rx="64" ry="7" fill="#000" opacity=".4" />

      <g class="root">
      <g class="body">
        <path class="cloud" d={CLOUD_PATH} fill={`url(#${id}b)`} stroke={`url(#${id}s)`} stroke-width="2" />
        {!small && (
          <g class="gloss">
            <ellipse cx="92" cy="52" rx="22" ry="11" transform="rotate(-14 92 52)" fill={`url(#${id}h)`} />
            <ellipse cx="38" cy="89" rx="11" ry="6" transform="rotate(-24 38 89)" fill={`url(#${id}h)`} />
            <ellipse cx="154" cy="77" rx="12" ry="6.5" transform="rotate(18 154 77)" fill={`url(#${id}h)`} />
          </g>
        )}
        <ellipse class="cheek" cx="62" cy="122" rx="10" ry="5.5" />
        <ellipse class="cheek" cx="142" cy="122" rx="10" ry="5.5" />

        <g class="eyes">
          <g class="look">
            <g class="blinkg blink">
              <g class="pupils">
                <circle class="feat" cx="82" cy="104" r={small ? 11.5 : 10} fill="#1b1c1f" />
                <circle class="feat" cx="122" cy="104" r={small ? 11.5 : 10} fill="#1b1c1f" />
                <circle class="shine" cx="85.5" cy="100" r={small ? 3.8 : 3.3} fill="#fff" />
                <circle class="shine" cx="125.5" cy="100" r={small ? 3.8 : 3.3} fill="#fff" />
              </g>
            </g>
          </g>
        </g>

        {socratic && <path class="soc" d="M112 85 q10 -9 20 -2" fill="none" stroke="#1b1c1f" stroke-width="3.6" stroke-linecap="round" />}

        <g class="happy">
          <path d="M72 106 q10 -11 20 0 M112 106 q10 -11 20 0" fill="none" stroke="#1b1c1f" stroke-width="4.2" stroke-linecap="round" />
        </g>
        <g class="sad">
          <path d="M72 108 q10 -9 20 0 M112 108 q10 -9 20 0" fill="none" stroke="#1b1c1f" stroke-width="3.8" stroke-linecap="round" />
          <path class="frown" d="M93 139 q9 -7 18 0" fill="none" stroke="#1b1c1f" stroke-width="3.6" stroke-linecap="round" />
        </g>
        <g class="dizzy">
          <path d="M75 97 l14 14 M89 97 l-14 14 M115 97 l14 14 M129 97 l-14 14" fill="none" stroke="#1b1c1f" stroke-width="3.6" stroke-linecap="round" />
        </g>

        <path
          class="smile"
          d={MOUTH[mode]}
          fill={mode === 'creador' ? '#1b1c1f' : 'none'}
          stroke="#1b1c1f"
          stroke-width="3.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path class="bigsmile" d="M86 130 q16 18 32 0 z" fill="#1b1c1f" stroke="#1b1c1f" stroke-width="2.5" stroke-linejoin="round" />
        <ellipse class="talk" cx="102" cy="135" rx="8" ry="6.5" fill="#1b1c1f" />

        <g class="acc" data-small={small ? '1' : undefined}>
          <Accessory mode={mode} small={small} />
        </g>

        {level === 'clinica' && (
          <g class="steth">
            <path d="M64 132 C64 152 84 155 102 155 C120 155 140 152 140 132" fill="none" stroke="#2a2c33" stroke-width={small ? 4.5 : 3.6} stroke-linecap="round" />
            <g class="chest">
              <circle cx="102" cy="155" r={small ? 9 : 8} fill="#fff" stroke="#1b1c1f" stroke-width="2.6" />
              <circle class="accf" cx="102" cy="155" r={small ? 4.5 : 4} fill="#2a2c33" />
            </g>
          </g>
        )}
      </g>

      <g class="fx">
        <g class="dots">
          <circle cx="152" cy="34" r="5" fill="#fff" stroke="#1b1c1f" stroke-width="2" />
          <circle cx="166" cy="24" r="6" fill="#fff" stroke="#1b1c1f" stroke-width="2" />
          <circle cx="182" cy="14" r="7" fill="#fff" stroke="#1b1c1f" stroke-width="2" />
        </g>
        <path class="sweat" d="M162 62 c0 0 9 12 9 18 a9 9 0 0 1 -18 0 c0 -6 9 -18 9 -18 z" fill="#eef2f6" stroke="#1b1c1f" stroke-width="2.2" />
        <g class="zzz">
          <text x="150" y="54" font-size="14" font-weight="700" font-family="system-ui, sans-serif" fill="#1b1c1f">z</text>
          <text x="163" y="40" font-size="18" font-weight="700" font-family="system-ui, sans-serif" fill="#1b1c1f">z</text>
          <text x="178" y="24" font-size="22" font-weight="700" font-family="system-ui, sans-serif" fill="#1b1c1f">z</text>
        </g>
        <g class="confetti">
          {CONFETTI.map(([cx, cy, dx, dy, r], i) => (
            <circle key={i} cx={cx} cy={cy} r={r} class={i % 2 === 0 ? 'accf' : 'feat'} style={{ '--cx': dx, '--cy': dy }} />
          ))}
        </g>
        {socratic && (
          <g class="qm">
            <circle cx="166" cy="40" r={small ? 14 : 16} fill="#fff" stroke="#1b1c1f" stroke-width="2.6" />
            {!small && <circle cx="150" cy="56" r="4" fill="#fff" stroke="#1b1c1f" stroke-width="2.2" />}
            <text x="166" y="46" text-anchor="middle" font-size="20" font-weight="700" font-family="system-ui, sans-serif" fill="#1b1c1f">?</text>
          </g>
        )}
      </g>
      </g>
    </svg>
  );
}
