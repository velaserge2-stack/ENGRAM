import { beforeEach, describe, expect, it, vi } from 'vitest';
import { add, append, clear, generation, getStatus, messages, patch, remove, setStatus, subscribe, toModel, trimMessages, trimMessagesWithMeta } from '../src/chat/history';
import { ACTIONS, conflicts, defaultConfig, resolve } from '../src/lib/keys';
import { defaultChat, mergeSettings } from '../src/lib/settings';

beforeEach(() => clear());

describe('Asistente · historial en memoria', () => {
  it('añade, agrega texto (streaming) y quita', () => {
    const u = add('user', 'hola'), a = add('assistant', '');
    append(a.id, 'Ho'); append(a.id, 'la');
    expect(messages().map((m) => m.text)).toEqual(['hola', 'Hola']);
    remove(u.id);
    expect(messages()).toHaveLength(1);
  });
  it('«Nueva conversación» vacía, cambia de generación y reinicia el estado', () => {
    const g = generation();
    add('user', 'x'); setStatus({ busy: true, alias: 'A' });
    clear();
    expect(messages()).toEqual([]);
    expect(generation()).toBe(g + 1);
    expect(getStatus()).toEqual({ busy: false });
  });
  it('B-chat-1: los append de un tramo avisan una sola vez (texto ya al día)', () => {
    vi.useFakeTimers();
    try {
      const a = add('assistant', '');
      let n = 0;
      const off = subscribe(() => n++);
      for (const d of ['a', 'b', 'c', 'd']) append(a.id, d);
      expect(messages()[0]!.text).toBe('abcd');
      expect(n).toBe(0);
      vi.advanceTimersByTime(50);
      expect(n).toBe(1);
      off();
    } finally { vi.useRealTimers(); }
  });
  it('avisa a los suscriptores', () => {
    let n = 0;
    const off = subscribe(() => n++);
    add('user', 'x'); setStatus({ busy: true }); off(); add('user', 'y');
    expect(n).toBe(2);
  });
  it('toModel: solo usuario y asistente con texto, alterna y empieza por usuario', () => {
    add('assistant', 'suelto'); add('user', 'uno'); add('error', '', { code: 'quota' }); add('user', 'dos');
    add('assistant', 'r'); add('notice', '', { code: 'rotated', alias: 'B' }); add('assistant', '');
    expect(toModel()).toEqual([{ role: 'user', content: 'uno\n\ndos' }, { role: 'assistant', content: 'r' }]);
  });
  it('trimMessages respeta el presupuesto y empieza por usuario', () => {
    for (let i = 0; i < 60; i++) add(i % 2 ? 'assistant' : 'user', 'm' + i + ' ' + 'x'.repeat(100));
    const out = trimMessages(toModel(), 400);
    expect(out.length).toBeLessThan(60);
    expect(out[0]!.role).toBe('user');
  });
  it('toModel antepone m.ctx solo en mensajes user y convive con mensajes sin ctx', async () => {
    const { patch } = await import('../src/chat/history');
    const u1 = add('user', 'resume esto');
    patch(u1.id, { ctx: '[DATOS · A]\n<<<\nhola\n>>>\n[fin de DATOS]', ctxSig: 'sig-1' });
    add('assistant', 'ok');
    add('user', 'siguiente');
    expect(u1.text).toBe('resume esto');
    expect(toModel()).toEqual([
      { role: 'user', content: '[DATOS · A]\n<<<\nhola\n>>>\n[fin de DATOS]\n\nresume esto' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'siguiente' },
    ]);
  });
  it('trimMessagesWithMeta devuelve el conteo exacto de omitidos', () => {
    const m = Array.from({ length: 20 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: `m${i} ` + 'x'.repeat(200) }));
    const noTrim = trimMessagesWithMeta(m, 10_000);
    expect(noTrim).toEqual({ messages: m, omitted: 0 });
    const trimmed = trimMessagesWithMeta(m, 300);
    expect(trimmed.omitted).toBeGreaterThan(0);
    expect(trimmed.messages[0]!.role).toBe('user');
    expect(String(trimmed.messages[0]!.content)).toContain(`Se omitieron ${trimmed.omitted} mensajes antiguos`);
  });
  it('OLD_REPLY adaptativo escala entre 600 y 2400 según budgetTokens', () => {
    const u = (c: string) => ({ role: 'user' as const, content: c }), a = (c: string) => ({ role: 'assistant' as const, content: c });
    const low = trimMessages([u('p1'), a('r'.repeat(2000)), u('p2'), a('s'), u('p3')], 400);
    expect(String(low[1]!.content).length).toBe(604); // floor 600 + ' […]'
    const mid = trimMessages([u('p1'), a('r'.repeat(8000)), u('p2'), a('s'), u('p3')], 1500);
    expect(String(mid[1]!.content).length).toBe(1654); // Math.floor(1500 * 1.1) = 1650 + ' […]'
    const high = trimMessages([u('p1'), a('r'.repeat(13000)), u('p2'), a('s'), u('p3')], 3000);
    expect(String(high[1]!.content).length).toBe(2404); // cap 2400 + ' […]'
  });
  it('patch guarda incomplete y progress en Msg', () => {
    const a = add('assistant', 'parcial');
    patch(a.id, { incomplete: true, progress: { kind: 'preguntas', done: 3, target: 10, dest: 'Bio.md' } });
    expect(messages()[0]).toMatchObject({
      incomplete: true,
      progress: { kind: 'preguntas', done: 3, target: 10, dest: 'Bio.md' },
    });
  });
});

describe('Asistente · atajos y tamaño recordado', () => {
  it('atajos sin choques y resueltos en su ámbito', () => {
    expect(conflicts(defaultConfig())).toEqual([]);
    expect(resolve(defaultConfig(), ['chat'], 'mod+alt+a', null)).toEqual({ action: 'chat.toggle' });
    expect(resolve(defaultConfig(), ['chat'], 'mod+alt+e', null)).toEqual({ action: 'chat.size' });
    expect(ACTIONS.filter((a) => a.scope === 'chat')).toHaveLength(2);
  });
  it('chat.size: por defecto compacto; merge válido o vuelve al defecto', () => {
    expect(defaultChat().size).toBe('compact');
    expect(mergeSettings({ chat: { size: 'large' } }).chat.size).toBe('large');
    expect(mergeSettings({ chat: { size: 'enorme' } }).chat.size).toBe('compact');
    expect(mergeSettings({}).chat.size).toBe('compact');
  });
});
