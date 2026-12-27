import { useEffect, useState } from 'react';
import type { Draft, DraftItem, Tone } from '../../shared/types';
import { api, type PersonRow } from '../api';
import type { Unsaved } from '../draft';
import { fromInput, showDate, showTime, showWhen, toInput, tomorrowNoon } from '../format';
import { go } from '../nav';
import { type PushState, pushState, turnOnPush } from '../push';
import { Page, Problem, useAction } from '../ui';

export function Review({ person, note, change }: { person: PersonRow; note: Unsaved; change: (n: Unsaved | null) => void }) {
  const reading = useAction();
  const saving = useAction();
  const [saved, setSaved] = useState(false);
  const { draft } = note;

  const understand = () => reading.run(async () => change({ ...note, draft: await api.understand(person.id, note.lang, note.text) }));
  useEffect(() => { if (!draft) void understand(); }, []);

  const setDraft = (d: Partial<Draft>) => change({ ...note, draft: { ...draft!, ...d } });
  const setItem = (n: number, item: Partial<DraftItem>) => setDraft({ items: draft!.items.map((i, k) => (k === n ? { ...i, ...item } : i)) });
  const unanswered = draft?.items.some((i) => i.followup === 'ask');

  const finish = () => { change(null); go(`/person/${person.id}`, true); };
  const save = () => saving.run(async () => {
    const items = draft!.items.filter((i) => i.text.trim()).map((i) => ({ ...i, reminderLine: i.reminderLine.trim() || i.text }));
    await api.saveNote({ ...note, draft: { ...draft!, items } });
    const reminds = items.some((i) => i.followup === 'yes' && i.remindAt !== null);
    if (reminds && (await pushState()) !== 'on') setSaved(true);
    else finish();
  });

  if (saved) return <Saved finish={finish} />;
  return (
    <Page title={person.name}>
      {note.degraded && <p className="hint">This is exactly what was heard, without clean-up. Fix anything that looks wrong.</p>}
      <label>Your note
        <textarea lang={note.lang} rows={4} maxLength={4000} value={note.text} onChange={(e) => change({ ...note, text: e.target.value })} />
      </label>
      {reading.busy ? (
        <p className="working" role="status">Picking out what matters…</p>
      ) : (
        <button className="small" onClick={understand} disabled={!note.text.trim()}>Read my note again</button>
      )}
      <Problem error={reading.error} />

      {draft && !reading.busy && (
        <>
          <section>
            <h2>To remember</h2>
            {!draft.items.length && <p>Nothing stood out to follow up. You can still save the note.</p>}
            {draft.items.map((item, n) => <Item key={n} item={item} set={(i) => setItem(n, i)} remove={() => setDraft({ items: draft.items.filter((_, k) => k !== n) })} lang={note.lang} />)}
          </section>
          {!!draft.askNext.length && (
            <section>
              <h2>Ask next time</h2>
              <ul className="lines">
                {draft.askNext.map((q) => (
                  <li key={q} className="with-button"><span lang={note.lang}>{q}</span>
                    <button className="small" aria-label={`Remove: ${q}`} onClick={() => setDraft({ askNext: draft.askNext.filter((x) => x !== q) })}>Remove</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      <div className="stack">
        <Problem error={saving.error} />
        {unanswered && <p className="hint">Choose yes or no above to save.</p>}
        {draft && !reading.busy && <button onClick={save} disabled={saving.busy || unanswered || !note.text.trim()}>{saving.busy ? 'Saving…' : 'Save'}</button>}
        <button className="quiet" onClick={() => { change(null); go('/', true); }}>Discard this note</button>
      </div>
    </Page>
  );
}

const VOICES: [Tone, string][] = [['gentle', 'Gentle'], ['encouraging', 'Encouraging'], ['cheerful', 'Cheerful'], ['warm', 'Warm']];

function Item({ item, set, remove, lang }: { item: DraftItem; set: (i: Partial<DraftItem>) => void; remove: () => void; lang: string }) {
  const [editing, setEditing] = useState(false);
  const remind = item.followup === 'yes' && item.remindAt !== null;
  const yes = () => set({ followup: 'yes', remindAt: item.remindAt ?? tomorrowNoon() });
  return (
    <div className="item">
      {editing ? (
        <>
          <label>What to remember<input lang={lang} maxLength={300} value={item.text} onChange={(e) => set({ text: e.target.value })} /></label>
          <label>Happens on<input type="date" value={item.eventDate ?? ''} onChange={(e) => set({ eventDate: e.target.value || null, ...(!e.target.value && { eventTime: null }) })} /></label>
          {item.eventDate && <label>At<input type="time" value={item.eventTime ?? ''} onChange={(e) => set({ eventTime: e.target.value || null })} /></label>}
          {remind && (
            <>
              <label>Remind me<input type="datetime-local" value={toInput(item.remindAt!)} onChange={(e) => e.target.value && set({ remindAt: fromInput(e.target.value) })} /></label>
              <label>You will hear<textarea lang={lang} rows={2} maxLength={500} value={item.reminderLine} onChange={(e) => set({ reminderLine: e.target.value, lineEdited: true })} /></label>
              <label>Voice<select value={item.tone ?? 'warm'} onChange={(e) => set({ tone: e.target.value as Tone })}>{VOICES.map(([tone, label]) => <option key={tone} value={tone}>{label}</option>)}</select></label>
            </>
          )}
        </>
      ) : (
        <>
          <p className="fact" lang={lang}>{item.text}</p>
          {item.eventDate && <p>Happens {showDate(item.eventDate)}{item.eventTime && `, ${showTime(item.eventTime)}`}</p>}
          {item.followup !== 'ask' && <p className="status">{remind ? `Reminder: ${showWhen(item.remindAt!)}` : 'No reminder'}</p>}
        </>
      )}
      {item.followup === 'ask' && (
        <div className="question" role="group" aria-label={`Reminder for ${item.text}`}>
          <p>Should I remind you about this?</p>
          <div className="pair"><button onClick={yes}>Yes</button><button className="quiet" onClick={() => set({ followup: 'no' })}>No</button></div>
        </div>
      )}
      <div className="pair tools">
        <button className="small" aria-label={`${editing ? 'Finish editing' : 'Edit'}: ${item.text}`} onClick={() => setEditing(!editing)}>{editing ? 'Close' : 'Edit'}</button>
        {item.followup !== 'ask' && <button className="small" onClick={remind ? () => set({ followup: 'no' }) : yes}>{remind ? 'No reminder' : 'Remind me'}</button>}
        <button className="small" aria-label={`Remove: ${item.text}`} onClick={remove}>Remove</button>
      </div>
    </div>
  );
}

export function PushHelp({ state, setState }: { state: PushState | undefined; setState: (s: PushState) => void }) {
  const { busy, error, run } = useAction();
  if (state === 'on') return <p>Reminders will reach this phone, even when the app is closed.</p>;
  if (state === 'blocked') return <p>Notifications are blocked. Allow them for this site in your browser settings. Until then, reminders wait for you in the app.</p>;
  if (state === 'needs-install') return <p>On iPhone, tap Share, then Add to Home Screen, and open the app from there to get reminders.</p>;
  if (state === 'unsupported') return <p>This browser cannot show notifications. Reminders wait for you in the app.</p>;
  return (
    <>
      <p>Let this phone tell you when it is time, even when the app is closed. The lock screen shows only the name, never your note.</p>
      <button disabled={busy || !state} onClick={() => run(async () => setState(await turnOnPush()))}>{busy ? 'Turning on…' : 'Turn on reminders'}</button>
      <Problem error={error} />
    </>
  );
}

function Saved({ finish }: { finish: () => void }) {
  const [state, setState] = useState<PushState>();
  useEffect(() => { void pushState().then(setState); }, []);
  return (
    <main>
      <h1>Saved</h1>
      <div className="stack">
        <PushHelp state={state} setState={setState} />
        <button className="quiet" onClick={finish}>{state === 'on' ? 'Done' : 'Not now'}</button>
      </div>
    </main>
  );
}
