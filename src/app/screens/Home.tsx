import { useEffect } from 'react';
import { api, type PersonRow } from '../api';
import { Cord } from '../Cord';
import { spokeAgo } from '../format';
import { Link, Problem, useAction, useLoad } from '../ui';

const DAY = 86_400_000;
const FALLBACK_RHYTHM = 30;

/** How far the cord has been pulled: 1 means the usual gap has passed. */
const stretch = (p: PersonRow) => (Date.now() - (p.lastSpokeAt ?? p.createdAt)) / DAY / (p.rhythmDays || FALLBACK_RHYTHM);

export function HomeScreen() {
  const { data, error, reload } = useLoad(api.home, 'home');
  const sample = useAction();
  useEffect(() => {
    const onShow = () => document.visibilityState === 'visible' && void reload();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [reload]);

  return (
    <main className={data?.people.length ? 'with-action' : undefined}>
      <header className="masthead">
        <h1 lang="hi" aria-label="Ghar Ki Baat">घर की बात</h1>
        <Link href="/settings">Settings</Link>
      </header>
      <Problem error={error} retry={reload} />

      {data && !data.people.length && (
        <section className="welcome">
          <p className="lead">After a call, say what you heard. Before the next one, hear what to ask.</p>
          <Cord stretch={0.35} />
          <div className="stack">
            <Link href="/person/new" className="button">Add someone you call</Link>
            <button className="quiet" disabled={sample.busy} onClick={() => sample.run(async () => { await api.sample(); await reload(); })}>
              {sample.busy ? 'Setting up…' : 'Try it with a sample family'}
            </button>
          </div>
          <Problem error={sample.error} />
        </section>
      )}

      {!!data?.due.length && (
        <section className="due" aria-label="Due now">
          {data.due.map((r) => (
            <Link key={r.id} href={`/reminder/${r.id}?play=1`} lang={r.lang}>
              <span>{r.line}</span>
              <strong lang="en">Listen</strong>
            </Link>
          ))}
        </section>
      )}

      {!!data?.people.length && (
        <>
          <ul className="circle">
            {/* Longest overdue first */}
            {[...data.people].sort((a, b) => stretch(b) - stretch(a)).map((p) => (
              <li key={p.id}>
                <Link href={`/person/${p.id}`}>
                  <span className="name">{p.name}</span>
                  <Cord stretch={stretch(p)} />
                  <span className="status">{spokeAgo(p.lastSpokeAt)}</span>
                  {p.next && <span className="next" lang={p.lang}>{p.next}</span>}
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/person/new" className="add">Add someone</Link>
          <div className="action"><Link href="/note" className="button">Just got off a call</Link></div>
        </>
      )}
    </main>
  );
}
