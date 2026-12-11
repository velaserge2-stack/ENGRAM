// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';

const { sendMock, stopMock, renderMdSpy } = vi.hoisted(() => ({
  sendMock: vi.fn(async (_q: string, _env?: unknown, _opts?: { write?: boolean }) => undefined),
  stopMock: vi.fn(),
  renderMdSpy: vi.fn((s: string) => s),
}));
vi.mock('../src/chat/turn', () => ({ send: sendMock, stop: stopMock }));
vi.mock('../src/md/render', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/md/render')>();
  renderMdSpy.mockImplementation(actual.renderMarkdown);
  return { ...actual, renderMarkdown: renderMdSpy };
});

import Conversation from '../src/chat/conv';
import { Preview } from '../src/chat/preview';
import { add, append, clear, patch, setStatus } from '../src/chat/history';
import { loadLang, t, tn } from '../src/i18n';
import { defaultSettings, type Settings } from '../src/lib/settings';
import { Ctx, type AppCtx } from '../src/state';

const cleanups: (() => void)[] = [];

function makeApp(overrides?: { settings?: Settings; update?: AppCtx['update'] }): AppCtx {
  const settings = overrides?.settings ?? defaultSettings();
  return {
    vault: {} as AppCtx['vault'],
    detail: '',
    temporary: false,
    folderNeedsPermission: false,
    recovery: {} as AppCtx['recovery'],
    integrity: null,
    recheckIntegrity: async () => undefined,
    settings,
    update: overrides?.update ?? vi.fn(),
    replaceSettings: vi.fn(),
    version: 1,
    notesVersion: 1,
    changed: vi.fn(),
    tick: 0,
    refresh: vi.fn(),
    col: null,
    toast: vi.fn(),
    sheet: null,
    sheetArg: null,
    openSheet: vi.fn(),
    pomo: {
      state: { phase: 'work', running: false, remainingMs: 1500_000, cycle: 0, label: '' },
      now: Date.now(),
      start: vi.fn(),
      pause: vi.fn(),
      reset: vi.fn(),
      skip: vi.fn(),
      setLabel: vi.fn(),
      today: 0,
    } as unknown as AppCtx['pomo'],
    inboxCount: 0,
    focus: vi.fn(),
    previewBg: vi.fn(),
  };
}

function mount(vnode: ComponentChild) {
  const box = document.createElement('div');
  document.body.appendChild(box);
  cleanups.push(() => { render(null, box); box.remove(); });
  act(() => { render(vnode, box); });
  return box;
}

beforeEach(() => {
  clear();
  sendMock.mockClear();
  stopMock.mockClear();
  renderMdSpy.mockClear();
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  clear();
});

describe('Conversation UI · Continuar, Reintentar, Contexto y Avisos', () => {
  it('chip Normal/Amplio refleja settings.chat.context y llama a app.update al pulsar', () => {
    const update = vi.fn();
    const s = defaultSettings();
    s.chat.context = 'normal';
    const app = makeApp({ settings: s, update });
    const box = mount(
      h(Ctx.Provider, { value: app },
        h(Conversation, { size: 'compact', phone: false, onClose: vi.fn(), onSize: vi.fn() }),
      ),
    );
    const chip = [...box.querySelectorAll('.chat-opts button')].find((b) => b.textContent === t('chat.ctx_normal')) as HTMLButtonElement | undefined;
    expect(chip).toBeDefined();
    expect(chip!.getAttribute('aria-pressed')).toBe('false');
    act(() => { chip!.click(); });
    expect(update).toHaveBeenCalledWith({ chat: { ...s.chat, context: 'amplio' } });

    const s2 = defaultSettings();
    s2.chat.context = 'amplio';
    const update2 = vi.fn();
    const box2 = mount(
      h(Ctx.Provider, { value: makeApp({ settings: s2, update: update2 }) },
        h(Conversation, { size: 'compact', phone: false, onClose: vi.fn(), onSize: vi.fn() }),
      ),
    );
    const chip2 = [...box2.querySelectorAll('.chat-opts button')].find((b) => b.textContent === t('chat.ctx_amplio')) as HTMLButtonElement | undefined;
    expect(chip2).toBeDefined();
    expect(chip2!.getAttribute('aria-pressed')).toBe('true');
    act(() => { chip2!.click(); });
    expect(update2).toHaveBeenCalledWith({ chat: { ...s2.chat, context: 'normal' } });
  });

  it('muestra progreso 42/60 y botón Continuar en el último asistente incompleto y envía turno con write: true', () => {
    add('user', 'Crea 60 preguntas de cardiología');
    const oldAssist = add('assistant', 'Tanda anterior');
    patch(oldAssist.id, { incomplete: true, progress: { kind: 'preguntas', done: 10, target: 60 } });
    add('user', 'Sigue');
    const lastAssist = add('assistant', 'Aquí van las primeras 42 preguntas.');
    patch(lastAssist.id, { incomplete: true, progress: { kind: 'preguntas', done: 42, target: 60, dest: 'exams-bank/cardio.md' } });
    add('proposal', '', {
      proposal: { tipo: 'examen', destino: 'exams-bank/cardio.md', contenido: '', resumen: '42 → cardio', items: ['P1'] },
      pstate: 'pending',
    });

    const app = makeApp();
    const box = mount(
      h(Ctx.Provider, { value: app },
        h(Conversation, { size: 'compact', phone: false, onClose: vi.fn(), onSize: vi.fn() }),
      ),
    );

    const contRows = box.querySelectorAll('.chat-cont');
    expect(contRows).toHaveLength(1);
    const chipText = contRows[0]!.querySelector('.chip')?.textContent ?? '';
    expect(chipText).toBe(t('chat.progreso_tanda', { done: 42, target: 60, kind: t('chat.kind_preguntas') }));

    const btn = contRows[0]!.querySelector('button')!;
    expect(btn.textContent).toBe(t('chat.continuar'));
    act(() => { btn.click(); });
    expect(sendMock).toHaveBeenCalledTimes(1);
    const [q, , opts] = sendMock.mock.calls[0]!;
    expect(q).toBe(t('chat.prompt_continuar_dest', { dest: 'exams-bank/cardio.md' }));
    expect(opts?.write).toBe(true);

    // sin m.progress (solo incomplete: true) usa mensaje estándar localizado con write: true
    sendMock.mockClear();
    act(() => { patch(lastAssist.id, { progress: undefined }); });
    const btnNoProg = box.querySelector('.chat-cont button') as HTMLButtonElement;
    act(() => { btnNoProg.click(); });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0]![0]).toBe(t('chat.prompt_continuar'));
    expect(sendMock.mock.calls[0]![2]?.write).toBe(true);

    // mientras está ocupado no se muestra Continuar
    act(() => { setStatus({ busy: true }); });
    expect(box.querySelectorAll('.chat-cont')).toHaveLength(0);
  });

  it('muestra Reintentar en errores accionables (network/rate) y lo oculta en quota/nokey/busy', () => {
    add('user', 'Resume esta nota');
    add('error', '', { code: 'network' });
    add('error', '', { code: 'rate' });
    add('error', '', { code: 'quota' });
    add('error', '', { code: 'busy' });

    const app = makeApp();
    const box = mount(
      h(Ctx.Provider, { value: app },
        h(Conversation, { size: 'compact', phone: false, onClose: vi.fn(), onSize: vi.fn() }),
      ),
    );

    const errs = [...box.querySelectorAll('.chat-err')];
    expect(errs).toHaveLength(4);
    const retryIn = (el: Element) => [...el.querySelectorAll('button')].find((b) => b.textContent === t('chat.reintentar'));
    expect(retryIn(errs[0]!)).toBeDefined();
    expect(retryIn(errs[1]!)).toBeDefined();
    expect(retryIn(errs[2]!)).toBeUndefined();
    expect(retryIn(errs[3]!)).toBeUndefined();

    act(() => { retryIn(errs[0]!)!.click(); });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0]![0]).toBe('Resume esta nota');
  });

  it('renderiza avisos groq_batch y trimmed con m.text (sin caer en p_detenida)', () => {
    add('notice', 'Groq usa tandas cortas por límite TPM; puedes usar «Continuar» para completar.', { code: 'groq_batch' });
    add('notice', 'Se omitieron 3 mensajes antiguos para respetar el límite de contexto.', { code: 'trimmed' });

    const box = mount(
      h(Ctx.Provider, { value: makeApp() },
        h(Conversation, { size: 'compact', phone: false, onClose: vi.fn(), onSize: vi.fn() }),
      ),
    );

    const infos = [...box.querySelectorAll('.chat-notice-info')];
    expect(infos).toHaveLength(2);
    expect(infos[0]!.textContent).toContain('Groq usa tandas cortas');
    expect(infos[1]!.textContent).toContain('Se omitieron 3 mensajes antiguos');
    expect(box.textContent).not.toContain(t('chat.p_detenida'));
  });

  it('Answer renderiza el texto completo durante streaming sin truncar', async () => {
    add('user', 'Explica');
    const a = add('assistant', '');
    setStatus({ busy: true });

    const box = mount(
      h(Ctx.Provider, { value: makeApp() },
        h(Conversation, { size: 'compact', phone: false, onClose: vi.fn(), onSize: vi.fn() }),
      ),
    );

    const longChunk = 'A'.repeat(6500) + ' MARCA_FINAL_STREAM';
    await act(async () => { append(a.id, 'Inicio '); append(a.id, longChunk); await new Promise((r) => setTimeout(r, 40)); });
    const msgEl = box.querySelector('.chat-msg.assistant');
    expect(msgEl?.textContent).toContain('Inicio ');
    expect(msgEl?.textContent).toContain('MARCA_FINAL_STREAM');
    expect(msgEl?.textContent?.length).toBeGreaterThan(6500);
  });
});

describe('Preview UI · Ver completa/menos, p.aviso y fecha', () => {
  it('toggle Ver completa / Ver menos en notas largas (> 6000 chars) y muestra p.aviso con role="status"', () => {
    const longBody = 'Contenido '.repeat(700) + 'FINAL_NOTA_LARGA';
    expect(longBody.length).toBeGreaterThan(6000);
    const m = add('proposal', '', {
      proposal: {
        tipo: 'nota',
        destino: 'notes/larga.md',
        contenido: `---\ntitle: Larga\n---\n${longBody}`,
        resumen: 'Nota larga',
        items: [],
        aviso: 'Solo se tomaron 15 preguntas; quedaron 5 pendientes.',
      },
      pstate: 'pending',
    });

    const box = mount(
      h(Ctx.Provider, { value: makeApp() },
        h(Preview, { m }),
      ),
    );

    const status = box.querySelector('[role="status"]');
    expect(status?.textContent).toContain('Solo se tomaron 15 preguntas; quedaron 5 pendientes.');

    const md = box.querySelector('.chat-pv-md')!;
    expect(md.textContent).not.toContain('FINAL_NOTA_LARGA');

    const toggle = [...box.querySelectorAll('button')].find((b) => b.textContent === t('chat.ver_completa')) as HTMLButtonElement | undefined;
    expect(toggle).toBeDefined();
    expect(toggle!.getAttribute('aria-expanded')).toBe('false');

    act(() => { toggle!.click(); });
    expect(box.querySelector('.chat-pv-md')!.textContent).toContain('FINAL_NOTA_LARGA');
    expect(toggle!.textContent).toBe(t('chat.ver_menos'));
    expect(toggle!.getAttribute('aria-expanded')).toBe('true');

    act(() => { toggle!.click(); });
    expect(box.querySelector('.chat-pv-md')!.textContent).not.toContain('FINAL_NOTA_LARGA');
    expect(toggle!.textContent).toBe(t('chat.ver_completa'));
  });

  it('renderiza propuesta de fecha con datos.dias como string o number sin fallo', () => {
    const m = add('proposal', '', {
      proposal: {
        tipo: 'fecha',
        destino: 'exams/bio.md',
        contenido: '',
        resumen: 'Examen Bio',
        items: ['Biología', '2026-12-20'],
        datos: { dias: '3' },
      },
      pstate: 'pending',
    });

    const box = mount(
      h(Ctx.Provider, { value: makeApp() },
        h(Preview, { m }),
      ),
    );

    expect(box.textContent).toContain(`3 ${tn('plural.daysword', 3)}`);
  });

  it('traduce p.aviso con p.datos si es clave chat./asist2. y deja literal si no', async () => {
    await loadLang('es');
    const mChat = add('proposal', '', {
      proposal: {
        tipo: 'examen',
        destino: 'exams/bio.md',
        contenido: '',
        resumen: 'Examen',
        items: ['P1'],
        aviso: 'chat.pv_nota_larga',
        datos: { n: 7 },
      },
      pstate: 'pending',
    });
    const box1 = mount(h(Ctx.Provider, { value: makeApp() }, h(Preview, { m: mChat })));
    expect(box1.querySelector('[role="status"]')?.textContent).toBe(t('chat.pv_nota_larga', { n: 7 }));

    const mAsist = add('proposal', '', {
      proposal: {
        tipo: 'examen',
        destino: 'exams/bio.md',
        contenido: '',
        resumen: 'Examen',
        items: ['P1'],
        aviso: 'asist2.contexto',
        datos: { x: 'Biología' },
      },
      pstate: 'pending',
    });
    const box2 = mount(h(Ctx.Provider, { value: makeApp() }, h(Preview, { m: mAsist })));
    expect(box2.querySelector('[role="status"]')?.textContent).toBe('Contexto: Biología');
  });

  it('memoiza renderMarkdown en WritePreview cuando no cambian noteBody/full/longNote', () => {
    const longBody = 'Texto '.repeat(1100);
    const m = add('proposal', '', {
      proposal: {
        tipo: 'nota',
        destino: 'notes/memo.md',
        contenido: longBody,
        resumen: 'Memo',
        items: [],
      },
      pstate: 'pending',
    });

    const box = document.createElement('div');
    document.body.appendChild(box);
    cleanups.push(() => { render(null, box); box.remove(); });
    const app = makeApp();

    act(() => { render(h(Ctx.Provider, { value: app }, h(Preview, { m })), box); });
    expect(renderMdSpy).toHaveBeenCalledTimes(1);

    // re-render sin cambiar noteBody, full ni longNote
    act(() => { render(h(Ctx.Provider, { value: app }, h(Preview, { m: { ...m, perr: 'other' } })), box); });
    expect(renderMdSpy).toHaveBeenCalledTimes(1);

    const toggle = [...box.querySelectorAll('button')].find((b) => b.textContent === t('chat.ver_completa')) as HTMLButtonElement;
    act(() => { toggle.click(); });
    expect(renderMdSpy).toHaveBeenCalledTimes(2);
  });
});
