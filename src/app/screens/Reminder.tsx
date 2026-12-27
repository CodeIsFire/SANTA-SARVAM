import { api } from '../api';
import { go } from '../nav';
import { Link, Listen, Page, Problem, useAction, useLoad } from '../ui';

export function ReminderScreen({ id, auto }: { id: string; auto: boolean }) {
  const { data: r, error, reload } = useLoad(() => api.reminder(id), id);
  const { busy, error: failed, run } = useAction();
  if (!r) return <Page title="">{error ? <Problem error={error} retry={reload} /> : null}</Page>;
  const { person } = r;
  const then = (what: () => Promise<unknown>) => run(async () => { await what(); go('/', true); });
  return (
    <Page title={person.name}>
      <section className="brief">
        <p className="spoken">{r.line}</p>
        <Listen src={r.audioUrl} auto={auto} />
      </section>
      <div className="stack">
        <Problem error={failed} />
        {person.phone && <a className="button" href={`tel:${person.phone.replace(/[^+\d]/g, '')}`}>Call {person.name}</a>}
        <button className={person.phone ? 'quiet' : undefined} disabled={busy} onClick={() => then(() => (r.kind === 'nudge' ? api.spoke(person.id) : api.reminderDone(r.id)))}>
          {r.kind === 'nudge' ? 'We spoke' : 'Done'}
        </button>
        <button className="quiet" disabled={busy} onClick={() => then(() => api.snooze(r.id))}>Tomorrow at 12 pm</button>
        <Link href={`/person/${person.id}`} className="add">See everything about {person.name}</Link>
      </div>
    </Page>
  );
}
