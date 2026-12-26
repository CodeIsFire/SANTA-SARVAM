import { useState } from 'react';
import { api } from '../api';
import { canPickContacts, type Contact, pickContacts } from '../contacts';
import { go } from '../nav';
import { Page, Problem, useAction } from '../ui';

export function AddPeople() {
  const { busy, error, run } = useAction();
  const [typing, setTyping] = useState(!canPickContacts());
  const [chosen, setChosen] = useState<Contact[]>();
  const [skipped, setSkipped] = useState<string[]>();

  const add = async (people: { name: string; phone: string }[]) => {
    const done = await api.addPeople(people);
    if (done.skipped.length) setSkipped(done.skipped);
    else go(done.added.length === 1 ? `/person/${done.added[0]}` : '/', true);
  };
  const pick = () => run(async () => {
    const people = await pickContacts();
    if (!people.length) return;
    if (people.some((p) => p.phones.length > 1)) setChosen(people);
    else await add(people.map((p) => ({ name: p.name, phone: p.phones[0] ?? '' })));
  });

  if (skipped) {
    return (
      <Page title="Already in your circle">
        <p>{skipped.join(', ')} {skipped.length === 1 ? 'has a number' : 'have numbers'} you already added, so nothing was added twice.</p>
        <button onClick={() => go('/', true)}>See your circle</button>
      </Page>
    );
  }
  if (chosen) {
    return (
      <Page title="Which number do you call?" back="/person/new">
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void run(() => add(chosen.map((p, n) => ({ name: p.name, phone: String(form.get(`phone${n}`) ?? p.phones[0] ?? '') }))));
        }}>
          {chosen.map((p, n) => p.phones.length > 1 && (
            <label key={n}>{p.name}<select name={`phone${n}`}>{p.phones.map((t) => <option key={t}>{t}</option>)}</select></label>
          ))}
          <Problem error={error} />
          <button disabled={busy}>{busy ? 'Adding…' : `Add ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'}`}</button>
          <button type="button" className="quiet" onClick={() => setChosen(undefined)}>Choose again</button>
        </form>
      </Page>
    );
  }
  return (
    <Page title="Who do you call?">
      {canPickContacts() && (
        <div className="stack">
          <p>Tick everyone you want to stay close to. Only the people you choose are added.</p>
          <button disabled={busy} onClick={pick}>{busy ? 'Adding…' : 'Choose from phone contacts'}</button>
          {!typing && <button className="quiet" onClick={() => setTyping(true)}>Type a name instead</button>}
        </div>
      )}
      {typing && (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void run(() => add([{ name: String(form.get('name')), phone: String(form.get('phone')) }]));
        }}>
          <label>Name<input name="name" required maxLength={40} autoComplete="off" /></label>
          <label>Phone (optional)<input name="phone" type="tel" maxLength={20} autoComplete="off" /></label>
          <button className={canPickContacts() ? 'quiet' : undefined} disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
        </form>
      )}
      <Problem error={error} />
    </Page>
  );
}
