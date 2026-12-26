import { useState } from 'react';
import { api, type Brief, type PersonDetail, type PersonInput } from '../api';
import { showDate, showDay, showWhen, spokeAgo } from '../format';
import { go } from '../nav';
import { Link, Listen, Page, Problem, useAction, useLoad } from '../ui';

function BeforeYouCall({ person }: { person: PersonDetail }) {
  const [brief, setBrief] = useState<Brief>();
  const { busy, error, run } = useAction();
  return (
    <section className="brief">
      <h2>Before you call</h2>
      {brief ? (
        <>
          <p className="spoken" lang={person.lang} aria-live="polite">{brief.text}</p>
          <Listen src={brief.audioUrl} auto label="Play again" />
          {!!brief.sources.length && (
            <details>
              <summary>Where this comes from</summary>
              <ul lang={person.lang}>{brief.sources.map((s, i) => <li key={i}>{s.text} <small lang="en">{showDay(s.at)}</small></li>)}</ul>
            </details>
          )}
        </>
      ) : (
        <>
          <p>Hear what {person.name} told you last time, and what to ask now.</p>
          <button onClick={() => run(async () => setBrief(await api.brief(person.id)))} disabled={busy}>{busy ? 'Reading your notes…' : 'Remind me'}</button>
        </>
      )}
      <Problem error={error} />
      {person.phone && <a className="button quiet" href={`tel:${person.phone.replace(/[^+\d]/g, '')}`}>Call {person.name}</a>}
    </section>
  );
}

export function PersonScreen({ id }: { id: string }) {
  const { data: p, error, reload } = useLoad(() => api.person(id), id);
  const action = useAction();
  if (!p) return <Page title="">{error ? <Problem error={error} retry={reload} /> : null}</Page>;
  const doThen = (what: () => Promise<unknown>) => action.run(async () => { await what(); await reload(); });
  return (
    <Page title={p.name}>
      <p className="status">{p.relation ? `${p.relation}. ` : ''}{spokeAgo(p.lastSpokeAt)}.</p>
      <BeforeYouCall key={`${p.items.length}-${p.notes.length}`} person={p} />
      <Problem error={action.error} />

      {!!p.askNext.length && (
        <section>
          <h2>Ask next time</h2>
          <ul className="lines" lang={p.lang}>{p.askNext.map((q) => <li key={q}>{q}</li>)}</ul>
        </section>
      )}

      {!!p.items.length && (
        <section>
          <h2>To remember</h2>
          <ul className="lines">
            {p.items.map((i) => (
              <li key={i.id} className="with-button">
                <span><span lang={p.lang}>{i.text}</span>{i.eventDate && <small>{showDate(i.eventDate)}</small>}</span>
                <button className="small" aria-label={`Done: ${i.text}`} disabled={action.busy} onClick={() => doThen(() => api.itemDone(i.id))}>Done</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!p.upcoming.length && (
        <section>
          <h2>Reminders</h2>
          <ul className="lines">{p.upcoming.map((r) => <li key={r.id}><span lang={p.lang}>{r.line}</span><small>{showWhen(r.dueAt)}</small></li>)}</ul>
        </section>
      )}

      <section>
        <h2>Your notes</h2>
        {p.notes.length ? (
          <ul className="lines">{p.notes.map((n) => <li key={n.id}><small>{showDay(n.createdAt)}</small><span lang={p.lang}>{n.text}</span></li>)}</ul>
        ) : (
          <p>Nothing yet. After your next call, speak for a few seconds about what you heard.</p>
        )}
      </section>

      <div className="stack">
        <Link href={`/note/${p.id}`} className="button">Add a note</Link>
        <button className="quiet" disabled={action.busy} onClick={() => doThen(() => api.spoke(p.id))}>We spoke, nothing to note</button>
        <Link href={`/edit/${p.id}`} className="add">Edit {p.name}</Link>
      </div>
    </Page>
  );
}

const RHYTHMS: [number, string][] = [[1, 'Every day'], [3, 'Every few days'], [7, 'Every week'], [14, 'Every two weeks'], [30, 'Every month'], [0, 'No nudges']];

export function EditPerson({ id }: { id?: string }) {
  const { data, error } = useLoad(async () => (id ? api.person(id) : null), id ?? 'new');
  const { busy, error: failed, run } = useAction();
  const [sure, setSure] = useState(false);
  if (data === undefined) return <Page title="">{error ? <Problem error={error} /> : null}</Page>;

  const save = (form: FormData) => run(async () => {
    const value = (k: string) => String(form.get(k) ?? '');
    const p: PersonInput = { name: value('name'), relation: value('relation'), phone: value('phone'), lang: value('lang') as PersonInput['lang'], rhythmDays: Number(value('rhythm')) };
    if (id) await api.savePerson(id, p);
    go(`/person/${id ?? (await api.addPerson(p)).id}`, true);
  });
  return (
    <Page title={data ? `Edit ${data.name}` : 'Who do you call?'} back={id ? `/person/${id}` : '/'}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
        <label>What you call them<input name="name" required maxLength={40} defaultValue={data?.name} autoComplete="off" /></label>
        <label>Who they are to you (optional)<input name="relation" maxLength={40} defaultValue={data?.relation} autoComplete="off" /></label>
        <label>Phone (optional)<input name="phone" type="tel" maxLength={20} defaultValue={data?.phone} autoComplete="off" /></label>
        <label>How often you want to talk
          <select name="rhythm" defaultValue={data?.rhythmDays ?? 7}>{RHYTHMS.map(([d, label]) => <option key={d} value={d}>{label}</option>)}</select>
        </label>
        <label>Notes and reminders in
          <select name="lang" defaultValue={data?.lang ?? 'hi'}><option value="hi">Hindi and English mixed</option><option value="en">English</option></select>
        </label>
        <Problem error={failed} />
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
      {data && (
        <section>
          {sure ? (
            <>
              <p>This deletes {data.name} and every note about them. It cannot be undone.</p>
              <div className="pair">
                <button disabled={busy} onClick={() => run(async () => { await api.deletePerson(data.id); go('/', true); })}>Delete {data.name}</button>
                <button className="quiet" onClick={() => setSure(false)}>Keep</button>
              </div>
            </>
          ) : (
            <button className="quiet" onClick={() => setSure(true)}>Delete {data.name}</button>
          )}
        </section>
      )}
    </Page>
  );
}
