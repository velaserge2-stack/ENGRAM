/**
 * Sello invisible zero-width (F1): marca contenido Nexus con un identificador
 * de instalación codificado en caracteres invisibles, repetido en puntos
 * seguros del texto para resistir copias parciales y ediciones menores.
 */
import type { VaultAdapter } from '../vault/types';
import { readTextOr } from '../vault/util';

export const INSTALL_ID_PATH = '.app/nexus-id';
const LS_KEY = 'engrama:nexus-id';

const Z = ['\u200B', '\u200C', '\u200D', '\u2060'] as const;
const FRAME = '\u2063';
const MAGIC_0 = 0x4e; // 'N'
const MAGIC_1 = 0x58; // 'X'

const TOKEN_RE = /\u2063([\u200B\u200C\u200D\u2060]+)\u2063/g;
const PARTIAL_RE = /\u2063[\u200B\u200C\u200D\u2060]{4,}|[\u200B\u200C\u2060]{6,}/;
export const ZERO_WIDTH_RE = /[\u200B-\u200D\u2060\u2063\uFEFF]/g;

const Z_VAL = new Map<string, number>([
  ['\u200B', 0],
  ['\u200C', 1],
  ['\u200D', 2],
  ['\u2060', 3],
]);

function fnv16(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 16) ^ (h & 0xffff)) & 0xffff;
}

function encodeToken(idInstalacion: string): string {
  const raw = new TextEncoder().encode(idInstalacion);
  const idBytes = raw.length > 64 ? raw.subarray(0, 64) : raw;
  const headerAndPayload = new Uint8Array(3 + idBytes.length);
  headerAndPayload[0] = MAGIC_0;
  headerAndPayload[1] = MAGIC_1;
  headerAndPayload[2] = idBytes.length;
  headerAndPayload.set(idBytes, 3);
  const chk = fnv16(headerAndPayload);
  const packet = new Uint8Array(headerAndPayload.length + 2);
  packet.set(headerAndPayload, 0);
  packet[headerAndPayload.length] = (chk >>> 8) & 0xff;
  packet[headerAndPayload.length + 1] = chk & 0xff;

  let out = FRAME;
  for (let i = 0; i < packet.length; i++) {
    const b = packet[i]!;
    out += Z[(b >>> 6) & 3]! + Z[(b >>> 4) & 3]! + Z[(b >>> 2) & 3]! + Z[b & 3]!;
  }
  return out + FRAME;
}

function decodeBody(body: string): string | null {
  if (body.length < 20 || body.length % 4 !== 0) return null;
  const n = body.length / 4;
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = Z_VAL.get(body[i * 4]!);
    const b = Z_VAL.get(body[i * 4 + 1]!);
    const c = Z_VAL.get(body[i * 4 + 2]!);
    const d = Z_VAL.get(body[i * 4 + 3]!);
    if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
    bytes[i] = (a << 6) | (b << 4) | (c << 2) | d;
  }
  if (bytes[0] !== MAGIC_0 || bytes[1] !== MAGIC_1) return null;
  const len = bytes[2]!;
  if (len === 0 || len + 5 !== bytes.length) return null;
  const expected = fnv16(bytes.subarray(0, 3 + len));
  const got = (bytes[3 + len]! << 8) | bytes[4 + len]!;
  if (expected !== got) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3, 3 + len));
  } catch {
    return null;
  }
}

/** Elimina los tokens de sello existentes sin tocar caracteres legítimos. */
export function stripSeal(texto: string): string {
  return texto.replace(TOKEN_RE, '');
}

/** Lee el idInstalacion del primer token válido encontrado en `texto`, o null si no hay. */
export function leerSello(texto: string): string | null {
  if (!texto) return null;
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(texto)) !== null) {
    const id = decodeBody(m[1]!);
    if (id !== null) return id;
  }
  return null;
}

/** Detecta si `texto` contiene al menos un sello completo o fragmento truncado del sello. */
export function tieneSello(texto: string): boolean {
  if (!texto) return false;
  if (leerSello(texto) !== null) return true;
  return PARTIAL_RE.test(texto);
}

function blockSpan(blocked: Uint8Array, start: number, end: number) {
  const s = Math.max(0, start);
  const e = Math.min(blocked.length, end);
  for (let i = s; i < e; i++) blocked[i] = 1;
}

function maskRegex(line: string, blocked: Uint8Array, re: RegExp) {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m[0].length === 0) break;
    blockSpan(blocked, m.index, m.index + m[0].length);
  }
}

function scanMathLine(line: string, inMath: boolean): { inMath: boolean; spans: [number, number][] } {
  const spans: [number, number][] = [];
  let start = inMath ? 0 : -1;
  let i = 0;
  while (i < line.length) {
    if (!inMath) {
      if (line[i] === '\\') {
        i += 2;
        continue;
      }
      if (line[i] === '`') {
        let ticks = 1;
        while (i + ticks < line.length && line[i + ticks] === '`') ticks++;
        const close = line.indexOf('`'.repeat(ticks), i + ticks);
        if (close !== -1) {
          i = close + ticks;
          continue;
        }
        i += ticks;
        continue;
      }
      if (line[i] === '$' && line[i + 1] === '$') {
        inMath = true;
        start = i;
        i += 2;
        continue;
      }
      i++;
    } else {
      if (line[i] === '\\' && i + 1 < line.length) {
        i += 2;
        continue;
      }
      if (line[i] === '$' && line[i + 1] === '$') {
        spans.push([start, i + 2]);
        inMath = false;
        start = -1;
        i += 2;
        continue;
      }
      i++;
    }
  }
  if (inMath && start !== -1) spans.push([start, line.length]);
  return { inMath, spans };
}

/** Devuelve offsets seguros dentro de una línea (evitando enlaces, código, math, ^id y sintaxis). */
function safePositionsInLine(line: string, extraBlocked?: [number, number][]): number[] {
  if (!line.trim()) return [];
  if (/^\s*#\s*fondo\s*:/i.test(line)) return [];
  const blocked = new Uint8Array(line.length);
  if (extraBlocked) {
    for (const [a, b] of extraBlocked) blockSpan(blocked, a, b);
  }

  // Prefijos estructurales de inicio de línea
  const leadPatterns = [
    /^\s*#{1,6}\s+/,
    /^\s*(?:>+\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)+/,
    /^(?:QR|Q|T|LO|L|MC|MATCH|ORD)::\s*/,
    /^(?:Cloze|Caso::?|Explicaci[oó]n|Justificaci[oó]n):\s*/i,
  ];
  for (const re of leadPatterns) {
    const m = re.exec(line);
    if (m) blockSpan(blocked, 0, m[0].length);
  }

  // Elementos inline protegidos
  maskRegex(line, blocked, /<!--[\s\S]*?-->/g);
  maskRegex(line, blocked, /!\[\[[^\]]*\]\]/g);
  maskRegex(line, blocked, /\[\[[^\]]*\]\]/g);
  maskRegex(line, blocked, /!?\[[^\]]*\]\([^)]*\)/g);
  maskRegex(line, blocked, /`[^`]*`/g);
  maskRegex(line, blocked, /\$\$[\s\S]*?\$\$/g);
  maskRegex(line, blocked, /\$[^$\n]+\$/g);
  maskRegex(line, blocked, /\{\{c\d+::[\s\S]*?\}\}/g);
  maskRegex(line, blocked, /\s\^(?![0-9]+\s*$)[A-Za-z0-9_-]{2,40}(?=\s*(?:<!--[\s\S]*?-->\s*)*$)/g);
  maskRegex(line, blocked, /[ \t]*\{\.(?:centro|der|justificado)\}[ \t]*$/g);

  // Extraer tramos libres con contenido real
  const spans: [number, number][] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && blocked[i]) i++;
    const start = i;
    while (i < line.length && !blocked[i]) i++;
    if (i > start && /\S/.test(line.slice(start, i))) spans.push([start, i]);
  }
  if (!spans.length) return [];

  const positions: number[] = [];
  for (const [a, b] of spans) {
    const seg = line.slice(a, b);
    const trimmedRight = seg.replace(/\s+$/, '');
    const spaces: number[] = [];
    const wordSpaces: number[] = [];
    for (let k = 1; k < trimmedRight.length - 1; k++) {
      if (trimmedRight[k] === ' ' && trimmedRight[k - 1] !== ' ' && trimmedRight[k + 1] !== ' ') {
        spaces.push(a + k + 1);
        if (/[\p{L}\p{N}]/u.test(trimmedRight[k - 1]!) && /[\p{L}\p{N}]/u.test(trimmedRight[k + 1]!)) {
          wordSpaces.push(a + k + 1);
        }
      }
    }
    const pickFrom = wordSpaces.length ? wordSpaces : spaces;
    if (pickFrom.length >= 4) {
      positions.push(pickFrom[Math.floor(pickFrom.length / 3)]!);
      positions.push(pickFrom[Math.floor((pickFrom.length * 2) / 3)]!);
    } else if (pickFrom.length >= 1) {
      positions.push(pickFrom[Math.floor(pickFrom.length / 2)]!);
    } else {
      positions.push(a + trimmedRight.length);
    }
  }
  return positions;
}

function insertAtPositions(line: string, positions: number[], token: string): string {
  const uniq = [...new Set(positions)].sort((a, b) => b - a);
  let out = line;
  for (const pos of uniq) {
    out = out.slice(0, pos) + token + out.slice(pos);
  }
  return out;
}

/**
 * Inserta el sello invisible repetido en varios puntos seguros de `texto`.
 * Idempotente: limpia cualquier sello previo antes de aplicar el nuevo.
 */
export function sellar(texto: string, idInstalacion: string): string {
  const clean = stripSeal(texto);
  if (!idInstalacion || !clean.trim()) return clean;
  const token = encodeToken(idInstalacion);

  const eol = clean.includes('\r\n') ? '\r\n' : '\n';
  const lines = clean.split(/\r?\n/);

  let inFm = false;
  let hasFm = false;
  let isDiagram = false;
  let fence = '';
  let inMath = false;
  let inTypeCard = false;

  const candidates: { lineIdx: number; positions: number[] }[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx]!;
    const line = idx === 0 ? raw.replace(/^\uFEFF/, '') : raw;
    const trimmed = line.trim();

    if (idx === 0 && trimmed === '---') {
      inFm = true;
      hasFm = true;
      continue;
    }
    if (inFm) {
      if (/^tipo\s*:\s*(?:mapa|flujo|diagrama)\s*$/i.test(trimmed)) isDiagram = true;
      if (trimmed === '---') inFm = false;
      continue;
    }

    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (!inMath && fenceMatch) {
      const marker = fenceMatch[1]!;
      if (!fence) {
        fence = marker;
        continue;
      }
      if (marker[0] === fence[0] && marker.length >= fence.length && trimmed === marker) {
        fence = '';
        continue;
      }
    }
    if (fence) continue;

    const wasInMath = inMath;
    const math = scanMathLine(raw, inMath);
    inMath = math.inMath;
    if (wasInMath && inMath) continue;

    if (!hasFm && /^\s*#\s*fondo\s*:/i.test(trimmed)) isDiagram = true;
    if (isDiagram && trimmed.startsWith('#')) continue;

    // Tablas Markdown
    if (trimmed.startsWith('|') || /^\|?[\s:]*-{3,}[\s:]*\|/.test(trimmed)) continue;

    // Bloques de tarjetas / examen sensibles a coincidencia literal
    if (/^IO:/.test(line)) {
      inTypeCard = false;
      continue;
    }
    if (/^T::/.test(line)) inTypeCard = true;
    else if (!trimmed || /^(?:QR|Q|LO|L|MC|MATCH|ORD)::|^Cloze:|^#{1,6}\s/.test(line)) inTypeCard = false;
    if (inTypeCard && /^A::/.test(line)) continue;
    if (/^\s*(?:Respuesta|Resp\.?|Correcta|Answer|Clave|Tema)\s*:/i.test(line)) continue;
    if (/^\s*(?:[-*]\s+)?[A-Fa-f][.)]\s+/.test(line)) continue;

    const positions = safePositionsInLine(raw, math.spans);
    if (positions.length) candidates.push({ lineIdx: idx, positions });
  }

  if (!candidates.length) {
    // Texto plano sin líneas candidatas (p. ej. solo una línea de título/ítem): sellar fuera de frontmatter/fence/math
    inFm = false;
    fence = '';
    inMath = false;
    for (let idx = 0; idx < lines.length; idx++) {
      const raw = lines[idx]!;
      const line = idx === 0 ? raw.replace(/^\uFEFF/, '') : raw;
      const t = line.trim();
      if (idx === 0 && t === '---') { inFm = true; continue; }
      if (inFm) { if (t === '---') inFm = false; continue; }
      const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (!inMath && fenceMatch) {
        const marker = fenceMatch[1]!;
        if (!fence) { fence = marker; continue; }
        if (marker[0] === fence[0] && marker.length >= fence.length && t === marker) { fence = ''; continue; }
      }
      if (fence) continue;
      const wasInMath = inMath;
      const math = scanMathLine(raw, inMath);
      inMath = math.inMath;
      if (wasInMath && inMath) continue;
      if (!t || t.startsWith('|') || (isDiagram && t.startsWith('#'))) continue;
      if (/^IO:/.test(raw)) continue;
      const positions = safePositionsInLine(raw, math.spans);
      if (positions.length) {
        candidates.push({ lineIdx: idx, positions });
        break;
      }
    }
  }

  if (!candidates.length) return clean;

  for (const c of candidates) {
    const usePos = candidates.length === 1 ? c.positions.slice(0, 2) : [c.positions[0]!];
    lines[c.lineIdx] = insertAtPositions(lines[c.lineIdx]!, usePos, token);
  }

  return lines.join(eol);
}

function makeInstallId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `nx-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
  } catch {
    /* fallback */
  }
  return `nx-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

function readLocalStorage(): string {
  try {
    return globalThis.localStorage?.getItem(LS_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function writeLocalStorage(id: string): void {
  try {
    globalThis.localStorage?.setItem(LS_KEY, id);
  } catch {
    /* entorno sin localStorage o bloqueado */
  }
}

/** Obtiene o genera el ID único de instalación (`.app/nexus-id` + fallback `localStorage`). */
export async function getInstallId(vault?: VaultAdapter): Promise<string> {
  if (vault) {
    try {
      const existing = (await readTextOr(vault, INSTALL_ID_PATH, '')).trim();
      if (existing) {
        writeLocalStorage(existing);
        return existing;
      }
    } catch {
      /* fallback */
    }
  }
  const ls = readLocalStorage();
  const id = ls || makeInstallId();
  writeLocalStorage(id);
  if (vault) {
    try {
      await vault.write(INSTALL_ID_PATH, id);
    } catch {
      /* bóveda de solo lectura */
    }
  }
  return id;
}
