import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jsonSchema, tool } from 'ai';
import { addKey, loadKeys, saveKeys } from '../src/chat/keys';
import { BUDGET, setActive, setModels, SYS_TOKENS } from '../src/chat/providers';
import { busy, runTurn } from '../src/chat/session';
import { loadUsage } from '../src/chat/usage';

const store = new Map<string, string>();
const SK1 = 'gsk_PRIMERAclave1234567890', SK2 = 'gsk_SEGUNDAclave1234567890';
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  let s = addKey(loadKeys(), 'groq', 'uno', SK1)!;
  s = addKey(s, 'groq', 'dos', SK2)!;
  saveKeys(s);
});

const chunk = (delta: object, extra: object = {}) => `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: null }], ...extra })}\n\n`;
const sse = (text: string) => new Response(
  chunk({ role: 'assistant', content: text }) +
  `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } }, usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } })}\n\ndata: [DONE]\n\n`,
  { status: 200, headers: { 'content-type': 'text/event-stream', 'x-ratelimit-remaining-requests': '99', 'x-ratelimit-limit-requests': '100' } });
const err = (status: number, body = '{"error":{"message":"x"}}', headers: Record<string, string> = {}) => new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });

function fake(...rs: Array<Response | (() => Response) | Error>) {
  const calls: Array<{ auth: string | null }> = [];
  const f = (async (_u: unknown, init?: RequestInit) => {
    calls.push({ auth: new Headers(init?.headers).get('authorization') });
    const r = rs[Math.min(calls.length - 1, rs.length - 1)]!;
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r() : r.clone();
  }) as typeof fetch;
  return { f, calls };
}
const base = { messages: [{ role: 'user' as const, content: 'hola' }], sleep: async () => {} };

describe('chat session', () => {
  it('éxito: un solo fetch, sin reintentos, texto y uso', async () => {
    const { f, calls } = fake(sse('Hola'));
    const chunks: string[] = [];
    const r = await runTurn({ ...base, fetch: f, onText: (d) => chunks.push(d) });
    expect(r).toMatchObject({ ok: true, text: 'Hola', alias: 'uno', rotated: false, tokens: 7 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.auth).toBe('Bearer ' + SK1);
    expect(chunks.join('')).toBe('Hola');
    expect(Object.values(loadUsage().perKey)[0]!.req).toBe(1);
    expect(busy()).toBe(false);
  });
  it('quota (429 por día) rota una vez a la segunda clave', async () => {
    const { f, calls } = fake(err(429, 'Rate limit: tokens per day (TPD)'), sse('ok'));
    const st: string[] = [];
    const r = await runTurn({ ...base, fetch: f, onStatus: (s) => st.push(s.code) });
    expect(r).toMatchObject({ ok: true, alias: 'dos', rotated: true });
    expect(calls.map((c) => c.auth)).toEqual(['Bearer ' + SK1, 'Bearer ' + SK2]);
    expect(loadKeys().keys[0]!.status).toBe('exhausted');
    expect(st).toEqual(['rotated']);
  });
  it('401 marca invalid y rota; si la segunda también falla, no hay tercera', async () => {
    const { f, calls } = fake(err(401), err(401));
    const r = await runTurn({ ...base, fetch: f });
    expect(r).toMatchObject({ ok: false, code: 'auth', rotated: true });
    expect(calls).toHaveLength(2);
    expect(loadKeys().keys.map((k) => k.status)).toEqual(['invalid', 'invalid']);
  });
  it('429 por minuto espera retry-after (tope 60 s) con la misma clave', async () => {
    const { f, calls } = fake(err(429, 'tokens per minute', { 'retry-after': '500' }), sse('ok'));
    const waits: number[] = [];
    const r = await runTurn({ ...base, fetch: f, sleep: async (ms) => void waits.push(ms) });
    expect(r).toMatchObject({ ok: true, alias: 'uno', rotated: false });
    expect(waits).toEqual([60_000]);
    expect(calls.map((c) => c.auth)).toEqual(['Bearer ' + SK1, 'Bearer ' + SK1]);
  });
  it('red, 5xx y cancelado no rotan', async () => {
    for (const rs of [new TypeError('Failed to fetch'), err(503)]) {
      const { f, calls } = fake(rs);
      const r = await runTurn({ ...base, fetch: f });
      expect(r.ok).toBe(false);
      expect(calls).toHaveLength(1);
      expect(loadKeys().keys.every((k) => k.status === 'active')).toBe(true);
    }
    const ac = new AbortController(); ac.abort();
    const { f, calls } = fake(sse('x'));
    expect(await runTurn({ ...base, fetch: f, signal: ac.signal })).toMatchObject({ ok: false, code: 'aborted' });
    expect(calls.length).toBeLessThanOrEqual(1);
  });
  it('404 de modelo: no rota, no marca la clave y el detalle no filtra la clave', async () => {
    const { f, calls } = fake(err(404, `{"error":{"code":"model_not_found","message":"The model does not exist ${SK1}"}}`));
    const r = await runTurn({ ...base, fetch: f });
    expect(r).toMatchObject({ ok: false, code: 'model', detail: { status: 404, code: 'model_not_found', model: 'llama-3.3-70b-versatile' } });
    expect(JSON.stringify(r)).not.toContain(SK1);
    expect(calls).toHaveLength(1);
    expect(loadKeys().keys.every((k) => k.status === 'active')).toBe(true);
  });
  it('sin respuesta a tiempo: kind timeout', async () => {
    const f = ((_u: unknown, init?: RequestInit) => new Promise((_, rej) => init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' }))))) as typeof fetch;
    expect(await runTurn({ ...base, fetch: f, timeoutMs: 20 })).toMatchObject({ ok: false, code: 'timeout' });
  });
  it('busy: la segunda llamada simultánea se rechaza', async () => {
    const { f } = fake(sse('a'));
    const p = runTurn({ ...base, fetch: f });
    expect(busy()).toBe(true);
    expect(await runTurn({ ...base, fetch: f })).toMatchObject({ ok: false, code: 'busy' });
    await p;
    expect(busy()).toBe(false);
  });
  it('sin claves: nokey; el mensaje de error no filtra la clave', async () => {
    store.clear();
    expect(await runTurn({ ...base })).toMatchObject({ ok: false, code: 'nokey' });
    saveKeys(addKey(loadKeys(), 'groq', 'a', SK1)!);
    const { f } = fake(err(500, `{"error":{"message":"fallo con ${SK1}"}}`));
    const r = await runTurn({ ...base, fetch: f });
    expect(JSON.stringify(r)).not.toContain(SK1);
  });
  it('finishReason stop/length y corte por pasos calculan truncated', async () => {
    const rStop = await runTurn({ ...base, fetch: fake(sse('Hola')).f });
    expect(rStop).toMatchObject({ ok: true, finishReason: 'stop', truncated: false });

    const lenResp = new Response(
      chunk({ role: 'assistant', content: 'Cortado' }) +
      `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'length' }] })}\n\ndata: [DONE]\n\n`,
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
    const rLen = await runTurn({ ...base, fetch: fake(lenResp).f });
    expect(rLen).toMatchObject({ ok: true, finishReason: 'length', truncated: true });

    let n = 0;
    const tools = { t: tool({ description: 't', inputSchema: jsonSchema({ type: 'object' }), execute: async () => ({ ok: 1 }) }) };
    const stepResp = (ev: string) => new Response(ev + 'data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    const fx = (async () => {
      n++;
      if (n < BUDGET.groq.normal.steps) {
        return stepResp(
          chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `c${n}`, type: 'function', function: { name: 't', arguments: '{}' } }] }) +
          `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\n`,
        );
      }
      return stepResp(
        chunk({ role: 'assistant', content: 'Parcial' }) +
        `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\n`,
      );
    }) as unknown as typeof fetch;
    const rSteps = await runTurn({ ...base, tools, fetch: fx });
    expect(rSteps).toMatchObject({ ok: true, text: 'Parcial', finishReason: 'tool-calls', truncated: true });
  });
  it('aborted con texto emitido devuelve partial: true', async () => {
    const ac = new AbortController();
    const enc = new TextEncoder();
    const fx = ((_u: unknown, init?: RequestInit) => Promise.resolve(new Response(new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(enc.encode(chunk({ role: 'assistant', content: 'Inicio' })));
        init?.signal?.addEventListener('abort', () => { try { ctrl.close(); } catch { /* ya cerrado */ } }, { once: true });
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } }))) as typeof fetch;
    const r = await runTurn({ ...base, signal: ac.signal, fetch: fx, onText: () => ac.abort() });
    expect(r).toMatchObject({ ok: false, code: 'aborted', partial: true });
  });
});

describe('poda intra-turno y thinkingBudget', () => {
  afterEach(() => { setModels({}, 'normal'); setActive('groq'); });

  const groqSse = (delta: object, fin: string | null, usage?: object) =>
    `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: fin }], ...(usage ? { x_groq: { usage } } : {}) })}\n\n`;
  const groqResp = (...evs: string[]) => new Response(evs.join('') + 'data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const callTool = (id: string, name: string, args = '{}') => groqResp(
    groqSse({ role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: args } }] }, null),
    groqSse({}, 'tool_calls'),
  );

  it('compacta tool-result antiguos (>240 chars) y mantiene el último intacto', async () => {
    const outs = ['A'.repeat(400), { texto: 'B'.repeat(400) }];
    let step = 0;
    const bodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
    const tools = {
      leer: tool({
        description: 'leer',
        inputSchema: jsonSchema<{ k?: string }>({ type: 'object', properties: { k: { type: 'string' } } }),
        execute: async () => outs[step++] ?? 'ok',
      }),
    };
    const fx = (async (_u: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) return callTool('c1', 'leer');
      if (bodies.length === 2) return callTool('c2', 'leer');
      return groqResp(groqSse({ role: 'assistant', content: 'Listo' }, null), groqSse({}, 'stop'));
    }) as unknown as typeof fetch;

    const r = await runTurn({ ...base, tools, fetch: fx });
    expect(r).toMatchObject({ ok: true, text: 'Listo' });
    expect(bodies).toHaveLength(3);
    // Paso 1 (solo 1 mensaje tool): intacto
    const toolStep1 = bodies[1]!.messages.filter((m) => m.role === 'tool');
    expect(toolStep1).toHaveLength(1);
    expect(String(toolStep1[0]!.content)).toContain('A'.repeat(400));
    // Paso 2 (2 mensajes tool): el primero compactado a 200 chars + '… [compactado]', el último intacto
    const toolStep2 = bodies[2]!.messages.filter((m) => m.role === 'tool');
    expect(toolStep2).toHaveLength(2);
    expect(String(toolStep2[0]!.content)).toBe('A'.repeat(200) + '… [compactado]');
    expect(String(toolStep2[1]!.content)).toContain('B'.repeat(400));
  });

  it('corta herramientas con toolChoice: none en b.steps - 1, tope: true o inputTokens altos (pero no tras produced())', async () => {
    // Caso 1: produced() no corta antes de b.steps - 1; b.steps - 1 sí corta
    let prod = false, n = 0;
    const choices1: unknown[] = [];
    const tools1 = {
      proponer: tool({ description: 'p', inputSchema: jsonSchema({ type: 'object' }), execute: async () => { prod = true; return { ok: 1 }; } }),
    };
    const r1 = await runTurn({
      ...base,
      tools: tools1,
      produced: () => prod,
      fetch: (async (_u: unknown, init?: RequestInit) => {
        const b = JSON.parse(String(init?.body));
        choices1.push(b.tool_choice);
        return b.tool_choice === 'none' ? groqResp(groqSse({ role: 'assistant', content: 'Propuesto' }, null), groqSse({}, 'stop')) : callTool(`c${++n}`, 'proponer');
      }) as unknown as typeof fetch,
    });
    expect(r1).toMatchObject({ ok: true, text: 'Propuesto' });
    expect(choices1).toEqual([...Array(BUDGET.groq.normal.steps - 1).fill('auto'), 'none']);

    // Caso 2: tope: true
    const choices2: unknown[] = [];
    const tools2 = {
      leer: tool({ description: 'l', inputSchema: jsonSchema({ type: 'object' }), execute: async () => ({ aviso: 'd', fragmentos: [], mensaje: 'tope', tope: true as const }) }),
    };
    const r2 = await runTurn({
      ...base,
      tools: tools2,
      fetch: (async (_u: unknown, init?: RequestInit) => {
        const b = JSON.parse(String(init?.body));
        choices2.push(b.tool_choice);
        return b.tool_choice === 'none' ? groqResp(groqSse({ role: 'assistant', content: 'Cerrado' }, null), groqSse({}, 'stop')) : callTool('c1', 'leer');
      }) as unknown as typeof fetch,
    });
    expect(r2).toMatchObject({ ok: true, text: 'Cerrado' });
    expect(choices2).toEqual(['auto', 'none']);

    // Caso 3: inputTokens >= SYS_TOKENS + b.histTokens * 2
    const choices3: unknown[] = [];
    const tools3 = {
      leer: tool({ description: 'l', inputSchema: jsonSchema({ type: 'object' }), execute: async () => ({ ok: 1 }) }),
    };
    const highPrompt = SYS_TOKENS + BUDGET.groq.normal.histTokens * 2;
    const r3 = await runTurn({
      ...base,
      tools: tools3,
      fetch: (async (_u: unknown, init?: RequestInit) => {
        const b = JSON.parse(String(init?.body));
        choices3.push(b.tool_choice);
        if (b.tool_choice === 'none') return groqResp(groqSse({ role: 'assistant', content: 'Tope tokens' }, null), groqSse({}, 'stop'));
        return groqResp(
          groqSse({ role: 'assistant', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'leer', arguments: '{}' } }] }, null),
          groqSse({}, 'tool_calls', { prompt_tokens: highPrompt, completion_tokens: 5, total_tokens: highPrompt + 5 }),
        );
      }) as unknown as typeof fetch,
    });
    expect(r3).toMatchObject({ ok: true, text: 'Tope tokens' });
    expect(choices3).toEqual(['auto', 'none']);
  });

  it('thinkingBudget en Gemini: simple (flash=0, pro=128) vs complejo', async () => {
    saveKeys(addKey({ v: 1, keys: [] }, 'gemini', 'g', 'AIzaFAKEKEY1234567890')!);
    const geminiOk = () => new Response(
      `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] })}\n\n`,
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
    const budgets: number[] = [];
    const fx = (async (_u: unknown, init?: RequestInit) => {
      budgets.push(JSON.parse(String(init?.body)).generationConfig.thinkingConfig.thinkingBudget);
      return geminiOk();
    }) as unknown as typeof fetch;
    const tools = { t: tool({ description: 't', inputSchema: jsonSchema({ type: 'object' }), execute: async () => ({ ok: 1 }) }) };

    // Simple con tools en Flash (1 msg, <=160 chars) -> 0
    await runTurn({ ...base, tools, fetch: fx });
    // Simple sin tools con mensaje largo en Flash -> 0
    await runTurn({ messages: [{ role: 'user', content: 'x'.repeat(200) }], sleep: async () => {}, fetch: fx });
    // Simple en Pro -> 128
    setModels({ gemini: 'gemini-2.5-pro' }, 'normal');
    await runTurn({ ...base, tools, fetch: fx });
    // Complejo con tools (>160 chars) en normal (maxOut=16384 -> tope 2048)
    setModels({ gemini: 'gemini-flash-latest' }, 'normal');
    await runTurn({ messages: [{ role: 'user', content: 'x'.repeat(161) }], tools, sleep: async () => {}, fetch: fx });
    // Complejo con tools (>2 msgs) en amplio (maxOut=65536 -> tope 2048)
    setModels({ gemini: 'gemini-flash-latest' }, 'amplio');
    await runTurn({
      messages: [
        { role: 'user', content: 'uno' },
        { role: 'assistant', content: 'dos' },
        { role: 'user', content: 'tres' },
      ],
      tools,
      sleep: async () => {},
      fetch: fx,
    });

    expect(budgets).toEqual([0, 0, 128, 2048, 2048]);
  });
});

