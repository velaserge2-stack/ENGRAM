// Proveedores del asistente (contrato §3). El SDK solo entra con import() dinámico.
import type { LanguageModel } from 'ai';

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'kimi' | 'nvidia' | 'mistral' | 'cerebras' | 'deepseek' | 'together' | 'openai' | 'xai' | 'tokenrouter';
export interface Limits { rpm: number; rpd: number; tpm: number; tpd?: number }
interface ProviderInfo { name: string; host: string; model: string; limits: Limits }

// Por defecto de Gemini: el alias `gemini-flash-latest` (apunta al Flash estable más reciente, con nivel gratuito) en vez de un
// nombre fijo sin verificar. 🔸 No se pudo comprobar con la doc oficial; el usuario puede cambiarlo en Ajustes («Ver modelos disponibles»).
export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  gemini: { name: 'Gemini', host: 'generativelanguage.googleapis.com', model: 'gemini-flash-latest', limits: { rpm: 10, rpd: 250, tpm: 250_000 } },
  groq: { name: 'Groq', host: 'api.groq.com', model: 'llama-3.3-70b-versatile', limits: { rpm: 30, rpd: 1000, tpm: 12_000, tpd: 100_000 } },
  // 🔸 OpenRouter: modelo gratis con herramientas (Llama 3.3 70B); límites del nivel gratuito sin verificar (sin créditos ~20/min y 50/día).
  openrouter: { name: 'OpenRouter', host: 'openrouter.ai', model: 'meta-llama/llama-3.3-70b-instruct:free', limits: { rpm: 20, rpd: 50, tpm: 100_000 } },
  // 🔸 Kimi (Moonshot, api.moonshot.ai): K2 con llamadas a herramientas; los límites reales dependen del saldo acumulado.
  kimi: { name: 'Kimi', host: 'api.moonshot.ai', model: 'kimi-k2-0905-preview', limits: { rpm: 20, rpd: 1000, tpm: 128_000 } },
  // 🔸 Los siete siguientes hablan el dialecto OpenAI. Modelos y límites por defecto sin verificar con las APIs reales (el usuario los cambia en Ajustes).
  //   Tampoco está comprobado que cada uno permita CORS desde el navegador (NVIDIA NIM probablemente no; sus modelos `nvidia/…` también están en OpenRouter).
  nvidia: { name: 'NVIDIA NIM', host: 'integrate.api.nvidia.com', model: 'meta/llama-3.3-70b-instruct', limits: { rpm: 40, rpd: 1000, tpm: 100_000 } }, // claves `nvapi-…`, consola build.nvidia.com
  mistral: { name: 'Mistral', host: 'api.mistral.ai', model: 'mistral-small-latest', limits: { rpm: 60, rpd: 5000, tpm: 500_000 } },
  cerebras: { name: 'Cerebras', host: 'api.cerebras.ai', model: 'llama-3.3-70b', limits: { rpm: 30, rpd: 14_400, tpm: 60_000 } },
  deepseek: { name: 'DeepSeek', host: 'api.deepseek.com', model: 'deepseek-chat', limits: { rpm: 60, rpd: 10_000, tpm: 1_000_000 } },
  together: { name: 'Together AI', host: 'api.together.xyz', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', limits: { rpm: 60, rpd: 5000, tpm: 500_000 } },
  openai: { name: 'OpenAI', host: 'api.openai.com', model: 'gpt-4o-mini', limits: { rpm: 60, rpd: 10_000, tpm: 200_000 } },
  xai: { name: 'xAI (Grok)', host: 'api.x.ai', model: 'grok-3-mini', limits: { rpm: 60, rpd: 5000, tpm: 200_000 } },
  // 🔸 TokenRouter (solo api.tokenrouter.com; hay otros servicios con nombre parecido que NO se usan): gateway OpenAI-compatible, ids `proveedor/modelo`. Modelo y límites sin verificar.
  tokenrouter: { name: 'TokenRouter', host: 'api.tokenrouter.com', model: 'deepseek/deepseek-v4-pro', limits: { rpm: 60, rpd: 5000, tpm: 200_000 } },
};
/** Base OpenAI-compatible de los proveedores que usan `@ai-sdk/openai-compatible` (todos menos Gemini y Groq). */
export const BASE: Partial<Record<ProviderId, string>> = {
  openrouter: 'https://openrouter.ai/api/v1', kimi: 'https://api.moonshot.ai/v1', nvidia: 'https://integrate.api.nvidia.com/v1', mistral: 'https://api.mistral.ai/v1',
  cerebras: 'https://api.cerebras.ai/v1', deepseek: 'https://api.deepseek.com/v1', together: 'https://api.together.xyz/v1', openai: 'https://api.openai.com/v1', xai: 'https://api.x.ai/v1', tokenrouter: 'https://api.tokenrouter.com/v1',
};

// ───────── Presupuestos de contexto por proveedor y modo (Ajustes → Asistente → «Contexto») ─────────
export type CtxMode = 'normal' | 'amplio';
export interface Budget {
  /** tokens de salida pedidos (`maxOutputTokens`) */ maxOut: number;
  /** pasos modelo↔herramientas por turno */ steps: number;
  /** presupuesto del historial enviado, en tokens (≈ caracteres / 4) */ histTokens: number;
  /** fragmentos por herramienta: cuántos y de cuántos caracteres */ frag: { n: number; chars: number };
  /** máximo de caracteres que devuelve `leer_nota` por llamada */ noteChars: number;
  /** PDF: archivos revisados, páginas leídas por archivo y caracteres por fragmento */ pdf: { files: number; pages: number; chars: number };
  /** máximo de caracteres de una nota/diagrama que se puede proponer */ writeChars: number;
  /** tarjetas por lote */ batchC: number;
  /** preguntas por lote */ batchQ: number;
  /** máximo de propuestas por turno */ maxProposals: number;
  /** máximo de turnos/operaciones por turno */ maxTurn: number;
}
/** Tokens estimados de la instrucción de sistema + esquemas de herramientas (para comprobar el tope de Groq). */
export const SYS_TOKENS = 1500;
export const estTokens = (chars: number): number => Math.ceil(chars / 4);
/** Tope de caracteres que las herramientas pueden devolver en TODO un turno. */
export const toolCap = (b: Budget): number => b.histTokens * 4;
// 🔸 Cifras razonadas, sin verificar con las APIs reales: dependen del modelo elegido y del plan del usuario.
//   gemini: Flash admite ~1 M de contexto y hasta 65 k de salida; la cuota gratuita (TPM 250 k) se agota antes en «amplio».
//   groq: TPM 12 000 por petición (entrada + salida pedida): nunca > ~10 000 tokens estimados en total, en ningún modo.
//   openrouter: Llama 3.3 70B (128 k de contexto) u otro modelo gratuito: valores medios. kimi: K2 con 128–256 k.
//   Los siete nuevos: nunca por encima de kimi; cerebras (contexto corto en su nivel gratuito) y nvidia/together, más bajos.
export const BUDGET: Record<ProviderId, Record<CtxMode, Budget>> = {
  gemini: {
    normal: { maxOut: 16_384, steps: 8, histTokens: 32_000, frag: { n: 8, chars: 1000 }, noteChars: 16_000, pdf: { files: 3, pages: 80, chars: 1200 }, writeChars: 40_000, batchC: 40, batchQ: 25, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 65_536, steps: 16, histTokens: 200_000, frag: { n: 16, chars: 2000 }, noteChars: 80_000, pdf: { files: 6, pages: 250, chars: 2000 }, writeChars: 150_000, batchC: 100, batchQ: 60, maxProposals: 12, maxTurn: 20 },
  },
  groq: {
    normal: { maxOut: 3072, steps: 6, histTokens: 2000, frag: { n: 4, chars: 600 }, noteChars: 3000, pdf: { files: 2, pages: 40, chars: 600 }, writeChars: 12_000, batchC: 12, batchQ: 6, maxProposals: 4, maxTurn: 6 },
    amplio: { maxOut: 4096, steps: 6, histTokens: 2000, frag: { n: 5, chars: 700 }, noteChars: 4000, pdf: { files: 2, pages: 60, chars: 700 }, writeChars: 16_000, batchC: 15, batchQ: 8, maxProposals: 6, maxTurn: 8 },
  },
  openrouter: {
    normal: { maxOut: 8192, steps: 8, histTokens: 16_000, frag: { n: 6, chars: 800 }, noteChars: 10_000, pdf: { files: 3, pages: 60, chars: 800 }, writeChars: 30_000, batchC: 25, batchQ: 15, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 16_384, steps: 12, histTokens: 48_000, frag: { n: 10, chars: 1200 }, noteChars: 32_000, pdf: { files: 4, pages: 120, chars: 1200 }, writeChars: 60_000, batchC: 50, batchQ: 30, maxProposals: 12, maxTurn: 20 },
  },
  kimi: {
    normal: { maxOut: 8192, steps: 8, histTokens: 24_000, frag: { n: 8, chars: 1000 }, noteChars: 16_000, pdf: { files: 3, pages: 80, chars: 1000 }, writeChars: 40_000, batchC: 35, batchQ: 20, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 32_768, steps: 14, histTokens: 96_000, frag: { n: 14, chars: 1600 }, noteChars: 50_000, pdf: { files: 5, pages: 160, chars: 1600 }, writeChars: 100_000, batchC: 80, batchQ: 45, maxProposals: 12, maxTurn: 20 },
  },
  nvidia: {
    normal: { maxOut: 4096, steps: 8, histTokens: 16_000, frag: { n: 6, chars: 800 }, noteChars: 10_000, pdf: { files: 3, pages: 60, chars: 800 }, writeChars: 24_000, batchC: 25, batchQ: 15, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 16_384, steps: 12, histTokens: 48_000, frag: { n: 10, chars: 1200 }, noteChars: 32_000, pdf: { files: 4, pages: 120, chars: 1200 }, writeChars: 60_000, batchC: 50, batchQ: 30, maxProposals: 12, maxTurn: 20 },
  },
  mistral: {
    normal: { maxOut: 8192, steps: 8, histTokens: 20_000, frag: { n: 8, chars: 1000 }, noteChars: 14_000, pdf: { files: 3, pages: 60, chars: 1000 }, writeChars: 35_000, batchC: 35, batchQ: 20, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 16_384, steps: 14, histTokens: 64_000, frag: { n: 12, chars: 1500 }, noteChars: 40_000, pdf: { files: 4, pages: 140, chars: 1500 }, writeChars: 80_000, batchC: 70, batchQ: 40, maxProposals: 12, maxTurn: 20 },
  },
  cerebras: {
    normal: { maxOut: 4096, steps: 8, histTokens: 8000, frag: { n: 5, chars: 700 }, noteChars: 6000, pdf: { files: 2, pages: 40, chars: 700 }, writeChars: 24_000, batchC: 20, batchQ: 12, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 8192, steps: 10, histTokens: 24_000, frag: { n: 8, chars: 1000 }, noteChars: 16_000, pdf: { files: 3, pages: 80, chars: 1000 }, writeChars: 40_000, batchC: 35, batchQ: 20, maxProposals: 10, maxTurn: 16 },
  },
  deepseek: {
    normal: { maxOut: 8192, steps: 8, histTokens: 20_000, frag: { n: 8, chars: 1000 }, noteChars: 14_000, pdf: { files: 3, pages: 60, chars: 1000 }, writeChars: 35_000, batchC: 35, batchQ: 20, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 8192, steps: 14, histTokens: 64_000, frag: { n: 12, chars: 1500 }, noteChars: 40_000, pdf: { files: 4, pages: 140, chars: 1500 }, writeChars: 80_000, batchC: 70, batchQ: 40, maxProposals: 12, maxTurn: 20 },
  },
  together: {
    normal: { maxOut: 4096, steps: 8, histTokens: 16_000, frag: { n: 6, chars: 800 }, noteChars: 10_000, pdf: { files: 3, pages: 60, chars: 800 }, writeChars: 24_000, batchC: 25, batchQ: 15, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 16_384, steps: 12, histTokens: 48_000, frag: { n: 10, chars: 1200 }, noteChars: 32_000, pdf: { files: 4, pages: 120, chars: 1200 }, writeChars: 60_000, batchC: 50, batchQ: 30, maxProposals: 12, maxTurn: 20 },
  },
  openai: {
    normal: { maxOut: 8192, steps: 8, histTokens: 20_000, frag: { n: 8, chars: 1000 }, noteChars: 14_000, pdf: { files: 3, pages: 60, chars: 1000 }, writeChars: 35_000, batchC: 35, batchQ: 20, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 16_384, steps: 14, histTokens: 64_000, frag: { n: 12, chars: 1500 }, noteChars: 40_000, pdf: { files: 4, pages: 140, chars: 1500 }, writeChars: 80_000, batchC: 70, batchQ: 40, maxProposals: 12, maxTurn: 20 },
  },
  xai: {
    normal: { maxOut: 8192, steps: 8, histTokens: 20_000, frag: { n: 8, chars: 1000 }, noteChars: 14_000, pdf: { files: 3, pages: 60, chars: 1000 }, writeChars: 35_000, batchC: 35, batchQ: 20, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 16_384, steps: 14, histTokens: 64_000, frag: { n: 12, chars: 1500 }, noteChars: 40_000, pdf: { files: 4, pages: 140, chars: 1500 }, writeChars: 80_000, batchC: 70, batchQ: 40, maxProposals: 12, maxTurn: 20 },
  },
  tokenrouter: {
    normal: { maxOut: 8192, steps: 8, histTokens: 20_000, frag: { n: 8, chars: 1000 }, noteChars: 14_000, pdf: { files: 3, pages: 60, chars: 1000 }, writeChars: 35_000, batchC: 35, batchQ: 20, maxProposals: 6, maxTurn: 10 },
    amplio: { maxOut: 16_384, steps: 14, histTokens: 64_000, frag: { n: 12, chars: 1500 }, noteChars: 40_000, pdf: { files: 4, pages: 140, chars: 1500 }, writeChars: 80_000, batchC: 70, batchQ: 40, maxProposals: 12, maxTurn: 20 },
  },
};
let mode: CtxMode = 'normal', active: ProviderId = 'gemini';
/** El proveedor de la clave en uso (lo fija la sesión antes de cada intento; las herramientas lo leen al ejecutarse). */
export const setActive = (p: ProviderId): void => { active = p; };
export const activeProvider = (): ProviderId => active;
export const budget = (p: ProviderId = active, m: CtxMode = mode): Budget => BUDGET[p][m];
/** Tope de la nota escrita por el asistente tras «Editar» (el mayor de todos los modos). */
export const MAX_WRITE = 150_000;

export function loadCore(): Promise<typeof import('ai')> {
  return import('ai');
}

let chosen: Partial<Record<ProviderId, string>> = {};
/** Modelos elegidos en Ajustes (`settings.chat.models`) y modo de contexto (`settings.chat.context`); la interfaz lo fija antes de cada turno o prueba. */
export const setModels = (m: Partial<Record<ProviderId, string>> | undefined, context?: CtxMode): void => { chosen = { ...m }; if (context) mode = context === 'amplio' ? 'amplio' : 'normal'; };
export const modelOf = (p: ProviderId): string => chosen[p] || PROVIDERS[p].model;

/** Siempre el objeto modelo (una cadena activaría @ai-sdk/gateway). `fetchImpl` solo para pruebas. */
export async function loadModel(p: ProviderId, apiKey: string, fetchImpl?: typeof fetch): Promise<LanguageModel> {
  const model = modelOf(p);
  if (p === 'gemini') {
    const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
    return createGoogleGenerativeAI({ apiKey, fetch: fetchImpl })(model);
  }
  if (p === 'groq') {
    const { createGroq } = await import('@ai-sdk/groq');
    return createGroq({ apiKey, fetch: fetchImpl })(model);
  }
  // Todos los demás hablan el dialecto OpenAI; la clave va solo en `Authorization: Bearer` (lo hace el SDK); sin cabeceras HTTP-Referer/X-Title.
  const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
  return createOpenAICompatible({ name: p, baseURL: BASE[p]!, apiKey, fetch: fetchImpl })(model);
}
