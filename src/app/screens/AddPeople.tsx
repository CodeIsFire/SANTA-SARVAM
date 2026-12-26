import { useEffect, useState } from 'react';
import { api, Failure } from '../api';
import { canPickContacts, type Contact, loadGoogleContacts, pickContacts } from '../contacts';
import { askGoogle, prepareGoogle } from '../google';
import { go } from '../nav';
import { Page, Problem, useAction } from '../ui';

export function AddPeople() {
  const { busy, error, run } = useAction();
  const [typing, setTyping] = useState(false);
  const [clientId, setClientId] = useState<string>();
  const [checked, setChecked] = useState(false);
  const [google, setGoogle] = useState<Contact[]>();
  const [chosen, setChosen] = useState<Contact[]>();
  const [skipped, setSkipped] = useState<string[]>();

  useEffect(() => {
    // Google Contacts is an extra: without it the other ways still work.
    void (async () => {
      const id = (await api.google()).clientId;
      if (!id) return;
      await prepareGoogle();
      setClientId(id);
    })().catch(() => {}).finally(() => setChecked(true));
  }, []);
  const picks = canPickContacts() || !!clientId;
  const showForm = typing || (checked && !picks);

  const add = async (people: { name: string; phone: string }[]) => {
    const done = await api.addPeople(people);
    if (done.skipped.length) setSkipped(done.skipped);
    else go(done.added.length === 1 ? `/person/${done.added[0]}` : '/', true);
  };
  const pick = () => run(async () => {
    const people = await pickContacts();
    if (people.length) await take(people);
  });
  const openGoogle = () => run(async () => {
    try {
      const token = await askGoogle(clientId!);
      if (token) setGoogle(await loadGoogleContacts(token));
    } catch {
      throw new Failure('google_contacts');
    }
  });
  const take = async (people: Contact[]) => {
    if (people.some((p) => p.phones.length > 1)) setChosen(people);
    else await add(people.map((p) => ({ name: p.name, phone: p.phones[0] ?? '' })));
  };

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
  if (google) return <FromGoogle contacts={google} busy={busy} error={error} add={(people) => run(() => take(people))} cancel={() => setGoogle(undefined)} />;
  return (
    <Page title="Who do you call?">
      {picks && (
        <div className="stack">
          <p>Tick everyone you want to stay close to. Only the people you choose are added.</p>
          {canPickContacts() && <button disabled={busy} onClick={pick}>Choose from phone contacts</button>}
          {clientId && <button className={canPickContacts() ? 'quiet' : undefined} disabled={busy} onClick={openGoogle}>{busy ? 'Opening…' : 'Choose from Google Contacts'}</button>}
          {!typing && <button className="quiet" onClick={() => setTyping(true)}>Type a name instead</button>}
        </div>
      )}
      {showForm && (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void run(() => add([{ name: String(form.get('name')), phone: String(form.get('phone')) }]));
        }}>
          <label>Name<input name="name" required maxLength={40} autoComplete="off" /></label>
          <label>Phone (optional)<input name="phone" type="tel" maxLength={20} autoComplete="off" /></label>
          <button className={picks ? 'quiet' : undefined} disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
        </form>
      )}
      <Problem error={error} />
    </Page>
  );
}

const SHOWN = 100;

function FromGoogle({ contacts, busy, error, add, cancel }: { contacts: Contact[]; busy: boolean; error: unknown; add: (people: Contact[]) => void; cancel: () => void }) {
  const [search, setSearch] = useState('');
  const [ticked, setTicked] = useState<ReadonlySet<Contact>>(new Set());
  const words = search.trim().toLowerCase();
  const found = contacts.filter((c) => c.name.toLowerCase().includes(words) || c.phones.some((p) => p.includes(words)));
  const toggle = (c: Contact) => setTicked((old) => { const next = new Set(old); if (!next.delete(c)) next.add(c); return next; });
  return (
    <Page title="Who do you call?" back="/person/new">
      {contacts.length ? (
        <>
          <label>Search your Google contacts<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" /></label>
          <ul className="lines">
            {found.slice(0, SHOWN).map((c, n) => (
              <li key={n}><label className="tick"><input type="checkbox" checked={ticked.has(c)} onChange={() => toggle(c)} /><span>{c.name}{c.phones[0] && c.phones[0] !== c.name && <small>{c.phones[0]}</small>}</span></label></li>
            ))}
          </ul>
          {!found.length && <p>No contact matches that.</p>}
          {found.length > SHOWN && <p className="hint">Showing the first {SHOWN}. Search to find others.</p>}
        </>
      ) : (
        <p>This Google account has no saved contacts.</p>
      )}
      <Problem error={error} />
      <div className="stack">
        {!!ticked.size && <button disabled={busy} onClick={() => add([...ticked])}>{busy ? 'Adding…' : `Add ${ticked.size} ${ticked.size === 1 ? 'person' : 'people'}`}</button>}
        <button className="quiet" onClick={cancel}>Go back</button>
      </div>
    </Page>
  );
}
