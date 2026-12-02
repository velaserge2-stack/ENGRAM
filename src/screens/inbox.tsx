import { errMsg, t, tn } from '../i18n';
import { Archive, Camera, Check, Copy, FileUp, FolderUp, Inbox as InboxIcon, Replace, Sparkles, Undo2 } from 'lucide-preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import VAULT_PROMPT from './vault-prompt.md?raw';
import { parseFrontmatter, rewriteDoc } from '../lib/frontmatter';
import { loadSettings, SETTINGS_PATH } from '../lib/settings';
import { applyPlan, buildPlan, fromFileList, gather, mergeLog, runApkgFile, runApkgWorker, undoImport, type ApplyResult } from '../io/import';
import { buildTree, glossarySuggestions, listNotes, notePath, type PlaudKind, replaceAll, suggestPlace } from '../notes/model';
import { freePath } from '../notes/create';
import { go, href, useApp, useAsync } from '../state';
import { Empty, PageTitle } from '../ui/kit';
import { withSuffix } from '../vault/paths';
import { readTextOr, walk } from '../vault/util';
import { PromptSheet } from './notes';

interface Item {
  id: string;
  title: string;
  created: number;
  kind: 'plaud' | 'foto' | 'documento' | 'nota';
  files: { name: string; kind: PlaudKind | 'doc' | 'img'; path: string; media?: string }[];
  materia: string;
  tema: string;
  draft: string;
  step: number;
}

const META = (id: string) => `inbox/${id}/meta.json`;

async function loadItems(vault: ReturnType<typeof useApp>['vault']): Promise<Item[]> {
  const ids = new Set((await walk(vault, 'inbox')).map((f) => f.path.split('/')[1]!));
  const out: Item[] = [];
  for (const id of ids) {
    try {
      out.push(JSON.parse(await readTextOr(vault, META(id), '')) as Item);
    } catch {
      out.push({ id, title: id, created: 0, kind: 'nota', files: (await walk(vault, `inbox/${id}`)).map((f) => ({ name: f.name, kind: 'otro', path: f.path })), materia: '', tema: '', draft: '', step: 0 });
    }
  }
  return out.sort((a, b) => a.created - b.created);
}

type LastImport = {
  res: ApplyResult;
  warnings: string[];
  failures: { name: string; code: string; message: string }[];
};

const AREAS = [
  { prefix: 'notes/', label: () => t('notes.notas'), href: '#/notas' },
  { prefix: 'decks/', label: () => t('decks.mazos'), href: '#/mazos' },
  { prefix: 'docs/', label: () => t('pdfs.pdfs'), href: '#/pdfs' },
  { prefix: 'exams/', label: () => t('calendar.examenes'), href: '#/examenes' },
  { prefix: 'exams-bank/', label: () => t('calendar.simulacros'), href: '#/simulacros' },
  { prefix: 'calendar/', label: () => t('calendar.calendario'), href: '#/calendario' },
  { prefix: 'media/', label: () => t('import.k_media'), href: null },
] as const;

export function Inbox() {
  const app = useApp();
  const { data } = useAsync(async () => ({ items: await loadItems(app.vault), tree: buildTree(await listNotes(app.vault)).tree }), [app.version, app.notesVersion]);
  const [cur, setCur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<LastImport | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copyPrompt = async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(VAULT_PROMPT);
        ok = true;
      }
    } catch { /* fallback a textarea */ }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = VAULT_PROMPT;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } finally { ta.remove(); }
    }
    if (!ok) return;
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
    app.toast(t('inbox.ia_vault_copiado'));
  };
  const take = async (list: FileList | File[] | null) => {
    if (busy || !list?.length) return;
    setBusy(true);
    try {
      const g = await gather(fromFileList(list), {
        apkg: (b, n) => runApkgWorker(b, true, n),
        apkgFile: (f, n) => runApkgFile(f, true, n),
      });
      const plan = await buildPlan(app.vault, g.files);
      const res = await applyPlan(app.vault, plan, (i) => (i.status === 'conflict' ? (g.fromVaultZip ? 'replace' : 'duplicate') : 'replace'));
      if (g.log.length) {
        try {
          await mergeLog(app.vault, g.log);
        } catch (e) {
          app.toast(t('app.error_de_almacenamiento', { e: errMsg(e) }));
        }
      }
      if (res.written.includes(SETTINGS_PATH)) {
        app.replaceSettings({ ...(await loadSettings(app.vault)), welcomeDone: true });
      }
      app.changed();
      setLast({ res, warnings: g.warnings, failures: g.failures });
      if (res.written.length === 0 && (g.warnings.length || g.failures.length)) {
        app.toast(g.failures[0]?.message || g.warnings[0]!);
      } else {
        app.toast(t('import.n_archivos_importados', { n: res.written.length }));
      }
    } catch (e) {
      app.toast(t('import.no_se_pudo_leer_message', { message: errMsg(e) }));
    } finally {
      setBusy(false);
    }
  };
  const item = data?.items.find((i) => i.id === cur) ?? null;
  const msgs = last ? [...new Set([...last.failures.map((f) => (f.name ? `${f.name}: ${f.message}` : f.message)), ...last.warnings])] : [];
  return (
    <>
      <PageTitle title={t('app.bandeja')} sub={t('inbox.todo_lo_que_entra_llega_aqui')}>
        <label class="btn"><Camera size={18} />{' '}{t('inbox.foto')}<input type="file" accept="image/*" capture="environment" hidden multiple onChange={(e) => take((e.target as HTMLInputElement).files)} /></label>
        <label class="btn primary"><FileUp size={18} />{' '}{t('inbox.anadir_archivos')}<input type="file" hidden multiple onChange={(e) => { const el = e.target as HTMLInputElement; const l = [...(el.files ?? [])]; el.value = ''; void take(l); }} /></label>
        <label class="btn"><FolderUp size={18} />{' '}{t('import.elegir_carpeta')}<input type="file" hidden multiple {...{ webkitdirectory: '' }} onChange={(e) => { const el = e.target as HTMLInputElement; const l = [...(el.files ?? [])]; el.value = ''; void take(l); }} /></label>
      </PageTitle>
      <div class="drop glass" style={{ marginBottom: '14px' }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void take(e.dataTransfer?.files ?? null))}>
        {busy ? t('inbox.procesando') : t('inbox.suelta_aqui_archivos_de_plaud_resumen')}
      </div>
      {last && (
        <section class="glass panel stack-s" style={{ marginBottom: '14px' }}>
          <div class="row wrap">
            <b class="grow">{t('import.n_archivos_importados', { n: last.res.written.length })}</b>
            <button
              type="button"
              class="btn small"
              disabled={busy}
              onClick={async () => {
                await undoImport(app.vault, last.res);
                app.changed();
                setLast(null);
                app.toast(t('import.importacion_deshecha'));
              }}
            >
              <Undo2 size={16} aria-hidden="true" />{' '}{t('import.deshacer_importacion')}
            </button>
          </div>
          {last.res.written.length > 0 && (
            <div class="row wrap">
              {AREAS.map((a) => {
                const n = last.res.written.filter((p) => p.startsWith(a.prefix)).length;
                if (!n) return null;
                return a.href
                  ? <a key={a.prefix} class="chip" href={a.href}>{a.label()}: {n}</a>
                  : <span key={a.prefix} class="chip">{a.label()}: {n}</span>;
              })}
            </div>
          )}
          {!!last.res.failed?.length && (
            <p role="status" style={{ margin: 0, fontSize: 'var(--t-note)' }}>
              <b>{t('import.medios_omitidos', { n: last.res.failed.length })}</b>{' '}
              <span data-user-content style={{ wordBreak: 'break-all' }}>{last.res.failed.slice(0, 5).join(', ')}{last.res.failed.length > 5 ? '…' : ''}</span>
            </p>
          )}
          {msgs.length > 0 && (
            <ul style={{ margin: 0, fontSize: 'var(--t-note)' }}>
              {msgs.slice(0, 10).map((m, i) => <li key={i}>{m}</li>)}
            </ul>
          )}
        </section>
      )}
      <section class="glass panel stack-s" style={{ marginBottom: '14px' }}>
        <div class="row wrap">
          <div class="row grow" style={{ gap: '8px' }}>
            <Sparkles size={18} aria-hidden="true" />
            <b>{t('inbox.ia_vault_titulo')}</b>
          </div>
          <button type="button" class="btn small primary" onClick={() => void copyPrompt()}>
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            {' '}{copied ? t('inbox.ia_vault_copiado') : t('inbox.ia_vault_copiar')}
          </button>
        </div>
        <p class="t2 note" style={{ margin: 0 }}>{t('inbox.ia_vault_desc')}</p>
        <ol class="note t2" style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '2px' }}>
          <li>{t('inbox.ia_vault_p1')}</li>
          <li>{t('inbox.ia_vault_p2')}</li>
          <li>{t('inbox.ia_vault_p3')}</li>
        </ol>
      </section>
      {!data ? <p class="t2">{t('deck.cargando')}</p> : item ? <Process key={item.id} item={item} tree={data.tree} onDone={(next) => setCur(next ? data.items.find((x) => x.id !== item.id)?.id ?? null : null)} /> : data.items.length === 0 ? (
        <Empty icon={<InboxIcon size={44} />} title={t('inbox.bandeja_vacia')}>{t('inbox.exporta_de_plaud_el_resumen_y')}</Empty>
      ) : (
        <section class="glass panel stack-s">
          {data.items.map((i) => (
            <div class="row-i">
              <div class="k"><b data-user-content>{i.title}</b><small>{kindLabel(i.kind)} · {i.files.map((f) => f.name).join(', ')}</small></div>
              <span class="chip">{t('inbox.paso', { n: i.step + 1 })}</span>
              <button type="button" class="btn small primary" onClick={() => setCur(i.id)}>{t('inbox.procesar')}</button>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function kindLabel(k: Item['kind']): string {
  return k === 'plaud' ? t('inbox.kind_plaud') : k === 'foto' ? t('inbox.foto') : k === 'documento' ? t('notes.documento') : t('notes.nota');
}

const STEPS = () => ([t('inbox.asignar'), t('inbox.limpiar'), t('inbox.crear_tarjetas'), t('inbox.archivar')]);

function Process(p: { item: Item; tree: ReturnType<typeof buildTree>['tree']; onDone: (next: boolean) => void }) {
  const app = useApp();
  const [it, setIt] = useState(p.item);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [prompt, setPrompt] = useState(false);
  const [cards, setCards] = useState(0);
  const [started] = useState(Date.now());
  const save = async (next: Item) => {
    setIt(next);
    await app.vault.write(META(next.id), JSON.stringify(next));
  };
  // Prompt 12: asignar materia/tema es opcional; sin materia la nota queda en «Sin clasificar»
  const finalPath = notePath(it.materia, it.tema, it.title);
  const doc = parseFrontmatter(it.draft);
  const sugg = glossarySuggestions(doc.body, app.settings.glossary);
  const archiving = useRef(false);
  const [busy, setBusy] = useState(false);
  const archive = async () => {
    if (archiving.current) return; // doble toque: no crear «(2)»
    archiving.current = true;
    setBusy(true);
    // todo o nada: si algo falla antes de escribir la nota, los archivos vuelven a la bandeja
    const moved: [string, string][] = [];
    try {
      const path = await freePath((x) => app.vault.exists(x), it.materia, it.tema, it.title);
      let body = doc.body;
      const attach: string[] = [];
      for (const f of it.files) {
        if (f.kind !== 'doc' && f.kind !== 'audio') continue;
        let dest = f.kind === 'doc' ? (it.materia.trim() ? `docs/${it.materia}/${f.name}` : `docs/${f.name}`) : `media/${f.name}`;
        for (let k = 2; await app.vault.exists(dest); k++) dest = withSuffix(f.kind === 'doc' ? (it.materia.trim() ? `docs/${it.materia}/${f.name}` : `docs/${f.name}`) : `media/${f.name}`, k); // nunca encima de otro archivo
        await app.vault.move(f.path, dest);
        moved.push([f.path, dest]);
        if (f.kind === 'doc') attach.push(`- [${f.name}](#/espacios/abrir/${encodeURIComponent(dest)})`);
      }
      if (attach.length) body = body.replace('## Fuente\n', () => `## Fuente\n${attach.join('\n')}\n`);
      // solo materia y tema cambian: el resto del frontmatter del borrador queda tal cual
      await app.vault.write(path, rewriteDoc(it.draft, body, { materia: it.materia.trim() || undefined, tema: it.tema.trim() || undefined }));
      moved.length = 0; // la nota ya existe: lo que siga (borrar la carpeta de la bandeja) no deshace nada
      // la nota ya existe: si la carpeta de la bandeja no se borra, se avisa con su causa pero no se reintenta el archivado (crearía «(2)»)
      await app.vault.remove(`inbox/${it.id}`).catch((e) => app.toast(t('inbox.w7_carpeta_no_borrada', { e: errMsg(e) })));
      app.changed();
      app.toast(t('inbox.archivado_en_materia_tema_p_s', { materia: it.materia || t('notes.sin_clasificar'), tema: it.tema || '—', p: Math.round((Date.now() - started) / 1000) }));
      p.onDone(true);
      go('notas', ...path.split('/').slice(1));
    } catch (e) {
      for (const [from, to] of moved.reverse()) await app.vault.move(to, from).catch(() => undefined);
      app.toast(t('inbox.no_se_archivo', { e: errMsg(e) }));
    } finally {
      archiving.current = false;
      setBusy(false);
    }
  };
  const materias = p.tree.map((m) => m.materia);
  const temas = p.tree.find((m) => m.materia === it.materia)?.temas.map((t) => t.tema) ?? [];
  return (
    <section class="glass strong panel stack">
      <div class="row wrap">
        <button type="button" class="btn small" onClick={() => void save(it).catch(() => undefined).then(() => p.onDone(false))}>{t('inbox.bandeja')}</button>
        <b class="grow">{it.title}</b>
        <div class="seg" role="list" aria-label={t('inbox.pasos')}>{STEPS().map((s, i) => <button type="button" aria-pressed={it.step === i} onClick={() => save({ ...it, step: i })}>{i < it.step ? '✓ ' : `${i + 1}. `}{s}</button>)}</div>
      </div>
      {it.step === 0 && (
        <div class="stack">
          <label class="field">{t('calendar.titulo')}<input class="input" value={it.title} onInput={(e) => { const v = (e.target as HTMLInputElement).value; setIt((x) => ({ ...x, title: v })); }} onBlur={() => void save(it)} /></label>
          <label class="field">{t('notes.materia_opcional')}<input class="input" list="ib-m" value={it.materia} onInput={(e) => { const v = (e.target as HTMLInputElement).value; setIt((x) => ({ ...x, materia: v })); }} onBlur={() => void save(it)} /><datalist id="ib-m">{materias.map((m) => <option value={m} />)}</datalist></label>
          <label class="field">{t('notes.tema_opcional')}<input class="input" list="ib-t" value={it.tema} onInput={(e) => { const v = (e.target as HTMLInputElement).value; setIt((x) => ({ ...x, tema: v })); }} onBlur={() => void save(it)} /><datalist id="ib-t">{temas.map((t) => <option value={t} />)}</datalist></label>
          {suggestPlace(it.title, p.tree) && <p class="foot">{t('inbox.sugerido_por_nombre_materia_tema', { materia: suggestPlace(it.title, p.tree)!.materia, tema: suggestPlace(it.title, p.tree)!.tema })}</p>}
          <button type="button" class="btn primary" disabled={!it.title.trim()} onClick={() => save({ ...it, step: 1 })}>{t('inbox.siguiente_limpiar')}</button>
        </div>
      )}
      {it.step === 1 && (
        <div class="stack">
          {sugg.length > 0 && (
            <div class="inset stack-s" style={{ padding: '10px', borderRadius: 'var(--r-row)' }}>
              <b class="note">{t('inbox.glosario_posibles_errores_de_transcripcion')}</b>
              {sugg.slice(0, 10).map((s) => <div class="row"><span class="grow">{s.wrong} → <b>{s.right}</b> <span class="foot">×{s.count}</span></span><button type="button" class="btn small" onClick={() => save({ ...it, draft: rewriteDoc(it.draft, replaceAll(doc.body, s.wrong, s.right).text) })}>{t('inbox.corregir')}</button></div>)}
            </div>
          )}
          <div class="row wrap">
            <input class="input" placeholder={t('inbox.buscar')} value={from} onInput={(e) => setFrom((e.target as HTMLInputElement).value)} aria-label={t('inbox.buscar')} />
            <input class="input" placeholder={t('inbox.reemplazar_por')} value={to} onInput={(e) => setTo((e.target as HTMLInputElement).value)} aria-label={t('inbox.reemplazar_por')} />
            <button type="button" class="btn" disabled={!from} onClick={() => { const r = replaceAll(doc.body, from, to); void save({ ...it, draft: rewriteDoc(it.draft, r.text) }); app.toast(t('inbox.n_reemplazos', { n: r.n })); }}><Replace size={16} />{' '}{t('inbox.reemplazar_en_toda_la_clase')}</button>
          </div>
          <textarea class="input code" style={{ minHeight: '45dvh' }} value={it.draft} onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value; setIt((x) => ({ ...x, draft: v })); }} onBlur={() => save(it)} aria-label={t('inbox.borrador_de_la_nota')} />
          <p class="foot">{t('inbox.quita_relleno_y_corrige_terminos_anade')}</p>
          <button type="button" class="btn primary" onClick={() => save({ ...it, step: 2 })}>{t('inbox.siguiente_crear_tarjetas')}</button>
        </div>
      )}
      {it.step === 2 && (
        <div class="stack">
          <p>{t('inbox.las_tarjetas_guardan_su_origen')}<code>{finalPath}</code>{t('inbox.para_poder_verificarlas')}{' '}{cards ? tn('inbox.n_aceptadas', cards) : ''}</p>
          <div class="row wrap">
            <button type="button" class="btn primary" onClick={() => setPrompt(true)}><Sparkles size={18} />{' '}{t('inbox.copiar_prompt_pegar_respuesta')}</button>
            <button type="button" class="btn" onClick={() => app.openSheet('add')}>{t('inbox.anadir_manualmente')}</button>
            <button type="button" class="btn" onClick={() => save({ ...it, step: 3 })}>{t('inbox.siguiente_archivar')}</button>
          </div>
          {prompt && <PromptSheet path={finalPath} title={it.title} body={doc.body} onClose={() => setPrompt(false)} onAccepted={(n) => setCards((c) => c + n)} />}
        </div>
      )}
      {it.step === 3 && (
        <div class="stack">
          <p>{t('inbox.se_guardara_en')}{' '}<b>{finalPath}</b>. {it.files.some((f) => f.kind === 'doc') ? t('inbox.los_pdf_word_van_a_docs') : ''} {it.files.some((f) => f.kind === 'audio') ? t('inbox.el_audio_va_a_media') : ''}</p>
          <button type="button" class="btn primary" disabled={busy} onClick={archive}><Archive size={18} />{' '}{t('inbox.archivar')}</button>
          <a class="foot" href={href('notas')}>{t('inbox.tras_archivar_la_nota_muestra_cuantas')}</a>
        </div>
      )}
      <p class="foot"><Check size={12} />{' '}{t('inbox.flujo_1_asignar_2_limpiar_3')}</p>
    </section>
  );
}
