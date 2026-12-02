import { useId, useState } from 'preact/hooks';

const ACCENT = 'var(--accent, var(--t1))';
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const safe = (v: number) => (Number.isFinite(v) ? v : 0);
const fmt = (v: number) => {
  const n = safe(v);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
};

function yTicks(max: number, padT: number, H: number) {
  const top = Math.round(max);
  const mid = Math.round(max / 2);
  const rows: { y: number; v: number }[] = [
    { y: H, v: 0 },
    { y: padT, v: top },
  ];
  if (mid > 0 && mid < top) rows.push({ y: padT + (H - padT) / 2, v: mid });
  return rows;
}

function smoothPath(pts: [number, number][], minY: number, maxY: number) {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0]![0].toFixed(1)},${pts[0]![1].toFixed(1)}`;
  let d = `M ${pts[0]![0].toFixed(1)},${pts[0]![1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = clamp(p1[1] + (p2[1] - p0[1]) / 6, minY, maxY);
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = clamp(p2[1] - (p3[1] - p1[1]) / 6, minY, maxY);
    d += ` C ${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

const tipPos = (leftPct: number, topPct: number) => ({
  left: `${leftPct}%`,
  top: `${topPct}%`,
  transform: leftPct < 20 ? 'translate(0, -100%)' : leftPct > 80 ? 'translate(-100%, -100%)' : 'translate(-50%, -100%)',
});

export function Bars(props: { data: { label: string; n: number; hi?: boolean }[]; height?: number; label: string; every?: number }) {
  const gid = useId();
  const [hit, setHit] = useState<number | null>(null);
  const W = 600;
  const H = props.height ?? 160;
  const padL = 34;
  const padR = 8;
  const padT = 12;
  const padB = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT;
  const count = Math.max(1, props.data.length);
  const max = Math.max(1, ...props.data.map((d) => safe(d.n)));
  const bw = plotW / count;
  const gradId = `bars-g-${gid}`;
  const active = hit !== null ? props.data[hit] : undefined;
  const activeH = active ? Math.max(0, (safe(active.n) / max) * plotH) : 0;

  return (
    <div class="chart-wrap">
      <svg class="chart" viewBox={`0 0 ${W} ${H + padB}`} role="img" aria-label={props.label} onMouseLeave={() => setHit(null)}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color={ACCENT} stop-opacity="0.88" />
            <stop offset="100%" stop-color={ACCENT} stop-opacity="0.26" />
          </linearGradient>
        </defs>
        {yTicks(max, padT, H).map((tk) => (
          <g key={tk.v}>
            <line
              class={tk.v === 0 ? 'axis' : 'grid-line'}
              x1={padL}
              x2={W - padR}
              y1={tk.y}
              y2={tk.y}
            />
            <text x={padL - 6} y={tk.y + 3} text-anchor="end">{tk.v}</text>
          </g>
        ))}
        {props.data.map((d, i) => {
          const xCol = padL + i * bw;
          const gap = Math.min(6, bw * 0.22);
          const barW = Math.max(2, bw - gap);
          const barX = xCol + (bw - barW) / 2;
          const val = safe(d.n);
          const h = Math.max(0, (val / max) * plotH);
          const isHit = hit === i;
          return (
            <g key={i}>
              <rect
                class={isHit ? 'bar-hit active' : 'bar-hit'}
                x={xCol}
                y={padT}
                width={bw}
                height={plotH}
                rx="4"
                onMouseEnter={() => setHit(i)}
              />
              <rect
                class={d.hi ? 'b1' : undefined}
                x={barX}
                y={H - h}
                width={barW}
                height={h}
                rx={Math.min(6, bw / 2)}
                style={d.hi ? { fill: ACCENT, opacity: 1 } : { fill: `url(#${gradId})`, opacity: isHit ? 1 : undefined }}
                onMouseEnter={() => setHit(i)}
              >
                <title>{`${d.label}: ${val}`}</title>
              </rect>
              {i % (props.every ?? 5) === 0 && (
                <text x={xCol + bw / 2} y={H + 14} text-anchor="middle">{d.label}</text>
              )}
            </g>
          );
        })}
      </svg>
      {active && hit !== null && (
        <div
          class="chart-tip"
          style={{
            ...tipPos(((padL + (hit + 0.5) * bw) / W) * 100, (Math.max(0, H - activeH - 6) / (H + padB)) * 100),
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <span class="sw" style={{ background: ACCENT }} />
          <span style={{ color: 'var(--t2)' }}>{active.label}</span>
          <strong>{fmt(active.n)}</strong>
        </div>
      )}
    </div>
  );
}

export function Lines(props: { a: number[]; b?: number[]; labels: string[]; label: string; legend?: [string, string] }) {
  const gid = useId();
  const [hit, setHit] = useState<number | null>(null);
  const W = 600;
  const H = 150;
  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT;
  const max = Math.max(1, ...props.a.map(safe), ...(props.b ?? []).map(safe));
  const count = Math.max(props.a.length, props.b?.length ?? 0);
  const denom = Math.max(1, count - 1);
  const toPts = (arr: number[]): [number, number][] =>
    arr.map((v, i) => [
      padL + (count <= 1 ? plotW / 2 : (i / denom) * plotW),
      clamp(H - (safe(v) / max) * plotH, padT, H),
    ]);
  const ptsA = toPts(props.a);
  const ptsB = props.b ? toPts(props.b) : undefined;
  const pathA = smoothPath(ptsA, padT, H);
  const pathB = ptsB ? smoothPath(ptsB, padT, H) : '';
  const areaA = ptsA.length >= 2 ? `${pathA} L ${ptsA[ptsA.length - 1]![0].toFixed(1)},${H} L ${ptsA[0]![0].toFixed(1)},${H} Z` : '';
  const gradId = `lines-a-${gid}`;
  const hitPts = ptsA.length >= (ptsB?.length ?? 0) ? ptsA : ptsB!;
  const hitPtA = hit !== null ? ptsA[hit] : undefined;
  const hitPtB = hit !== null ? ptsB?.[hit] : undefined;
  const anchor = hitPtA ?? hitPtB;

  return (
    <div>
      <div class="chart-wrap">
        <svg class="chart" viewBox={`0 0 ${W} ${H + padB}`} role="img" aria-label={props.label} onMouseLeave={() => setHit(null)}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color={ACCENT} stop-opacity="0.34" />
              <stop offset="100%" stop-color={ACCENT} stop-opacity="0.01" />
            </linearGradient>
          </defs>
          {yTicks(max, padT, H).map((tk) => (
            <g key={tk.v}>
              <line
                class={tk.v === 0 ? 'axis' : 'grid-line'}
                x1={padL}
                x2={W - padR}
                y1={tk.y}
                y2={tk.y}
              />
              <text x={padL - 6} y={tk.y + 3} text-anchor="end">{tk.v}</text>
            </g>
          ))}
          {areaA && <path d={areaA} fill={`url(#${gradId})`} />}
          {pathA && <path class="l1" d={pathA} fill="none" stroke-linecap="round" style={{ stroke: ACCENT, strokeWidth: 2.2, fill: 'none' }} />}
          {pathB && <path class="l2" d={pathB} fill="none" stroke-linecap="round" style={{ stroke: 'var(--t2)', strokeWidth: 1.6, strokeDasharray: '4 4', fill: 'none' }} />}
          {props.labels.map((l, i) => {
            const last = props.labels.length - 1;
            if (!((i % 7 === 0 && last - i >= 3) || i === last)) return null;
            const x = padL + (props.labels.length <= 1 ? plotW / 2 : (i / Math.max(1, last)) * plotW);
            return <text key={i} x={x} y={H + 14} text-anchor={i === last ? 'end' : 'middle'}>{l}</text>;
          })}
          {anchor && (
            <g pointer-events="none">
              <line class="crosshair" x1={anchor[0]} x2={anchor[0]} y1={padT} y2={H} />
              {hitPtB && <circle cx={hitPtB[0]} cy={hitPtB[1]} r="3" fill="var(--t2)" stroke="var(--glass-flat, #111)" stroke-width="1.5" />}
              {hitPtA && (
                <>
                  <circle cx={hitPtA[0]} cy={hitPtA[1]} r="5.5" fill={ACCENT} fill-opacity="0.22" />
                  <circle cx={hitPtA[0]} cy={hitPtA[1]} r="3.5" fill={ACCENT} stroke="var(--glass-flat, #111)" stroke-width="1.5" />
                </>
              )}
            </g>
          )}
          {hitPts.map((pt, i) => {
            const x1 = i === 0 ? padL : (hitPts[i - 1]![0] + pt[0]) / 2;
            const x2 = i === hitPts.length - 1 ? W - padR : (pt[0] + hitPts[i + 1]![0]) / 2;
            return (
              <rect
                key={i}
                x={x1}
                y={padT}
                width={Math.max(1, x2 - x1)}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHit(i)}
              />
            );
          })}
        </svg>
        {hit !== null && anchor && (
          <div
            class="chart-tip"
            style={{
              ...tipPos((anchor[0] / W) * 100, (Math.max(0, anchor[1] - 8) / (H + padB)) * 100),
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            <span style={{ color: 'var(--t2)' }}>{props.labels[hit] ?? ''}</span>
            {props.a[hit] !== undefined && (
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span class="sw" style={{ background: ACCENT }} />
                {props.legend?.[0] && <span style={{ color: 'var(--t2)' }}>{props.legend[0]}</span>}
                <strong>{fmt(props.a[hit]!)}</strong>
              </span>
            )}
            {props.b && props.b[hit] !== undefined && (
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ width: '8px', height: '2px', borderTop: '2px dashed var(--t2)', flex: 'none' }} />
                {props.legend?.[1] && <span style={{ color: 'var(--t2)' }}>{props.legend[1]}</span>}
                <strong>{fmt(props.b[hit]!)}</strong>
              </span>
            )}
          </div>
        )}
      </div>
      {props.legend && (
        <div class="chart-legend" style={{ marginTop: '6px' }}>
          <span class="row" style={{ gap: '6px' }}>
            <span class="sw" style={{ background: ACCENT }} />
            {props.legend[0]}
          </span>
          <span class="row" style={{ gap: '6px' }}>
            <svg width="16" height="6" aria-hidden="true"><line x1="0" y1="3" x2="16" y2="3" style={{ stroke: 'var(--t2)' }} stroke-width="1.6" stroke-dasharray="4 3" /></svg>
            {props.legend[1]}
          </span>
        </div>
      )}
    </div>
  );
}
