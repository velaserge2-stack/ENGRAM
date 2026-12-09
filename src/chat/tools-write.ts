// Herramientas de ESCRITURA del Asistente (Fase 3b). NUNCA escriben: solo validan con los parsers reales y devuelven una
// PROPUESTA que la interfaz muestra en una vista previa; se escribe únicamente cuando el usuario pulsa «Aceptar» (preview.tsx).
// Solo se ofrecen si el último mensaje del usuario pide crear/agregar/modificar (`wantsWrite`) y cada una lo vuelve a comprobar.
import { jsonSchema, tool, type ToolSet } from 'ai';
import { budget } from './providers';
import { turnCount, buildCards, buildEvent, buildEventEdit, buildExam, isBad, mergeProposal, type CardIn, type EventFields, type Proposal, type QIn } from './proposal';
import { buildDeleteBank, buildDeleteDeck, buildDeleteEvent, buildDeleteNote, MAX_DELETES, named } from './delete';
import { buildDiagram, buildExamDate, buildNote, type DiagIn, type ExamIn, type NoteIn } from './make';
import { isNexusContent } from '../lib/guard';
import { hasNexusCtx, type ToolCtx } from './tools';

export interface WriteCtx extends ToolCtx {
  /** ¿el último mensaje del usuario pidió escribir? (se evalúa en cada llamada) */
  allowed: () => boolean;
  propose: (p: Proposal) => void;
  /** último mensaje del usuario (borrar: el objetivo debe aparecer ahí) */
  userText?: string;
  /** propuesta pendiente en este turno para `dest` (fusión o edición encadenada) */
  pending?: (dest: string) => Proposal | undefined;
  /** notifica al integrador cuando se fusionó sobre una propuesta pendiente */
  onMerge?: (p: Proposal) => void;
}
const str = { type: 'string' } as const;
const NO = { error: 'El usuario no pidió crear ni modificar nada: no se propone nada.' };
const EV = { titulo: str, fecha: { ...str, description: 'AAAA-MM-DD' }, inicio: { ...str, description: 'HH:MM' }, fin: { ...str, description: 'HH:MM' }, materia: str, nota: str, tipo: { type: 'string', enum: ['clase', 'actividad', 'estudio', 'examen', 'otro'] } } as const;

export function makeWriteTools(ctx: WriteCtx): ToolSet {
  let n = 0; // propuestas de ESTA fábrica en este turno
  const turn = turnCount(ctx);
  const reserved = new Set<string>(); // rutas ya propuestas en este turno (dos notas con el mismo título no chocan)
  const free = async (p: string) => reserved.has(p) || Boolean(ctx.pending?.(p)) || ctx.vault.exists(p);
  const out = (p: Proposal | { error: string; detail?: string }) => {
    if (isBad(p)) return { error: `No válido (${p.error}${p.detail ? ': ' + p.detail : ''}). ${['exists', 'pasada', 'temas', 'fecha'].includes(p.error) ? 'No lo cambies por tu cuenta: díselo al usuario y pregúntale.' : 'Corrige y vuelve a intentar.'}` };
    if (hasNexusCtx(ctx.sources) || isNexusContent(p.contenido)) p.origen = 'nexus';
    const prev = ctx.pending?.(p.destino);
    const merged = prev ? mergeProposal(prev, p) : null;
    if (merged) {
      reserved.add(merged.destino);
      if (ctx.onMerge) ctx.onMerge(merged);
      else ctx.propose(merged);
      return { estado: 'PROPUESTA actualizada (fusionada con la pendiente del turno); no se ha guardado nada hasta que pulse Aceptar.', resumen: merged.resumen, ...(merged.aviso ? { aviso: merged.aviso } : {}) };
    }
    const maxP = budget().maxProposals, maxT = budget().maxTurn;
    if (n >= maxP || turn.n >= maxT) return { error: `Límite alcanzado: ya hay ${Math.min(n, maxP)} propuestas en este turno. No propongas más; dile al usuario que pida el resto después de revisar estas.` };
    n++; turn.n++;
    reserved.add(p.destino);
    ctx.propose(p);
    return { estado: 'PROPUESTA mostrada al usuario; no se ha guardado nada hasta que pulse Aceptar.', resumen: p.resumen, ...(p.aviso ? { aviso: p.aviso } : {}) };
  };
  return {
    crear_tarjetas: tool({
      description: 'Propone tarjetas nuevas para un mazo (existente o nuevo). Úsala tras leer notas o PDF. No guarda: el usuario revisa y acepta.',
      inputSchema: jsonSchema<{ mazo: string; tarjetas: CardIn[]; fuente?: string }>({ type: 'object', properties: { mazo: str, tarjetas: { type: 'array', items: { type: 'object', properties: { pregunta: str, respuesta: str, cloze: { ...str, description: 'Alternativa: frase con huecos {{c1::texto}}' } }, additionalProperties: false } }, fuente: { ...str, description: 'Ruta de la nota de origen devuelta por una herramienta (opcional)' } }, required: ['mazo', 'tarjetas'], additionalProperties: false }),
      execute: async ({ mazo, tarjetas, fuente }) => {
        if (!ctx.allowed()) return NO;
        return out(buildCards(ctx.col, mazo, tarjetas, fuente && ctx.sources.some((s) => s.ruta === fuente) ? fuente : undefined));
      },
    }),
    crear_examen: tool({
      description: 'Propone un banco de preguntas de opción múltiple (simulacro) nuevo. No guarda: el usuario revisa y acepta. Si excede el lote, devuelve aviso con las pendientes.',
      inputSchema: jsonSchema<{ nombre: string; minutos?: number; preguntas: QIn[] }>({ type: 'object', properties: { nombre: str, minutos: { type: 'number' }, preguntas: { type: 'array', items: { type: 'object', properties: { texto: str, opciones: { type: 'array', items: str }, correcta: { ...str, description: 'Letra A–F de la opción correcta' }, explicacion: str, tema: str }, required: ['texto', 'opciones', 'correcta'], additionalProperties: false } } }, required: ['nombre', 'preguntas'], additionalProperties: false }),
      execute: async ({ nombre, minutos, preguntas }) => {
        if (!ctx.allowed()) return NO;
        return out(buildExam(nombre, minutos, preguntas));
      },
    }),
    crear_nota: tool({
      description: 'Propone una NOTA nueva (Markdown) en la sección Notas. Solo si el usuario pidió crear una nota; úsala tras leer sus fuentes. No guarda: el usuario revisa y acepta. Nunca sobrescribe (si el título existe, añade « (2)»). Si supera el límite del proveedor, créala por partes.',
      inputSchema: jsonSchema<NoteIn>({ type: 'object', properties: { titulo: str, contenido: { ...str, description: 'Markdown; sin frontmatter' }, materia: { ...str, description: 'Opcional; sin materia queda en «Sin clasificar»' }, tema: { ...str, description: 'Opcional' }, tags: { type: 'array', items: str } }, required: ['titulo', 'contenido'], additionalProperties: false }),
      execute: async (a) => (ctx.allowed() ? out(await buildNote(free, a)) : NO),
    }),
    crear_diagrama: tool({
      description: 'Propone una nota de DIAGRAMA nueva: mapa mental (mapa), diagrama de flujo (flujo) o diagrama libre (diagrama). `fuente` es texto plano, nunca dentro de ```; se valida con el analizador real y, si falla, devuelve la línea y el código para que corrijas. No guarda: el usuario revisa y acepta. Tres gramáticas. mapa: primera línea = idea central, luego árbol con dos espacios por nivel: "Cardiología\\n- Anatomía\\n  - Cámaras\\n- Fisiología". flujo: una cadena por línea con flechas; (texto) = inicio/fin, [texto] = paso, {texto} = decisión; flecha con etiqueta: -- sí -->; "(Inicio) --> [Triaje] --> {¿Inestable?}\\n{¿Inestable?} -- sí --> [Reanimación]\\n{¿Inestable?} -- no --> (Fin)". diagrama: nodos [texto] unidos por --> (flecha) o --- (línea): "[Triaje] --- [Revisión]\\n[Triaje] --> [Alta]". Texto de nodo corto, máx. ~40 nodos, sin otra sintaxis.',
      inputSchema: jsonSchema<DiagIn>({ type: 'object', properties: { tipo: { type: 'string', enum: ['mapa', 'flujo', 'diagrama'] }, titulo: str, fuente: { ...str, description: 'Gramática del diagrama' }, materia: str, tema: str }, required: ['tipo', 'titulo', 'fuente'], additionalProperties: false }),
      execute: async (a) => (ctx.allowed() ? out(await buildDiagram(free, a)) : NO),
    }),
    registrar_examen: tool({
      description: 'Propone REGISTRAR un examen con fecha en la sección Exámenes (para el ritmo de repaso), no un banco de preguntas. Fecha AAAA-MM-DD de hoy o futura; `temas` deben ser mazos, carpetas o `tag:x` que existan. Nunca sobrescribe. No guarda: el usuario revisa y acepta.',
      inputSchema: jsonSchema<ExamIn>({ type: 'object', properties: { nombre: str, fecha: { ...str, description: 'AAAA-MM-DD' }, temas: { type: 'array', items: str }, meta_retencion: { type: 'number', description: '0.5–0.99 (por omisión 0.9)' }, dias_repaso_final: { type: 'number', description: '0–60 (por omisión 7)' } }, required: ['nombre', 'fecha', 'temas'], additionalProperties: false }),
      execute: async (a) => (ctx.allowed() ? out(await buildExamDate(free, ctx.col, ctx.today, a)) : NO),
    }),
    agregar_evento: tool({
      description: 'Propone un evento nuevo en el calendario del usuario. No guarda: el usuario revisa y acepta.',
      inputSchema: jsonSchema<Partial<EventFields>>({ type: 'object', properties: EV, required: ['titulo', 'fecha', 'inicio', 'fin'], additionalProperties: false }),
      execute: async (f) => (ctx.allowed() ? out(buildEvent(f)) : NO),
    }),
    modificar_evento: tool({
      description: 'Propone cambiar un evento propio ya existente (se identifica por título y la fecha en que ocurre). Nunca borra. No guarda: el usuario revisa y acepta.',
      inputSchema: jsonSchema<{ titulo?: string; fecha: string; cambios: Partial<EventFields> }>({ type: 'object', properties: { titulo: str, fecha: { ...str, description: 'Fecha actual del evento AAAA-MM-DD' }, cambios: { type: 'object', properties: EV, additionalProperties: false } }, required: ['fecha', 'cambios'], additionalProperties: false }),
      execute: async (q) => (ctx.allowed() ? out(await buildEventEdit(ctx.vault, q)) : NO),
    }),
  };
}

const NO_DEL = { error: 'El usuario no pidió borrar nada: no se propone nada.' };
/**
 * Herramientas de BORRADO: igual que las demás, solo PROPONEN. Borrar = mover a la papelera existente, con confirmación en la
 * interfaz; nunca definitivo ni vaciar la papelera. Solo se ofrecen si el último mensaje del USUARIO lo pide (`wantsDelete`).
 */
export function makeDeleteTools(ctx: WriteCtx): ToolSet {
  let n = 0; // propuestas de borrado de este turno
  const out = (p: Proposal | { error: string; detail?: string }) => {
    if (isBad(p)) return { error: `No válido (${p.error}${p.detail ? ': ' + p.detail : ''}). ${p.error === 'varios' ? 'Pide al usuario que precise cuál.' : 'Díselo al usuario; no inventes otro nombre.'}` };
    if (!named(ctx.userText ?? '', p)) return { error: 'El usuario no nombró ese objetivo en su mensaje: no se propone nada. Pregúntale cuál quiere borrar.' };
    if (n >= MAX_DELETES) return { error: `Límite alcanzado: ya hay ${MAX_DELETES} propuestas de borrado en este turno. No propongas más.` };
    n++;
    ctx.propose(p);
    return { estado: 'PROPUESTA de borrado mostrada al usuario; no se ha movido nada hasta que confirme. Irá a la papelera y podrá restaurarlo.', resumen: p.resumen };
  };
  const one = (description: string, extra: Record<string, unknown>, run: (q: any) => Promise<Proposal | { error: string; detail?: string }>) => tool({
    description: `${description} Solo si el usuario lo pidió con claridad; un solo objetivo por llamada. Solo propone: lo mueve a la papelera tras confirmar (nunca definitivo).`,
    inputSchema: jsonSchema<Record<string, string>>({ type: 'object', properties: { nombre: { ...str, description: 'Nombre o ruta exacta de lo que existe' }, ...extra }, required: ['nombre'], additionalProperties: false }),
    execute: async (q) => (ctx.allowed() ? out(await run(q)) : NO_DEL),
  });
  return {
    borrar_nota: one('Propone mover una nota a la papelera.', {}, (q) => buildDeleteNote(ctx.vault, q.nombre)),
    borrar_mazo: one('Propone mover un mazo a la papelera (los repasos del historial se conservan).', {}, (q) => buildDeleteDeck(ctx.col, ctx.vault, q.nombre)),
    borrar_banco: one('Propone mover un banco de preguntas (simulacro) a la papelera.', {}, (q) => buildDeleteBank(ctx.vault, q.nombre)),
    borrar_evento: tool({
      description: 'Propone quitar un evento PROPIO del calendario (una ocurrencia o la serie entera; los importados son de solo lectura). Solo si el usuario lo pidió con claridad. Solo propone; se puede deshacer.',
      inputSchema: jsonSchema<{ titulo?: string; fecha: string; alcance?: string }>({ type: 'object', properties: { titulo: str, fecha: { ...str, description: 'Fecha de la ocurrencia AAAA-MM-DD' }, alcance: { type: 'string', enum: ['ocurrencia', 'serie'] } }, required: ['fecha'], additionalProperties: false }),
      execute: async (q) => (ctx.allowed() ? out(await buildDeleteEvent(ctx.vault, q)) : NO_DEL),
    }),
  };
}
