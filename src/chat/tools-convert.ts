// «Clase completa → notas + tarjetas + preguntas + diagrama». Una herramienta que solo PROPONE: parte el material en
// propuestas separadas según el presupuesto del proveedor; la UI guarda tras «Aceptar».
import { jsonSchema, tool, type ToolSet } from 'ai';
import { safeSegment } from '../notes/model';
import { buildDiagram, buildNote, one, type DiagIn } from './make';
import { budget } from './providers';
import { MAX_CARDS, MAX_QUESTIONS, turnCount, buildCards, buildExam, isBad, mergeProposal, type CardIn, type Proposal, type QIn } from './proposal';
import { isNexusContent } from '../lib/guard';
import { hasNexusCtx } from './tools';
import type { WriteCtx } from './tools-write';

export const chunk = <T,>(a: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));
const str = { type: 'string' } as const;

interface ConvertIn { titulo: string; materia?: string; tema?: string; nota?: string; mazo?: string; tarjetas?: CardIn[]; preguntas?: QIn[]; diagrama?: { tipo: string; fuente: string }; fuente?: string }

/** Pura: arma las propuestas (o errores) y cuenta lo que quedó pendiente. */
export async function convert(ctx: Pick<WriteCtx, 'col' | 'vault' | 'sources' | 'pending'>, a: ConvertIn, reserved = new Set<string>()) {
  const free = async (p: string) => reserved.has(p) || Boolean(ctx.pending?.(p)) || ctx.vault.exists(p);
  const ok: Proposal[] = [], errores: string[] = [];
  const take = (r: Proposal | { error: string; detail?: string }, what: string) => {
    if (isBad(r)) errores.push(`${what}: ${r.error}${r.detail ? ' (' + r.detail + ')' : ''}`);
    else {
      if (hasNexusCtx(ctx.sources) || isNexusContent(r.contenido)) r.origen = 'nexus';
      reserved.add(r.destino);
      ok.push(r);
    }
  };
  const titulo = String(a.titulo ?? '').trim();
  if (a.nota?.trim()) take(await buildNote(free, { titulo, contenido: a.nota, materia: a.materia, tema: a.tema }), 'nota');
  if (a.diagrama?.fuente) take(await buildDiagram(free, { tipo: a.diagrama.tipo, titulo: `${titulo} · diagrama`, fuente: a.diagrama.fuente, materia: a.materia, tema: a.tema } as DiagIn), 'diagrama');
  const fuente = a.fuente && ctx.sources.some((s) => s.ruta === a.fuente) ? a.fuente : undefined;
  const b = budget();
  const cards = chunk(a.tarjetas ?? [], b.batchC || MAX_CARDS), qs = chunk(a.preguntas ?? [], b.batchQ || MAX_QUESTIONS);
  cards.forEach((c) => take(buildCards(ctx.col, a.mazo || titulo, c, fuente), 'tarjetas'));
  const examSeg = safeSegment(one(titulo, 120));
  const firstExam = qs.length && examSeg ? `exams-bank/${examSeg}.md` : '';
  const pendExam = firstExam ? ctx.pending?.(firstExam) : undefined;
  const examCanMerge = Boolean(firstExam) && !(await ctx.vault.exists(firstExam)) && (pendExam ? pendExam.tipo === 'examen' : !reserved.has(firstExam));
  qs.forEach((q, i) => take(buildExam(examCanMerge || qs.length <= 1 ? titulo : `${titulo} · Parte ${i + 1}`, undefined, q), 'preguntas'));
  return { ok, errores, pendientes: { tarjetas: 0, preguntas: 0 } };
}

export function makeConvertTools(ctx: WriteCtx): ToolSet {
  const turn = turnCount(ctx);
  const reserved = new Set<string>();
  return {
    convertir_clase: tool({
      description: 'Convierte el material de UNA clase (que ya leíste o pegó el usuario) en propuestas separadas: nota estructurada, diagrama, tarjetas y preguntas de simulacro (por lotes según presupuesto). Ninguna se guarda: el usuario revisa y acepta cada una. Llámala UNA vez con todo.',
      inputSchema: jsonSchema<ConvertIn>({ type: 'object', properties: { titulo: { ...str, description: 'Nombre de la clase' }, materia: str, tema: str, nota: { ...str, description: 'Markdown estructurado de la clase (opcional)' }, mazo: { ...str, description: 'Mazo de destino de las tarjetas (por defecto, el título)' }, tarjetas: { type: 'array', items: { type: 'object', properties: { pregunta: str, respuesta: str, cloze: str }, additionalProperties: false } }, preguntas: { type: 'array', items: { type: 'object', properties: { texto: str, opciones: { type: 'array', items: str }, correcta: str, explicacion: str, tema: str }, required: ['texto', 'opciones', 'correcta'], additionalProperties: false } }, diagrama: { type: 'object', properties: { tipo: { type: 'string', enum: ['mapa', 'flujo', 'diagrama'] }, fuente: str }, required: ['tipo', 'fuente'], additionalProperties: false }, fuente: { ...str, description: 'Ruta de la nota de origen devuelta por una herramienta (opcional)' } }, required: ['titulo'], additionalProperties: false }),
      execute: async (a) => {
        if (!ctx.allowed()) return { error: 'El usuario no pidió crear ni modificar nada: no se propone nada.' };
        const maxT = budget().maxTurn, r = await convert(ctx, a, reserved);
        const shown: Proposal[] = [], dropped: Proposal[] = [];
        for (const p of r.ok) {
          if (hasNexusCtx(ctx.sources) || isNexusContent(p.contenido)) p.origen = 'nexus';
          const prev = ctx.pending?.(p.destino);
          const merged = prev ? mergeProposal(prev, p) : null;
          if (merged) {
            if (ctx.onMerge) ctx.onMerge(merged);
            else ctx.propose(merged);
            const idx = shown.findIndex((x) => x.destino === merged.destino);
            if (idx >= 0) shown[idx] = merged; else shown.push(merged);
            continue;
          }
          if (turn.n >= maxT) { dropped.push(p); continue; }
          turn.n++;
          ctx.propose(p);
          shown.push(p);
        }
        const by = (t: Proposal['tipo']) => dropped.filter((p) => p.tipo === t);
        const notas = by('nota').length, diagramas = by('diagrama').length;
        const otros = dropped.filter((p) => p.tipo !== 'tarjetas' && p.tipo !== 'examen' && p.tipo !== 'nota' && p.tipo !== 'diagrama').length;
        const pendientes = {
          tarjetas: r.pendientes.tarjetas + by('tarjetas').reduce((s, p) => s + p.items.length, 0),
          preguntas: r.pendientes.preguntas + by('examen').reduce((s, p) => s + p.items.length, 0),
          ...(notas ? { notas } : {}),
          ...(diagramas ? { diagramas } : {}),
          ...(otros ? { otros } : {}),
        };
        const aviso = dropped.length ? `Límite de propuestas del turno (${maxT}): se propusieron ${shown.length} de ${r.ok.length}${pendientes.tarjetas ? `; ${pendientes.tarjetas} tarjetas pendientes` : ''}${pendientes.preguntas ? `; ${pendientes.preguntas} preguntas pendientes` : ''}${notas ? `; ${notas} nota(s) pendiente(s)` : ''}${diagramas ? `; ${diagramas} diagrama(s) pendiente(s)` : ''}${otros ? `; ${otros} pendiente(s)` : ''}.` : undefined;
        return { estado: 'PROPUESTAS mostradas al usuario; no se ha guardado nada hasta que pulse Aceptar en cada una.', propuestas: shown.map((p) => p.resumen), errores: r.errores, pendientes, ...(aviso ? { aviso } : {}) };
      },
    }),
  };
}
