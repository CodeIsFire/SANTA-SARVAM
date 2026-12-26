import { type AnchorHTMLAttributes, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { explain } from './api';
import { go } from './nav';

export function Link({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        e.preventDefault();
        go(href);
      }}
      {...rest}
    />
  );
}

export function Page({ title, back = '/', children }: { title: ReactNode; back?: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Tell screen readers and keyboards that the page changed.
  useEffect(() => heading.current?.focus(), []);
  return (
    <main>
      <Link href={back} className="back">Back</Link>
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {children}
    </main>
  );
}

export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  if (!error) return null;
  return (
    <div className="problem" role="alert">
      <p>{explain(error)}</p>
      {retry && <button className="quiet" onClick={retry}>Try again</button>}
    </div>
  );
}

/** Loads something, and can load it again. */
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const latest = useRef(load);
  latest.current = load;
  const reload = useCallback(async () => {
    setError(undefined);
    try {
      setData(await latest.current());
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => { void reload(); }, [key, reload]);
  return { data, error, reload };
}

/** Runs one action at a time and keeps its error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const running = useRef(false);
  const run = async (action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(e);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** One spoken line. The browser may refuse to start by itself, so the button is always there. */
export function Listen({ src, auto, label = 'Play' }: { src: string; auto?: boolean; label?: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [failed, setFailed] = useState(false);
  const play = useCallback(async () => {
    setFailed(false);
    setState('loading');
    try {
      await audio.current!.play();
    } catch (e) {
      setState('idle');
      // NotAllowedError only means "wait for a tap".
      if ((e as Error).name !== 'NotAllowedError' && (e as Error).name !== 'AbortError') setFailed(true);
    }
  }, []);
  useEffect(() => { if (auto) void play(); }, [auto, play]);
  return (
    <>
      <audio ref={audio} src={src} preload="none" onPlaying={() => setState('playing')} onEnded={() => setState('idle')} onPause={() => setState('idle')} />
      <button className="listen" onClick={() => (state === 'playing' ? audio.current!.pause() : void play())} disabled={state === 'loading'}>
        {state === 'playing' ? 'Stop' : state === 'loading' ? 'Getting the voice…' : label}
      </button>
      {failed && <p className="problem" role="alert">The voice did not load. You can still read it above, or press play again.</p>}
    </>
  );
}
