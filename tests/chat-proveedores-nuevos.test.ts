import { beforeEach, describe, expect, it } from 'vitest';
import { classify, redact } from '../src/chat/errors';
import { addKey, loadKeys, saveKeys } from '../src/chat/keys';
import { listModels } from '../src/chat/models';
import { BASE, BUDGET, loadModel, PROVIDERS, type ProviderId } from '../src/chat/providers';
import { runTurn } from '../src/chat/session';
import { defaultChat } from '../src/lib/settings';

const NEW = ['nvidia', 'mistral', 'cerebras', 'deepseek', 'together', 'openai', 'xai', 'tokenrouter'] as const;
// claves de PRUEBA armadas en ejecución: ningún literal parece una clave real (el escaneo de secretos de GitHub bloquea el push)
const mk = (pre: string, unit: string, n: number) => pre + unit.repeat(n);
const KEYS: Record<(typeof NEW)[number], string> = {
  nvidia: mk('nvapi-', 'AbCdEf12', 5), mistral: mk('', 'aB3dE5gH', 4), cerebras: mk('csk-', 'abcdef12', 3),
  deepseek: mk('sk-', '0123abcd', 4), together: mk('tgp_v1_', 'AbCdEf12', 5), openai: mk('sk-proj-', 'AbCdEf12', 5), xai: mk('xai-', 'AbCdEf12', 5), tokenrouter: mk('tr-', 'AbCdEf12', 5),
};
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
});
const chunk = (delta: object, fin: string | null = null) => `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: fin }] })}\n\n`;
const ok = () => new Response(chunk({ role: 'assistant', content: 'Hola' }) + chunk({}, 'stop') + 'data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });

describe.each(NEW)('%s', (p) => {
  it('registro coherente', () => {
    const i = PROVIDERS[p], b = BASE[p]!;
    expect(b.startsWith('https://')).toBe(true);
    expect(new URL(b).host).toBe(i.host);
    expect(i.model).toBeTruthy();
    expect(i.limits.rpm).toBeGreaterThan(0); expect(i.limits.rpd).toBeGreaterThan(0); expect(i.limits.tpm).toBeGreaterThan(0);
    expect(BUDGET[p].normal.histTokens).toBeLessThanOrEqual(BUDGET[p].amplio.histTokens);
    expect(BUDGET[p].amplio.histTokens).toBeLessThanOrEqual(BUDGET.kimi.amplio.histTokens);
    expect(defaultChat().limits[p]).toEqual(i.limits);
  });
  it('turno: solo a su host, con Bearer y sin clave en la URL', async () => {
    saveKeys(addKey(loadKeys(), p, 'a', KEYS[p])!);
    const calls: { url: string; auth: string | null }[] = [];
    const f = (async (u: unknown, init?: RequestInit) => { calls.push({ url: String(u), auth: new Headers(init?.headers).get('authorization') }); return ok(); }) as typeof fetch;
    const r = await runTurn({ messages: [{ role: 'user', content: 'hola' }], fetch: f, sleep: async () => {} });
    expect(r).toMatchObject({ ok: true, text: 'Hola' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(BASE[p] + '/chat/completions');
    expect(calls[0]!.auth).toBe('Bearer ' + KEYS[p]);
    expect(calls[0]!.url).not.toContain(KEYS[p]);
    expect(await loadModel(p, KEYS[p], f)).toBeTruthy();
  });
  it('«Ver modelos»: GET <base>/models con Bearer', async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const f = (async (u: unknown, init?: RequestInit) => { calls.push({ url: String(u), auth: new Headers(init?.headers).get('authorization') }); return new Response(JSON.stringify({ data: [{ id: 'x-embed' }, { id: 'zeta' }, { id: PROVIDERS[p].model }] }), { status: 200 }); }) as typeof fetch;
    const r = await listModels(p, KEYS[p], new AbortController().signal, f);
    expect(calls).toEqual([{ url: BASE[p] + '/models', auth: 'Bearer ' + KEYS[p] }]);
    expect(r).toMatchObject({ ok: true, ids: [PROVIDERS[p].model, 'zeta'], suggested: PROVIDERS[p].model });
  });
  it('redact enmascara su formato de clave', () => {
    expect(redact(`fallo con ${KEYS[p]} y más`)).not.toContain(KEYS[p]);
    expect(redact(`Authorization: Bearer ${KEYS[p]}`)).not.toContain(KEYS[p]);
  });
});

describe('fallo de red / CORS', () => {
  // cortes a mitad de respuesta: Chrome («network error») y Safari («The network connection was lost.»)
  it.each(['network error', 'The network connection was lost.'])('TypeError «%s» a mitad de respuesta → red', (m) => {
    expect(classify('deepseek', new TypeError(m)).kind).toBe('network');
  });
  it.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'])('TypeError «%s» → network con el nombre del proveedor', (m) => {
    const c = classify('nvidia', new TypeError(m));
    expect(c.kind).toBe('network');
    expect(c.detail?.provider).toBe('NVIDIA NIM');
  });
  it('en un turno no marca ni agota la clave', async () => {
    saveKeys(addKey(loadKeys(), 'nvidia', 'a', KEYS.nvidia)!);
    const f = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
    const r = await runTurn({ messages: [{ role: 'user', content: 'hola' }], fetch: f, sleep: async () => {} });
    expect(r).toMatchObject({ ok: false, code: 'network', detail: { provider: 'NVIDIA NIM' } });
    expect(loadKeys().keys[0]!.status).toBe('active');
  });
  it('«Ver modelos» sin HTTP también es network', async () => {
    const r = await listModels('xai' as ProviderId, KEYS.xai, new AbortController().signal, (async () => { throw new TypeError('Load failed'); }) as typeof fetch);
    expect(r).toMatchObject({ ok: false, c: { kind: 'network' } });
  });
});

describe('sin saldo rota; red solo con mensajes de fetch', () => {
  const c = (p: ProviderId, statusCode: number, responseBody = '') => classify(p, { statusCode, responseBody }, 1_000_000);
  it('402 y insufficient_quota → quota en los nuevos; Gemini/Groq no cambian', () => {
    expect(c('deepseek', 402, '{"error":{"message":"Insufficient Balance"}}').kind).toBe('quota');
    expect(c('openai', 429, '{"error":{"code":"insufficient_quota"}}').kind).toBe('quota');
    expect(c('openai', 429, '{"error":{"message":"Rate limit reached"}}').kind).toBe('rate');
    expect(c('cerebras', 429, '{"message":"too many requests per day"}').kind).toBe('quota');
    expect(c('tokenrouter', 402, '{"error":{"message":"Insufficient Balance"}}').kind).toBe('quota');
    expect(c('tokenrouter', 429, '{"error":{"code":"insufficient_quota"}}').kind).toBe('quota');
    expect(classify('tokenrouter', new TypeError('Failed to fetch')).kind).toBe('network');
    expect(c('openai', 403).kind).toBe('auth');
    expect(c('groq', 402).kind).toBe('other');
    expect(c('gemini', 429, '{"error":{"message":"x"}}').kind).toBe('rate');
  });
  it.each([['deepseek', 402, '{"error":{"message":"Insufficient Balance"}}'], ['openai', 429, '{"error":{"code":"insufficient_quota"}}']] as const)('%s sin saldo: rota y marca agotada la primera', async (p, st, body) => {
    let s = addKey(loadKeys(), p, 'a', KEYS[p])!;
    s = addKey(s, p, 'b', mk('sk-', 'segunda1', 3))!;
    saveKeys(s);
    const urls: (string | null)[] = [];
    const f = (async (_u: unknown, init?: RequestInit) => { const a = new Headers(init?.headers).get('authorization'); urls.push(a); return a === 'Bearer ' + KEYS[p] ? new Response(body, { status: st, headers: { 'content-type': 'application/json' } }) : ok(); }) as typeof fetch;
    const r = await runTurn({ messages: [{ role: 'user', content: 'hola' }], fetch: f, sleep: async () => {} });
    expect(r).toMatchObject({ ok: true, rotated: true });
    expect(loadKeys().keys[0]!.status).toBe('exhausted');
  });
  it('un TypeError genérico no es network', () => {
    expect(classify('nvidia', new TypeError("Cannot read properties of undefined (reading 'x')")).kind).toBe('other');
  });
  it('sin conexión (onLine false): network sin proveedor, para mostrar «sin conexión»', () => {
    const d = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    try {
      const r = classify('nvidia', new TypeError('Failed to fetch'));
      expect(r.kind).toBe('network');
      expect(r.detail?.provider).toBeUndefined();
    } finally { if (d) Object.defineProperty(globalThis, 'navigator', d); else delete (globalThis as { navigator?: unknown }).navigator; }
  });
  it('redact: formatos de clave sí; hash hex y ULID no', () => {
    for (const k of [KEYS.together, KEYS.openai, KEYS.mistral]) expect(redact('x ' + k)).not.toContain(k);
    const hex = 'da39a3ee5e6b4b0d3255bfef95601890afd80709', ulid = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
    expect(redact(`${hex} ${ulid}`)).toBe(`${hex} ${ulid}`);
  });
});
