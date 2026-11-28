import { UserRound } from 'lucide-preact';
import { avatarUrl } from '../lib/avatargen';
import { EMPTY_PROFILE, initial, parseProfile, type Profile, PROFILE_PATH } from '../lib/profile';
import { useEffect, useState } from 'preact/hooks';
import { useApp, useAsync } from '../state';
import { readTextOr } from '../vault/util';
import { acquireMediaUrl, releaseMediaUrl } from './background';


/** Perfil compartido por la barra superior, Hoy y la pantalla de perfil. */
export function useProfile(): Profile {
  const app = useApp();
  const { data } = useAsync(async () => parseProfile(await readTextOr(app.vault, PROFILE_PATH, '')), [app.version, app.notesVersion]);
  return data ?? EMPTY_PROFILE;
}

/** Foto, emoji o inicial (en ese orden); sin nada, un icono neutro. */
export function Avatar(props: { profile: Profile; size: number }) {
  const app = useApp();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const path = props.profile.photo;
    setUrl(null);
    if (!path) return;
    let alive = true;
    void acquireMediaUrl(app.vault, path).then((u) => (alive ? setUrl(u) : void releaseMediaUrl(path)));
    return () => { alive = false; releaseMediaUrl(path); };
  }, [props.profile.photo, app.vault]);
  const [gen, setGen] = useState<string | null>(null);
  useEffect(() => {
    setGen(null);
    if (!props.profile.avatar) return;
    let alive = true;
    void avatarUrl(props.profile.avatar).then((u) => alive && setGen(u));
    return () => { alive = false; };
  }, [props.profile.avatar]);
  const s = `${props.size}px`;
  const p = props.profile;
  return (
    <span class="avatar" style={{ width: s, height: s, fontSize: `${Math.round(props.size * 0.46)}px` }} aria-hidden="true" data-user-content={url || p.emoji ? '' : undefined}>
      {url ? <img src={url} alt="" /> : p.emoji ? <span>{p.emoji}</span> : gen ? <img src={gen} alt="" /> : initial(p) ? <b>{initial(p)}</b> : <UserRound size={Math.round(props.size * 0.55)} />}
    </span>
  );
}
