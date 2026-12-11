// Propuestas del Asistente: construir y validar (con los parsers reales), aplicar (solo tras «Aceptar») y deshacer.
// Nada aquí lo llama un modelo: las herramientas (tools-write.ts) solo construyen la propuesta; `applyProposal` lo llama la interfaz.
import { ensureIds, noteIdOf, parseDeck } from '../cards/parse';
import type { Collection } from '../data/collection';
import { addEvent, atMinutes, blankEvent, CAL, editOccurrence } from '../lib/calendar-edit';
import { headOf, parseFrontmatter, rewriteDoc, setKeys, stringifyFrontmatter } from '../lib/frontmatter';
import { fromICS, KINDS, occurrences, type EventKind, type StudyBlock, toICS } from '../lib/ics';
import { isNexusContent, isNexusPath } from '../lib/guard';
import { getInstallId, sellar } from '../lib/seal';
import type { DiagramKind } from '../diagrams/types';
import { safeSegment, trash } from '../notes/model';
import { noteStore } from '../notes/store';
import { clampMinutes, finalize, parseBankMarkdown, serializeBank, type Question } from '../sim/parse';
import type { VaultAdapter } from '../vault/types';
import { readTextOr } from '../vault/util';
import { TASKS_PATH } from '../tasks/parse';
import { type Act, stickyPathOk, writeAct, writes } from './actions';
import { applyDelete, fingerprint, safeDeleteDest } from './delete';
import { cutAviso, diffLines } from './diff';
import { checkExamEdit, checkNoteFile, one } from './make';
import { budget, MAX_WRITE } from './providers';
import { tracked, undo, type Entry } from './undo';

type Kind = 'tarjetas' | 'examen' | 'evento' | 'borrar' | 'nota' | 'diagrama' | 'fecha' | 'edicion' | 'ajuste' | 'accion' | 'objetivos';
export interface EventFields { titulo: string; fecha: string; inicio: string; fin: string; materia: string; nota: string; tipo: EventKind }
export interface Proposal {
  tipo: Kind;
  /** archivo que se escribe (deck, banco o calendar/estudio.ics) */
  destino: string;
  /** tarjetas: bloques con `origen: ia` · examen: archivo completo · evento: texto legible */
  contenido: string;
  resumen: string;
  /** lo que ve el usuario, una línea por elemento (se pinta como texto, nunca como HTML) */
  items: string[];
  mazo?: string;
  /** diagrama: tipo del diagrama */
  diag?: DiagramKind;
  evento?: EventFields;
  /** modificar: la entrada y la fecha de la ocurrencia que cambia */
  op?: { uid: string; fecha: string; scope: 'one' | 'series' };
  /** borrar: qué se mueve a la papelera (siempre reversible; nunca definitivo) */
  objetivo?: 'nota' | 'mazo' | 'banco' | 'evento';
  /** borrar: huella del objetivo al proponer; si cambia antes de confirmar, `changed` */
  huella?: string;
  /** edicion: texto completo del archivo ANTES (para el diff tras «Editar»); `huella` es su huella y `contenido` el texto nuevo completo */
  antes?: string;
  /** ajuste: cambio de un ajuste de la app (lo aplica la interfaz con `app.update`, no el vault) */
  ajustes?: { ruta: string; antes: unknown; despues: unknown }[];
  /** clave i18n de una advertencia fija que la vista previa muestra sobre «Aceptar» */
  aviso?: string;
  reversible?: true;
  /** accion: lo que hará al pulsar «Aceptar» (tareas/stickies escriben `destino`; el resto solo actúa en la interfaz) */
  accion?: Act;
  /** objetivos: nuevas/día por mazo (`antes` = `new_per_day` actual o null) */
  cambios?: { path: string; antes: number | null; despues: number }[];
  /** borrar: cifras para la tarjeta de confirmación (se traducen en la interfaz) */
  datos?: Record<string, string | number>;
  /** origen heredado si la propuesta deriva de contenido Nexus */
  origen?: 'nexus' | 'propio';
}
export type Bad = { error: string; detail?: string };
export const isBad = (x: unknown): x is Bad => typeof x === 'object' && x !== null && 'error' in x;

// ───────── ¿pidió el usuario escribir? ─────────
// Verbo de crear/modificar Y un objeto del Asistente: «hazme un resumen» o «el programa de la materia» no abren las herramientas.
const WRITE_VERB = /\b(cre[ae]\w*|crea|genera\w*|agrega\w*|anade\w*|anota\w*|agenda(me|r)?|programa(me|r|rme)|programa\s+(un|una|el|la|mi|unos|unas)|modifica\w*|cambia\w*|mueve\w*|mover|edita\w*|reprograma\w*|haz\w*|elabora\w*|prepara\w*|create\w*|add|adds|make|generate\w*|schedule\w*|modify|change|move|reschedule|edit|write|build|cree\w*|creer|ajoute\w*|genere\w*|modifie\w*|planifie\w*|deplace\w*|fais|ecris\w*|registr\w*|register\w*|enregistre\w*)\b/;
const WRITE_OBJ = /\b(tarjetas?|flashcards?|cards?|cartes?|fiches?|examen(es)?|exams?|quiz(zes)?|banco|bancos|simulacros?|preguntas?|questions?|eventos?|events?|evenements?|citas?|recordatorios?|reminders?|rappels?|calendario|calendar|calendrier|mazos?|decks?|paquets?|repasos?|reviews?|clases?|rendez-vous|mapas? (mental|mentales|conceptual|conceptuales)|mind ?maps?|cartes? mentales?|diagramas?|diagrammes?|flowcharts?|organigramas?|schemas?|flujogramas?)\b/;
// notas y resúmenes: solo con un verbo de CREAR («hazme un resumen» es responder, no crear una nota)
const NOTE_VERB = /\b(cre[ae]\w*|genera\w*|agrega\w*|anade\w*|redacta\w*|escribe\w*|elabora\w*|prepara\w*|haz\w*|create\w*|write|add|make|generate\w*|cree\w*|ajoute\w*|ecris\w*|genere\w*|fais)\b/;
const NOTE_OBJ = /\b(notas?|apuntes?|notes?)\b/;
const SUMM_VERB = /\b(cre[ae]\w*|genera\w*|agrega\w*|anade\w*|create\w*|generate\w*|add|cree\w*|genere\w*|ajoute\w*)\b/;
const SUMM_OBJ = /\b(resumenes|resumen|summary|summaries|resume)\b/;
// editar lo que ya existe (notas, tarjetas, bancos, exámenes) y preguntas de capacidad («¿puedes hacer notas con tags?»)
const EDIT_VERB = /\b(edit\w*|modific\w*|corrig\w*|actualiz\w*|reescrib\w*|etiquet\w*|tagu?e\w*|anade\w*|agrega\w*|apend\w*|update\w*|fix|correct\w*|rewrite|tag|label|ajoute\w*|corrige\w*|modifie\w*|mets|metre)\b/;
const EDIT_OBJ = /\b(notas?|apuntes?|notes?|tarjetas?|cards?|cartes?|etiquetas?|tags?|encabezados?|headings?|preguntas?|questions?|bancos?|examen(es)?|exams?|simulacros?)\b/;
// cambiar ajustes de la app («pon un pomodoro de 40 min», «tema oscuro», «activa el add-on …»)
const SET_VERB = /\b(pon\w*|cambia\w*|activ\w*|desactiv\w*|apag\w*|enciend\w*|configur\w*|ajusta\w*|set|change|switch|turn|enable|disable|mets|active\w*|desactive\w*|configure\w*|regle\w*)\b/;
// objetos inequívocos de ajustes; los ambiguos («tema», «fondo», «modo»…) solo cuentan con un verbo imperativo y un mensaje corto
const SET_STRONG = /\b(ajustes?|settings?|pomodoro|pomo|acento|idioma|language|langue|vidrio|add-?ons?|extension\w*|preferencias?|desenfoque|volumen|sonido|dock|mascota|brillo)\b/;
const SET_WEAK = /\b(tema|fondo|modo|oscuro|claro|dark|light|ingles|english|nuevas)\b/;
const shortCmd = (q: string) => !q.includes('?') && q.trim().split(/\s+/).length <= 8;
const CAP_ASK = /\b(puedes|puedo|podrias|podria|podrian|puede|sabes|eres capaz|can you|could you|can i|are you able|pouvez|peux|pourrais|sais)\b/;
/** El último mensaje del usuario pide crear/modificar algo concreto (verbo + objeto, es/en/fr), o pregunta si puede. Sin ella no hay herramientas de escritura. */
export function wantsWrite(text: string): boolean {
  const q = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return (WRITE_VERB.test(q) && WRITE_OBJ.test(q)) || (NOTE_VERB.test(q) && NOTE_OBJ.test(q)) || (SUMM_VERB.test(q) && SUMM_OBJ.test(q))
    || (!q.includes('?') && q.trim().split(/\s+/).length <= 8 && SET_STRONG.test(q)) // «acento verde solo en botones»
    || (EDIT_VERB.test(q) && EDIT_OBJ.test(q)) || (SET_VERB.test(q) && (SET_STRONG.test(q) || (SET_WEAK.test(q) && shortCmd(q)))) || (CAP_ASK.test(q) && SET_STRONG.test(q)) || (CAP_ASK.test(q) && (EDIT_OBJ.test(q) || WRITE_OBJ.test(q) || SUMM_OBJ.test(q) || /\b(eventos?|events?|calendario|calendar)\b/.test(q)));
}

// ───────── utilidades ─────────
const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const ID_END = /\s\^[A-Za-z0-9_-]{2,40}\s*$/;
export { wantsDelete, MAX_DELETES } from './delete';
export const MAX_CARDS = 30, MAX_QUESTIONS = 15, MAX_PROPOSALS = 3;
/** Tope TOTAL de propuestas de un turno, compartido por todas las fábricas de herramientas (se enlaza a `ctx.sources`, único por turno). */
export const MAX_TURN = 6;
const turns = new WeakMap<object, { n: number }>();
export const turnCount = (ctx: { sources: object }): { n: number } => { let c = turns.get(ctx.sources); if (!c) turns.set(ctx.sources, (c = { n: 0 })); return c; };

// ───────── tarjetas ─────────
/** Valida el texto de tarjetas con el parser real; cada bloque queda con `origen: ia` y sin ID (los IDs se asignan al guardar). */
function validateCards(text: string): { contenido: string; items: string[] } | Bad {
  const d = parseDeck(text.trim());
  if (!d.notes.length) return { error: 'vacio' };
  const bad = d.notes.find((n) => n.errors.length || n.type === 'io');
  if (bad) return { error: bad.type === 'io' ? 'io' : 'formato', detail: bad.errors[0] };
  const blocks = d.notes.map((n) => n.raw.replace(ID_END, '').replace(/<!--\s*origen:[^>]*-->\s*/g, '').trimEnd() + ' <!-- origen: ia -->');
  const items = d.notes.map((n) => [n.front, n.back || n.items.join('; ') || n.pairs.map((p) => p.join(' = ')).join('; ')].filter(Boolean).join(' → '));
  return { contenido: blocks.join('\n\n'), items };
}

function resolveDeck(col: Collection | null, name: string): { path: string; mazo: string } | Bad {
  const n = norm(name);
  const d = col?.decks.find((x) => norm(x.full) === n);
  if (d) return { path: d.path, mazo: d.full };
  const seg = safeSegment(name);
  return seg ? { path: `decks/${seg}.md`, mazo: seg } : { error: 'nombre' };
}

export interface CardIn { pregunta?: string; respuesta?: string; cloze?: string }
export function buildCards(col: Collection | null, mazo: string, cards: CardIn[], fuente?: string): Proposal | Bad {
  const dest = resolveDeck(col, String(mazo ?? ''));
  if (isBad(dest)) return dest;
  const src = fuente ? one(fuente, 300) : '';
  const all = Array.isArray(cards) ? cards : [];
  const cap = budget()?.batchC || MAX_CARDS;
  const blocks = all.slice(0, cap).flatMap((c) => {
    const q = one(c?.pregunta), a = one(c?.respuesta), cl = one(c?.cloze);
    const b = cl ? `Cloze: ${cl}` : q && a ? `Q:: ${q}\nA:: ${a}` : '';
    return b ? [b + (src ? ` <!-- src: ${src} -->` : '')] : [];
  });
  // lo que no parsea no se muestra: cada bloque se valida solo y se descartan los malos
  const good = blocks.filter((b) => { const r = validateCards(b); return !isBad(r); });
  if (!good.length) return { error: 'vacio' };
  const v = validateCards(good.join('\n\n'));
  if (isBad(v)) return v;
  const aviso = all.length > cap ? 'chat.aviso_lote_tarjetas' : undefined;
  return { tipo: 'tarjetas', destino: dest.path, mazo: dest.mazo, contenido: v.contenido, items: v.items, resumen: `${v.items.length} → ${dest.mazo}`, ...(aviso ? { aviso, datos: { n: v.items.length, total: all.length } } : {}) };
}

// ───────── examen (banco de simulacro) ─────────
function validateBank(text: string): { name: string; items: string[] } | Bad {
  const b = parseBankMarkdown(text, '');
  if (!b.questions.length) return { error: 'vacio' };
  const bad = b.questions.find((q) => q.problems.length);
  if (bad) return { error: 'formato', detail: `${bad.n}. ${bad.problems[0]}` };
  return { name: b.name, items: b.questions.map((q) => `${q.n}. ${q.text} → ${q.answer.join(', ')}`) };
}

export interface QIn { texto?: string; opciones?: string[]; correcta?: string | string[]; explicacion?: string; tema?: string; caso?: string }
const KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];
export function buildExam(nombre: string, minutos: number | undefined, qs: QIn[]): Proposal | Bad {
  const name = one(nombre, 120), seg = safeSegment(name);
  if (!seg) return { error: 'nombre' };
  const all = Array.isArray(qs) ? qs : [];
  const cap = budget()?.batchQ || MAX_QUESTIONS;
  const questions: Question[] = [];
  for (const q of all.slice(0, cap)) {
    const options = (Array.isArray(q?.opciones) ? q.opciones : []).slice(0, 6).map((o, i) => ({ key: KEYS[i]!, text: one(o, 300) }));
    const ans = (Array.isArray(q?.correcta) ? q.correcta : [q?.correcta]).map((c) => (/^\d$/.test(String(c)) ? KEYS[Number(c) - 1] : String(c ?? '').trim().toUpperCase())).filter((k): k is string => !!k);
    const f = finalize({ n: questions.length + 1, case: one(q?.caso), text: one(q?.texto), options, answer: [...new Set(ans)], explanation: one(q?.explicacion), topic: one(q?.tema, 120) });
    if (!f.problems.length && options.every((o) => o.text)) questions.push(f);
  }
  // `origen: ia` en el frontmatter: el parser ignora claves desconocidas (el editor de bancos la pierde al regrabar; ver CONTRATO)
  const contenido = serializeBank({ name, minutes: clampMinutes(minutos ?? 60), shuffle: true, questions }).replace('\n---\n', '\norigen: ia\n---\n');
  const v = validateBank(contenido); // ida y vuelta por el parser real
  if (isBad(v) || !questions.length) return isBad(v) ? v : { error: 'vacio' };
  const aviso = all.length > cap ? 'chat.aviso_lote_preguntas' : undefined;
  return { tipo: 'examen', destino: `exams-bank/${seg}.md`, contenido, items: v.items, resumen: `${v.items.length} → ${name}`, ...(aviso ? { aviso, datos: { n: v.items.length, total: all.length } } : {}) };
}

// ───────── fusión por destino en el mismo turno ─────────
function appendMergeNote(prev: Proposal, next: Proposal): string | null {
  let contenido: string;
  if (next.antes !== undefined && next.antes === prev.contenido) {
    contenido = next.contenido;
  } else if (next.antes !== undefined && next.contenido.startsWith(next.antes.trimEnd())) {
    const delta = next.contenido.slice(next.antes.trimEnd().length).trim();
    contenido = delta ? `${prev.contenido.replace(/\s*$/, '')}\n\n${delta}\n` : prev.contenido;
  } else if (next.contenido.startsWith(prev.contenido.trimEnd())) {
    contenido = next.contenido;
  } else {
    if (next.antes !== undefined) return null;
    const body = (headOf(next.contenido) !== null ? parseFrontmatter(next.contenido).body : next.contenido).trim();
    contenido = body ? `${prev.contenido.replace(/\s*$/, '')}\n\n${body}\n` : prev.contenido;
  }
  return contenido.length > MAX_WRITE ? null : contenido;
}

export function mergeProposal(prev: Proposal, next: Proposal): Proposal | null {
  if (prev.destino !== next.destino) return null;
  const inheritOrigen = (p: Proposal): Proposal => (prev.origen === 'nexus' || next.origen === 'nexus' ? { ...p, origen: 'nexus' } : p);
  if (prev.tipo === 'tarjetas' && next.tipo === 'tarjetas') {
    const seen = new Set<string>(), raws: string[] = [];
    const keyOf = (front: string, raw: string) => norm((front || raw).replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' '));
    for (const src of [prev.contenido, next.contenido]) {
      for (const note of parseDeck(src.trim()).notes) {
        if (note.errors.length || note.type === 'io') continue;
        const k = keyOf(note.front, note.raw);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        raws.push(note.raw);
      }
    }
    if (!raws.length) return null;
    const v = validateCards(raws.join('\n\n'));
    if (isBad(v)) return null;
    const mazo = prev.mazo ?? next.mazo ?? prev.destino;
    const out: Proposal = { ...prev, mazo, contenido: v.contenido, items: v.items, resumen: `${v.items.length} → ${mazo}` };
    if (next.aviso) { out.aviso = next.aviso; if (next.datos) out.datos = next.datos; else delete out.datos; }
    else { delete out.aviso; delete out.datos; }
    return inheritOrigen(out);
  }
  if (prev.tipo === 'examen' && (next.tipo === 'examen' || next.tipo === 'edicion') && prev.destino.startsWith('exams-bank/')) {
    const pb = parseBankMarkdown(prev.contenido, ''), nb = parseBankMarkdown(next.contenido, '');
    const seen = new Set<string>(), merged: Question[] = [];
    for (const q of [...pb.questions, ...nb.questions]) {
      const k = norm(q.text.replace(/\s+/g, ' '));
      if (!k || seen.has(k)) continue;
      seen.add(k);
      merged.push({ ...q, n: merged.length + 1 });
    }
    if (!merged.length) return null;
    let contenido = serializeBank({ name: pb.name || nb.name, minutes: clampMinutes(pb.minutes), shuffle: pb.shuffle, questions: merged });
    if (parseFrontmatter(prev.contenido).data.origen === 'ia' || parseFrontmatter(next.contenido).data.origen === 'ia') contenido = setKeys(contenido, { origen: 'ia' });
    const v = validateBank(contenido);
    if (isBad(v)) return null;
    const aviso = next.aviso && !/^asist2\.aviso_(diff_largo|linea_larga)$/.test(next.aviso) ? next.aviso : undefined;
    const out: Proposal = { ...prev, tipo: prev.tipo, huella: prev.huella, contenido, items: v.items, resumen: `${v.items.length} → ${v.name || pb.name}` };
    if (aviso) { out.aviso = aviso; if (next.datos) out.datos = next.datos; else delete out.datos; }
    else { delete out.aviso; delete out.datos; }
    return inheritOrigen(out);
  }
  if (prev.tipo === 'edicion' && next.tipo === 'edicion') {
    const editOut = (out: Proposal, items: string[]): Proposal => {
      const nextAviso = next.aviso && !/^asist2\.aviso_(diff_largo|linea_larga)$/.test(next.aviso) ? next.aviso : undefined;
      if (nextAviso) { out.aviso = nextAviso; if (next.datos) out.datos = next.datos; else delete out.datos; }
      else { const cut = cutAviso(items); if (cut) { out.aviso = cut; delete out.datos; } else { delete out.aviso; delete out.datos; } }
      return inheritOrigen(out);
    };
    if (prev.destino.startsWith('exams-bank/')) {
      const pb = parseBankMarkdown(prev.contenido, ''), nb = parseBankMarkdown(next.contenido, '');
      const seen = new Set<string>(), merged: Question[] = [];
      for (const q of [...pb.questions, ...nb.questions]) {
        const k = norm(q.text.replace(/\s+/g, ' '));
        if (!k || seen.has(k)) continue;
        seen.add(k);
        merged.push({ ...q, n: merged.length + 1 });
      }
      if (!merged.length) return null;
      const body = parseFrontmatter(serializeBank({ name: pb.name || nb.name, minutes: clampMinutes(pb.minutes), shuffle: pb.shuffle, questions: merged })).body;
      const contenido = rewriteDoc(prev.contenido, body, { origen: 'ia' });
      const chk = parseBankMarkdown(contenido, '');
      if (chk.questions.length !== merged.length || chk.questions.some((q) => q.problems.length)) return null;
      const items = diffLines(prev.antes ?? '', contenido);
      const oldN = prev.antes !== undefined ? parseBankMarkdown(prev.antes, '').questions.length : 0;
      const added = merged.length - oldN, label = prev.destino.replace(/^exams-bank\/|\.md$/g, '');
      return editOut({ ...prev, contenido, items, resumen: added > 0 ? `+${added} → ${label}` : `${merged.length} → ${label}` }, items);
    }
    if (prev.destino.startsWith('notes/')) {
      const contenido = appendMergeNote(prev, next);
      if (contenido === null) return null;
      const items = diffLines(prev.antes ?? '', contenido);
      return editOut({ ...prev, contenido, items }, items);
    }
    return null;
  }
  if (prev.tipo === 'nota' && next.tipo === 'edicion' && prev.destino.startsWith('notes/')) {
    const contenido = appendMergeNote(prev, next);
    if (contenido === null) return null;
    const nextAviso = next.aviso && !/^asist2\.aviso_(diff_largo|linea_larga)$/.test(next.aviso) ? next.aviso : undefined;
    const aviso = nextAviso ?? prev.aviso;
    return inheritOrigen({ ...prev, tipo: 'nota', contenido, ...(aviso ? { aviso } : {}) });
  }
  return null;
}

// ───────── calendario ─────────
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
function validateEvent(f: Partial<EventFields>): EventFields | Bad {
  const titulo = one(f.titulo, 120), fecha = String(f.fecha ?? '').trim(), inicio = String(f.inicio ?? '').trim(), fin = String(f.fin ?? '').trim();
  if (!titulo) return { error: 'titulo' };
  if (!isDate(fecha)) return { error: 'fecha' };
  if (!HM.test(inicio) || !HM.test(fin) || mins(fin) <= mins(inicio)) return { error: 'hora' };
  const tipo = KINDS.includes(f.tipo as EventKind) ? (f.tipo as EventKind) : 'estudio';
  return { titulo, fecha, inicio, fin, materia: one(f.materia, 120), nota: one(f.nota, 500), tipo };
}
const evItems = (f: EventFields) => [`${f.titulo}`, `${f.fecha} ${f.inicio}–${f.fin}`, ...(f.materia ? [f.materia] : []), ...(f.nota ? [f.nota] : [])];
function evProposal(f: EventFields, op?: Proposal['op']): Proposal {
  const items = evItems(f);
  return { tipo: 'evento', destino: CAL, contenido: items.join('\n'), items, resumen: `${f.titulo} · ${f.fecha}`, evento: f, ...(op ? { op } : {}) };
}
export function buildEvent(f: Partial<EventFields>): Proposal | Bad {
  const v = validateEvent(f);
  return isBad(v) ? v : evProposal(v);
}
const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Cambios a una entrada PROPIA (calendar/estudio.ics); las importadas son de solo lectura. */
export async function buildEventEdit(vault: VaultAdapter, q: { titulo?: string; fecha: string; cambios: Partial<EventFields> }): Promise<Proposal | Bad> {
  const own = fromICS(await readTextOr(vault, CAL, ''));
  const t = norm(String(q.titulo ?? '')), date = String(q.fecha ?? '');
  const hits = own.filter((b) => !b.allDay && (!t || norm(b.title).includes(t)) && (b.rrule ? true : dayOf(b.start) === date));
  const found = hits.filter((b) => occurrences(b, date, date, dayOf).length > 0);
  if (found.length !== 1) return { error: found.length ? 'varios' : 'noevento' };
  const b = found[0]!;
  const d = new Date(b.start), len = Math.round((b.end - b.start) / 60000);
  const cur: EventFields = { titulo: b.title, fecha: date, inicio: `${pad(d.getHours())}:${pad(d.getMinutes())}`, fin: '', materia: b.subject, nota: b.note, tipo: b.kind ?? 'estudio' };
  cur.fin = `${pad(Math.floor((mins(cur.inicio) + len) / 60) % 24)}:${pad((mins(cur.inicio) + len) % 60)}`;
  const c = q.cambios ?? {};
  const v = validateEvent({ ...cur, ...Object.fromEntries(Object.entries(c).filter(([, x]) => x !== undefined && x !== '')) });
  if (isBad(v)) return v;
  return evProposal(v, { uid: b.uid, fecha: date, scope: b.rrule ? 'one' : 'series' });
}

// ───────── revalidar tras «Editar» ─────────
export function revalidate(p: Proposal, edit: { contenido?: string; evento?: Partial<EventFields> }, env?: { col: Collection | null; today: string }): Proposal | Bad {
  if (p.tipo === 'ajuste') return p;
  if (p.tipo === 'edicion') {
    const c = edit.contenido ?? p.contenido, d = p.destino;
    let v: Bad | null = null;
    if (!c.trim()) v = { error: 'vacio' };
    else if (d.startsWith('decks/')) { const x = parseDeck(c).notes.find((n) => n.errors.length || n.type === 'io'); if (x) v = { error: 'formato', detail: x.errors[0] }; }
    else if (d.startsWith('exams-bank/')) { const x = validateBank(c); if (isBad(x)) v = x; }
    else if (d.startsWith('exams/')) { const x = checkExamEdit(c, env?.col ?? null, env?.today ?? '0000-00-00'); if (isBad(x)) v = x; }
    if (v) return v;
    const items = diffLines(p.antes ?? '', c);
    return { ...p, contenido: c, items, aviso: cutAviso(items) };
  }
  if (p.tipo === 'accion') return p; // sin «Editar»
  if (p.tipo === 'nota' || p.tipo === 'diagrama') {
    const v = checkNoteFile(edit.contenido ?? p.contenido, p.tipo, p.diag);
    return isBad(v) ? v : { ...p, contenido: v.contenido };
  }
  if (p.tipo === 'fecha') {
    const v = checkExamEdit(edit.contenido ?? p.contenido, env?.col ?? null, env?.today ?? '0000-00-00');
    return isBad(v) ? v : { ...p, ...v, resumen: `${v.items[0]} · ${v.items[1]}` };
  }
  if (p.tipo === 'objetivos') return p; // sin edición: solo Aceptar o Cancelar
  if (p.tipo === 'tarjetas') {
    const v = validateCards(edit.contenido ?? p.contenido);
    return isBad(v) ? v : { ...p, contenido: v.contenido, items: v.items, resumen: `${v.items.length} → ${p.mazo}` };
  }
  if (p.tipo === 'examen') {
    const text = edit.contenido ?? p.contenido, v = validateBank(text);
    return isBad(v) ? v : { ...p, contenido: text, items: v.items, resumen: `${v.items.length} → ${v.name}` };
  }
  const v = validateEvent({ ...p.evento, ...edit.evento });
  return isBad(v) ? v : { ...evProposal(v, p.op), ...(p.origen ? { origen: p.origen } : {}) };
}

// ───────── aplicar y deshacer (solo la interfaz, tras «Aceptar») ─────────
const OKPATH: Record<Exclude<Kind, 'borrar' | 'edicion' | 'ajuste' | 'accion'>, [string, RegExp]> = { tarjetas: ['decks', /\.md$/], examen: ['exams-bank', /\.md$/], evento: ['calendar', /\.ics$/], nota: ['notes', /\.md$/], diagrama: ['notes', /\.md$/], fecha: ['exams', /\.md$/], objetivos: ['decks', /\.md$/] };
const EDIT_OK = /^(notes\/.+|decks\/.+|exams-bank\/.+|exams\/[^/]+)\.md$/;
const safeDest = (p: Proposal) => { if (p.tipo === 'ajuste') return false; if (p.tipo === 'accion') return !!p.accion && (!writes(p.accion) ? !p.destino : p.accion.k === 'tarea' ? p.destino === 'notes/Tareas.md' : stickyPathOk(p.destino)); if (p.tipo === 'borrar') return safeDeleteDest(p); if (p.tipo === 'edicion') return EDIT_OK.test(p.destino) && p.destino.length <= 400 && p.destino.split('/').every((s) => s !== '' && s !== '.' && s !== '..') && !/[\\\u0000-\u001f]/.test(p.destino); const [pre, re] = OKPATH[p.tipo]; return p.destino.startsWith(pre + '/') && re.test(p.destino) && p.destino.split('/').every((s) => s !== '' && s !== '.' && s !== '..') && !/[\\\u0000-\u001f]/.test(p.destino) && (p.tipo !== 'evento' || p.destino === CAL) && (p.tipo !== 'fecha' || p.destino.split('/').length === 2) && p.destino.length <= 400; };
const inflight = new Map<number, Promise<Entry[]>>();
const groups = new Map<number, Entry[]>();
const restorers = new Map<number, () => Promise<void>>(); // borrar: restaurar desde la papelera

async function write(vault: VaultAdapter, col: Collection | null, p: Proposal, w: (path: string, text: string) => Promise<void>): Promise<string | undefined> {
  const isNex = p.origen === 'nexus' || isNexusContent(p.contenido) || (p.antes ? isNexusContent(p.antes) : false) || (await isNexusPath(vault, p.destino));
  const installId = isNex ? await getInstallId(vault) : '';
  const sealMd = (text: string) => (isNex ? sellar(setKeys(text, { origen: 'nexus' }), installId) : text);

  if (p.tipo === 'tarjetas') {
    const cur = (await vault.exists(p.destino)) ? await readTextOr(vault, p.destino, '') : '';
    if (noteStore.peek(p.destino) !== null || noteStore.listening(p.destino)) throw new Error('open'); // abierto en el editor: no se pisa
    let base = cur.trim() ? cur : stringifyFrontmatter({ deck: p.mazo ?? '', tags: [] }, '\n'); // vacío (lo dejó «Deshacer») = nuevo
    if (isNex) base = setKeys(base, { origen: 'nexus' });
    const taken = new Set<string>(col ? [...col.byCid.keys(), ...col.log.map((e) => e.id)].map(noteIdOf) : []);
    for (const n of parseDeck(base).notes) if (n.id) taken.add(n.id);
    const out = `${base.replace(/\s*$/, '')}\n\n${ensureIds(p.contenido.trim(), taken).text}\n`;
    await w(p.destino, isNex ? sellar(out, installId) : out);
    await noteStore.refresh(vault, p.destino);
  } else if (p.tipo === 'edicion') {
    // solo sobre lo que se vio al proponer: si el archivo cambió o está abierto en el editor, no se pisa
    if (fingerprint(await readTextOr(vault, p.destino, '')) !== p.huella) throw new Error('changed');
    if (noteStore.peek(p.destino) !== null || noteStore.listening(p.destino)) throw new Error('open');
    await w(p.destino, sealMd(p.contenido));
  } else if (p.tipo === 'objetivos') {
    const cs = p.cambios ?? [];
    for (const c of cs) { // el archivo debe seguir como se propuso: si no, `changed` y no se escribe nada
      if (!/^decks\/.+\.md$/.test(c.path) || c.path.split('/').some((x) => x === '..' || x === '.' || x === '')) throw new Error('path');
      const cur = parseFrontmatter(await readTextOr(vault, c.path, '')).data.new_per_day;
      if ((typeof cur === 'number' ? cur : null) !== c.antes) throw new Error('changed');
    }
    for (const c of cs) await w(c.path, setKeys(await readTextOr(vault, c.path, ''), { new_per_day: c.despues }));
  } else if (p.tipo === 'nota' || p.tipo === 'diagrama' || p.tipo === 'fecha') {
    if (await vault.exists(p.destino)) throw new Error('exists'); // nunca se sobrescribe
    const out = sealMd(p.contenido);
    await w(p.destino, out);
    return out;
  } else if (p.tipo === 'accion') {
    let written: string | undefined;
    await writeAct(vault, p.destino, p.accion!, p.contenido, async (path, text) => {
      const out = isNex && writes(p.accion!) && /\.md$/i.test(path) ? sellar(setKeys(text, { origen: 'nexus' }), installId) : text;
      written = out;
      await w(path, out);
    });
    return written;
  } else if (p.tipo === 'examen') {
    if ((await readTextOr(vault, p.destino, '')).trim()) throw new Error('exists'); // nunca se sobrescribe un banco (uno vacío, dejado por «Deshacer», cuenta como libre)
    await w(p.destino, sealMd(p.contenido));
  } else {
    const own = fromICS(await readTextOr(vault, CAL, ''));
    const f = p.evento!;
    const titulo = isNex && f.titulo ? sellar(f.titulo, installId) : f.titulo;
    const nota = isNex && f.nota ? sellar(f.nota, installId) : f.nota;
    let list: StudyBlock[];
    if (p.op) {
      const b = own.find((x) => x.uid === p.op!.uid);
      if (!b) throw new Error('gone');
      const next = { ...b, title: titulo, subject: f.materia, note: nota, kind: f.tipo, start: atMinutes(f.fecha, mins(f.inicio)), end: atMinutes(f.fecha, mins(f.fin)) };
      list = editOccurrence(own, b.uid, p.op.fecha, next, p.op.scope);
    } else {
      list = addEvent(own, { ...blankEvent(f.fecha, mins(f.inicio), mins(f.fin)), title: titulo, subject: f.materia, note: nota, kind: f.tipo });
    }
    await w(CAL, toICS(list));
  }
  return undefined;
}

/** Deshacer de un archivo NUEVO (nota, diagrama, examen con fecha): si sigue tal cual se escribió, las notas van a la papelera de notas
 *  (se pueden restaurar) y el examen se quita (un examen vacío estorbaría en Exámenes). Si cambió, `changed`. */
async function removeNew(vault: VaultAdapter, p: Proposal, expected = p.contenido): Promise<void> {
  if (!(await vault.exists(p.destino))) throw new Error('gone');
  if ((await readTextOr(vault, p.destino, '')) !== expected) throw new Error('changed');
  if (p.tipo === 'fecha') { await vault.remove(p.destino); return; }
  if (noteStore.listening(p.destino)) throw new Error('open'); // abierta en un panel: no se mueve
  await trash(vault, p.destino);
  await noteStore.forget(p.destino);
}

// Una sola cola para aplicar y deshacer: dos propuestas sobre el mismo mazo o el .ics no se pisan, y deshacer espera a aceptar.
let chain: Promise<unknown> = Promise.resolve();
const serial = <T,>(fn: () => Promise<T>): Promise<T> => { const r = chain.then(fn); chain = r.catch(() => undefined); return r; };

/** Escribe la propuesta por el vault (SafeVault en la app). Idempotente por `id`: un segundo llamado no escribe otra vez. Si falla, no queda nada escrito. */
export function applyProposal(vault: VaultAdapter, col: Collection | null, p: Proposal, id: number): Promise<Entry[]> {
  const prev = inflight.get(id);
  if (prev) return prev;
  if (!safeDest(p)) return Promise.reject(new Error('path'));
  const run = serial(() => tracked(vault, async (w) => { if (p.tipo === 'borrar') { const a = await applyDelete(vault, col, p, w); if (p.objetivo !== 'evento') restorers.set(id, a.restore); } else { const written = await write(vault, col, p, w); if (p.tipo === 'nota' || p.tipo === 'diagrama' || p.tipo === 'fecha') restorers.set(id, () => removeNew(vault, p, written)); else if (p.tipo === 'accion' && p.accion?.k === 'sticky' && p.accion.op.op === 'new') restorers.set(id, () => removeNew(vault, p, written)); } })).then((g) => (groups.set(id, g), g), (e) => (inflight.delete(id), Promise.reject(e)));
  inflight.set(id, run);
  return run;
}

/** Restaura el «antes» de lo que escribió `id`. Un archivo que era nuevo queda vacío (no se borra). Si el archivo cambió después, lanza `changed`. */
export function undoProposal(vault: VaultAdapter, id: number): Promise<{ emptied: string[] }> {
  return serial(async () => {
    const g = groups.get(id), rs = restorers.get(id);
    if (!g) return { emptied: [] };
    if (rs) { await rs(); restorers.delete(id); groups.delete(id); inflight.delete(id); return { emptied: [] }; }
    const tasks = g.some((e) => e.path === TASKS_PATH);
    if (tasks) await noteStore.flush(TASKS_PATH);
    const r = await undo(vault, g);
    groups.delete(id);
    inflight.delete(id); // un nuevo «Aceptar» del mismo id vuelve a escribir
    if (tasks) await noteStore.refresh(vault, TASKS_PATH);
    return r;
  });
}
export const forgetProposals = (): void => { inflight.clear(); groups.clear(); restorers.clear(); };
