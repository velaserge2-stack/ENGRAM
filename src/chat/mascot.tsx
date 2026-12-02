import { useEffect, useId, useMemo, useReducer } from 'preact/hooks';
import { getStatus, messages, subscribe } from './history';
import type { Level, RoleId } from './roles';
import './mascot.css';

/** Nombre fijo de la mascota (no se traduce). */
export const MASCOT_NAME = 'GREX';

export type MascotState = 'idle' | 'listening' | 'thinking' | 'responding' | 'error' | 'joy' | 'sleep';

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

/** Estado de la mascota: error si el turno falló · responding con texto en curso · thinking sin texto aún · listening con foco o texto en el campo · idle. */
export function mascotState(typing: boolean, msgs = messages(), st = getStatus()): MascotState {
  const last = msgs[msgs.length - 1];
  if (!st.busy && last?.role === 'error') return 'error';
  if (st.busy) return last?.role === 'assistant' && last.text ? 'responding' : 'thinking';
  return typing ? 'listening' : 'idle';
}

/** Se actualiza con el historial (turnos aunque el panel esté cerrado). */
export function useMascotState(typing = false): MascotState {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribe(bump as () => void), []);
  return mascotState(typing);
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
          <>
            <path class="accs" d="M102 30 q22 2 28 12 v14" fill="none" stroke="#2a2c33" stroke-width="2.4" stroke-linecap="round" />
            <ellipse class="accf" cx="130" cy="58" rx="3.5" ry="5.5" fill="#2a2c33" />
          </>
        )}
      </g>
    );
  }
  if (mode === 'investigador') {
    return (
      <g class="lupa">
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

  return (
    <svg
      class={`mascot grex${accent ? ' acento' : ''}${!animate ? ' still' : ''}`}
      data-state={state}
      data-mode={mode}
      width={size}
      height={Math.round(size * 0.95)}
      viewBox="0 0 200 190"
      aria-hidden="true"
      focusable="false"
      style={blink}
      onClick={p.onTap}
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
    </svg>
  );
}
