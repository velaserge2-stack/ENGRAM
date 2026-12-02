import { t } from '../i18n';
import { lazy, Suspense } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useApp } from '../state';
import { useKeyScope } from '../ui/keys';
import { Portal } from '../ui/overlay';
import { Dock, DockMini } from './dock';
import { readCtx, type ChatCtx } from './context';
import { useDict } from './voice';
import { Mascot, useMascotState } from './mascot';
import { loadPrefs, subscribePrefs, type Prefs } from './roles';
import { useChatView } from './state';
import './chat.css';

const Conversation = lazy(() => import('./conv'));

/** Evento para abrir el panel desde fuera sin importar este código (p. ej. «Más» del teléfono). */
const OPEN_EVENT = 'engrama:chat';

/** Asistente: UN solo elemento a la vez (mascota · pastilla · chat), en un único portal por encima de la interfaz (--z-assistant).
 *  Solo se carga con el add-on encendido (app.tsx, import()). Teléfono: botón flotante con GREX y hoja a pantalla completa. */
export default function ChatHost() {
  const app = useApp();
  const { view, phone, go } = useChatView();
  const [pre, setPre] = useState<{ text: string; n: number } | undefined>();
  const [cx, setCx] = useState<ChatCtx | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const [focus, setFocus] = useState(() => document.body.classList.contains('focus'));
  const rest = useRef<HTMLButtonElement>(null); // el elemento de reposo (mascota, avatar de la pastilla o botón del teléfono)
  const accent = !!app.settings.chat?.mascotAccent;
  const pomoBreak = app.pomo.state.phase !== 'work';
  const base = useMascotState(false, { pomoBreak });
  const dictating = useDict().state === 'listening';
  const ms = base === 'idle' && dictating ? 'listening' : base;
  const animate = !focus && view !== 'chat';
  const size = app.settings.chat.size;
  const setSize = (s: 'compact' | 'large') => app.update({ chat: { ...app.settings.chat, size: s } });

  useEffect(() => subscribePrefs(setPrefs), []);
  useEffect(() => {
    const sync = () => setFocus(document.body.classList.contains('focus'));
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);

  useKeyScope('chat', (id) => {
    if (id === 'chat.toggle') go('alternar');
    else if (id === 'chat.size' && view === 'chat' && !phone) setSize(size === 'large' ? 'compact' : 'large');
  });
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const f = (e: Event) => { const c = readCtx((e as CustomEvent).detail); if (c) setCx(c); goRef.current('abrir'); };
    addEventListener(OPEN_EVENT, f);
    return () => removeEventListener(OPEN_EVENT, f);
  }, []);
  // al cerrar o cambiar de reposo el foco pasa al elemento que aparece (el campo del chat se enfoca solo al abrir)
  const prev = useRef(view);
  useLayoutEffect(() => { if (prev.current !== view && view !== 'chat') rest.current?.focus(); prev.current = view; }, [view]);

  return (
    <Portal>
      {view === 'chat' && (
        <Suspense fallback={null}>
          <Conversation size={size} prefill={pre} ctx={cx} onCtx={setCx} phone={phone} onClose={() => go('cerrar')} onSize={() => setSize(size === 'large' ? 'compact' : 'large')} />
        </Suspense>
      )}
      {view === 'mascota' && (phone
        ? <button ref={rest} type="button" class="chat-fab glass strong" aria-label={t('chat.p_abrir')} aria-haspopup="dialog" onClick={() => go('abrir')}><Mascot size={24} state={ms} mode={prefs.role} socratic={prefs.socratic} level={prefs.level} accent={accent} animate={animate} /></button>
        : <DockMini ms={ms} btnRef={rest} onRestore={() => go('restaurar')} mode={prefs.role} socratic={prefs.socratic} level={prefs.level} accent={accent} animate={animate} />)}
      {view === 'barra' && <Dock ms={ms} avatarRef={rest} onOpen={() => go('abrir')} onQuick={(text) => { setPre({ text, n: (pre?.n ?? 0) + 1 }); go('abrir'); }} onMin={() => go('minimizar')} mode={prefs.role} socratic={prefs.socratic} level={prefs.level} accent={accent} animate={animate} />}
    </Portal>
  );
}
