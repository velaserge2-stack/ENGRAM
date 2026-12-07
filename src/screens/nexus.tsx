import { Download, Package, RefreshCw, Search, Trash2, TriangleAlert, X } from 'lucide-preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { errMsg, t } from '../i18n';
import {
  fetchCatalog,
  installNexusPkg,
  pkgStatus,
  readNexus,
  removeNexusPkg,
  type NexusPkg,
  type NexusProgress,
  type NexusRegistry,
} from '../lib/nexus';
import { formatBytes } from '../lib/storage';
import { useApp } from '../state';
import { Bar, Empty, PageTitle } from '../ui/kit';

function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === 'AbortError';
}

function formatInstallError(err: unknown): string {
  const msg = errMsg(err);
  const httpMatch = /\(HTTP (\d+)\)/.exec(msg);
  if (httpMatch?.[1]) {
    return t('nexus.pkgUnavailable', { status: `HTTP ${httpMatch[1]}` });
  }
  return t('nexus.installError', { msg });
}

export function Nexus() {
  const app = useApp();
  const [catalog, setCatalog] = useState<NexusPkg[] | null>(null);
  const [reg, setReg] = useState<NexusRegistry>({});
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [subject, setSubject] = useState('');

  const [progress, setProgress] = useState<Record<string, NexusProgress>>({});
  const [removing, setRemoving] = useState<Record<string, boolean>>({});
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [abortedIds, setAbortedIds] = useState<Record<string, boolean>>({});

  const mountedRef = useRef(true);
  const catalogAcRef = useRef<AbortController | null>(null);
  const installAcsRef = useRef<Record<string, AbortController>>({});

  const load = useCallback(async () => {
    catalogAcRef.current?.abort();
    const ac = new AbortController();
    catalogAcRef.current = ac;

    setLoading(true);
    setCatalogError(null);

    try {
      const [pkgs, nextReg] = await Promise.all([
        fetchCatalog(undefined, ac.signal),
        readNexus(app.vault),
      ]);
      if (!mountedRef.current || ac.signal.aborted) return;
      setCatalog(pkgs);
      setReg(nextReg);
      setLoading(false);
    } catch (err: unknown) {
      if (!mountedRef.current || ac.signal.aborted || isAbortError(err)) return;
      setCatalogError(errMsg(err));
      setLoading(false);
    }
  }, [app.vault]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      catalogAcRef.current?.abort();
      for (const ac of Object.values(installAcsRef.current)) {
        ac.abort();
      }
      installAcsRef.current = {};
    };
  }, [load]);

  useEffect(() => {
    let alive = true;
    void readNexus(app.vault).then((nextReg) => {
      if (alive && mountedRef.current) setReg(nextReg);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [app.vault, app.version]);

  const subjects = useMemo(() => {
    if (!catalog) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const pkg of catalog) {
      if (pkg.subject && !seen.has(pkg.subject)) {
        seen.add(pkg.subject);
        list.push(pkg.subject);
      }
    }
    return list;
  }, [catalog]);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.filter((pkg) => {
      if (subject && pkg.subject !== subject) return false;
      if (!q) return true;
      return (
        pkg.title.toLowerCase().includes(q) ||
        pkg.subject.toLowerCase().includes(q) ||
        pkg.summary.toLowerCase().includes(q) ||
        pkg.id.toLowerCase().includes(q)
      );
    });
  }, [catalog, query, subject]);

  const installedCount = Object.keys(reg).length;

  const handleInstall = async (pkg: NexusPkg) => {
    if (installAcsRef.current[pkg.id] || removing[pkg.id]) return;

    const ac = new AbortController();
    installAcsRef.current[pkg.id] = ac;

    setCardErrors((prev) => {
      if (!prev[pkg.id]) return prev;
      const next = { ...prev };
      delete next[pkg.id];
      return next;
    });
    setAbortedIds((prev) => {
      if (!prev[pkg.id]) return prev;
      const next = { ...prev };
      delete next[pkg.id];
      return next;
    });
    setProgress((prev) => ({
      ...prev,
      [pkg.id]: { phase: 'downloading', done: 0, total: pkg.sizeBytes },
    }));

    try {
      await installNexusPkg(app.vault, pkg, {
        signal: ac.signal,
        onProgress: (p) => {
          if (!mountedRef.current || ac.signal.aborted) return;
          setProgress((prev) => ({ ...prev, [pkg.id]: p }));
        },
      });
      const nextReg = await readNexus(app.vault);
      if (!mountedRef.current) return;
      setReg(nextReg);
      app.changed();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (isAbortError(err)) {
        setAbortedIds((prev) => ({ ...prev, [pkg.id]: true }));
        app.toast(t('nexus.aborted'));
      } else {
        setCardErrors((prev) => ({ ...prev, [pkg.id]: formatInstallError(err) }));
      }
    } finally {
      delete installAcsRef.current[pkg.id];
      if (mountedRef.current) {
        setProgress((prev) => {
          if (!prev[pkg.id]) return prev;
          const next = { ...prev };
          delete next[pkg.id];
          return next;
        });
      }
    }
  };

  const cancelInstall = (id: string) => {
    installAcsRef.current[id]?.abort();
  };

  const handleRemove = async (pkg: NexusPkg) => {
    if (installAcsRef.current[pkg.id] || removing[pkg.id]) return;
    setRemoving((prev) => ({ ...prev, [pkg.id]: true }));
    setCardErrors((prev) => {
      if (!prev[pkg.id]) return prev;
      const next = { ...prev };
      delete next[pkg.id];
      return next;
    });
    setAbortedIds((prev) => {
      if (!prev[pkg.id]) return prev;
      const next = { ...prev };
      delete next[pkg.id];
      return next;
    });

    try {
      await removeNexusPkg(app.vault, pkg.id);
      const nextReg = await readNexus(app.vault);
      if (!mountedRef.current) return;
      setReg(nextReg);
      app.changed();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setCardErrors((prev) => ({
        ...prev,
        [pkg.id]: t('nexus.removeError', { msg: errMsg(err) }),
      }));
    } finally {
      if (mountedRef.current) {
        setRemoving((prev) => {
          if (!prev[pkg.id]) return prev;
          const next = { ...prev };
          delete next[pkg.id];
          return next;
        });
      }
    }
  };

  return (
    <div class="stack">
      <PageTitle title={t('nexus.title')} sub={t('nexus.sub')}>
        <span class="chip">{t('nexus.hubTag')}</span>
        {installedCount > 0 && (
          <span class="chip solid num">{t('nexus.installedCount', { n: installedCount })}</span>
        )}
      </PageTitle>

      {loading && !catalog && (
        <section class="panel glass" aria-busy="true">
          <p class="t2">{t('nexus.loading')}</p>
        </section>
      )}

      {!loading && catalogError && (
        <Empty
          icon={<TriangleAlert size={36} aria-hidden="true" />}
          title={t('nexus.catalogError')}
          action={(
            <button type="button" class="btn primary" onClick={() => void load()}>
              <RefreshCw size={16} aria-hidden="true" />
              {' '}
              {t('nexus.retry')}
            </button>
          )}
        >
          {catalogError}
        </Empty>
      )}

      {catalog && (
        <>
          <section class="panel glass stack-s" aria-label={t('nexus.searchPlaceholder')}>
            <div class="row wrap">
              <Search size={18} class="t2" aria-hidden="true" />
              <input
                type="search"
                class="input grow"
                style={{ minWidth: 0, flex: '1 1 200px' }}
                value={query}
                onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                placeholder={t('nexus.searchPlaceholder')}
                aria-label={t('nexus.searchPlaceholder')}
              />
            </div>

            {subjects.length > 0 && (
              <div class="row wrap" role="group" aria-label={t('nexus.allSubjects')}>
                <button
                  type="button"
                  class={subject === '' ? 'chip solid' : 'chip'}
                  aria-pressed={subject === ''}
                  onClick={() => setSubject('')}
                >
                  {t('nexus.allSubjects')}
                </button>
                {subjects.map((s) => (
                  <button
                    type="button"
                    key={s}
                    class={subject === s ? 'chip solid' : 'chip'}
                    aria-pressed={subject === s}
                    onClick={() => setSubject(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </section>

          {filtered.length === 0 ? (
            <Empty
              icon={<Package size={36} aria-hidden="true" />}
              title={t('nexus.empty')}
              action={query || subject ? (
                <button type="button" class="btn" onClick={() => { setQuery(''); setSubject(''); }}>
                  {t('nexus.allSubjects')}
                </button>
              ) : undefined}
            >
              {t('nexus.sub')}
            </Empty>
          ) : (
            <div class="stack">
              {filtered.map((pkg) => {
                const status = pkgStatus(pkg, reg);
                const prog = progress[pkg.id];
                const isRemoving = Boolean(removing[pkg.id]);
                const errText = cardErrors[pkg.id];
                const wasAborted = Boolean(abortedIds[pkg.id]);

                const counts = [
                  pkg.counts.notes > 0 ? t('nexus.notes', { n: pkg.counts.notes }) : null,
                  pkg.counts.cards > 0 ? t('nexus.cards', { n: pkg.counts.cards }) : null,
                  pkg.counts.questions > 0 ? t('nexus.questions', { n: pkg.counts.questions }) : null,
                  pkg.counts.events > 0 ? t('nexus.events', { n: pkg.counts.events }) : null,
                ].filter((c): c is string => c !== null);

                const progLabel = prog
                  ? prog.phase === 'downloading'
                    ? t('nexus.downloading')
                    : t('nexus.applying', { done: prog.done, total: prog.total })
                  : '';

                return (
                  <article key={pkg.id} class="panel glass stack-s">
                    <div class="row wrap" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                      <div class="grow stack-s" style={{ minWidth: 0, gap: '6px' }}>
                        <div class="row wrap" style={{ gap: '8px' }}>
                          <h2 style={{ fontSize: 'var(--t-3)', overflowWrap: 'anywhere' }}>{pkg.title}</h2>
                          <span class="t2 note num">v{pkg.version}</span>
                        </div>
                        <div class="row wrap" style={{ gap: '6px' }}>
                          <span class="chip">{pkg.subject}</span>
                          <span class="foot num">{formatBytes(pkg.sizeBytes)}</span>
                          {status === 'update' && (
                            <span class="chip">{t('nexus.update')}</span>
                          )}
                        </div>
                      </div>

                      {!prog && (
                        <div class="row wrap" style={{ gap: '8px', flexShrink: 0 }}>
                          {status === 'available' && (
                            <button
                              type="button"
                              class="btn primary"
                              disabled={isRemoving}
                              onClick={() => void handleInstall(pkg)}
                            >
                              <Download size={16} aria-hidden="true" />
                              {' '}
                              {t('nexus.install')}
                            </button>
                          )}

                          {status === 'update' && (
                            <>
                              <button
                                type="button"
                                class="btn primary"
                                disabled={isRemoving}
                                onClick={() => void handleInstall(pkg)}
                              >
                                <RefreshCw size={16} aria-hidden="true" />
                                {' '}
                                {t('nexus.update')}
                              </button>
                              <button
                                type="button"
                                class="btn"
                                disabled={isRemoving}
                                onClick={() => void handleRemove(pkg)}
                              >
                                <Trash2 size={16} aria-hidden="true" />
                                {' '}
                                {t('nexus.remove')}
                              </button>
                            </>
                          )}

                          {status === 'installed' && (
                            <>
                              <span class="chip solid">{t('nexus.installed')}</span>
                              <button
                                type="button"
                                class="btn"
                                disabled={isRemoving}
                                onClick={() => void handleRemove(pkg)}
                              >
                                <Trash2 size={16} aria-hidden="true" />
                                {' '}
                                {t('nexus.remove')}
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    <p class="t2 note">{pkg.summary}</p>

                    {counts.length > 0 && (
                      <div class="row wrap" style={{ gap: '10px' }}>
                        {counts.map((c, idx) => (
                          <span key={idx} class="foot num">{c}</span>
                        ))}
                      </div>
                    )}

                    {prog && (
                      <div class="stack-s" style={{ paddingTop: '4px' }}>
                        <div class="row wrap" style={{ justifyContent: 'space-between', gap: '8px' }}>
                          <span class="note num">{progLabel}</span>
                          <button type="button" class="btn small" onClick={() => cancelInstall(pkg.id)}>
                            <X size={14} aria-hidden="true" />
                            {' '}
                            {t('nexus.cancel')}
                          </button>
                        </div>
                        <Bar
                          value={prog.total > 0 ? prog.done / prog.total : 0}
                          label={progLabel}
                        />
                      </div>
                    )}

                    {wasAborted && !prog && (
                      <p class="foot" role="status">{t('nexus.aborted')}</p>
                    )}

                    {errText && (
                      <div class="err" role="alert">
                        <TriangleAlert size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                        <span>{errText}</span>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
