import { useCallback, useEffect, useRef, useState } from 'react';
import type { Lang } from '../../shared/types';
import { api, type PersonRow } from '../api';
import { LiveCord } from '../Cord';
import { keepUnsaved, loadUnsaved, type Unsaved } from '../draft';
import { go } from '../nav';
import { MAX_SECONDS, record, type Recording } from '../recorder';
import { Page, Problem, useAction, useLoad } from '../ui';
import { Review } from './Review';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function RecordScreen({ personId }: { personId?: string }) {
  const { data, error, reload } = useLoad(api.home, 'home');
  const [note, setNote] = useState<Unsaved | null>(loadUnsaved);
  const change = (n: Unsaved | null) => { keepUnsaved(n); setNote(n); };

  if (!data) return <Page title="">{error ? <Problem error={error} retry={reload} /> : null}</Page>;
  const find = (id?: string) => data.people.find((p) => p.id === id);
  const noteFor = find(note?.personId);
  if (note && noteFor) return <Review person={noteFor} note={note} change={change} />;

  const person = find(personId);
  if (!person) {
    return (
      <Page title="Who was it?">
        <ul className="choices">{data.people.map((p) => <li key={p.id}><button className="choice" onClick={() => go(`/note/${p.id}`)}>{p.name}</button></li>)}</ul>
      </Page>
    );
  }
  return <Speak person={person} done={(text, lang, degraded) => change({ id: crypto.randomUUID(), personId: person.id, lang, text, degraded })} />;
}

function Speak({ person, done }: { person: PersonRow; done: (text: string, lang: Lang, degraded: boolean) => void }) {
  const [lang, setLang] = useState<Lang>(person.lang);
  const [typing, setTyping] = useState(false);
  const [recording, setRecording] = useState<Recording>();
  const [seconds, setSeconds] = useState(0);
  const [micError, setMicError] = useState('');
  const [audio, setAudio] = useState<{ blob: Blob; seconds: number }>();
  const { busy, error, run } = useAction();
  const active = useRef<Recording>(undefined);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; active.current?.cancel(); };
  }, []);
  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.min(MAX_SECONDS, Math.floor((Date.now() - started) / 1000))), 250);
    return () => clearInterval(timer);
  }, [recording]);

  const transcribe = (blob: Blob, length: number) => run(async () => {
    const heard = await api.transcribe(person.id, lang, blob, Math.min(length, MAX_SECONDS));
    if (!gone.current) done(heard.text, lang, heard.degraded);
  });
  const start = async () => {
    setMicError('');
    setAudio(undefined);
    setSeconds(0);
    try {
      const r = await record((blob, length) => {
        setRecording(undefined);
        setAudio({ blob, seconds: length });
        void transcribe(blob, length);
      });
      if (gone.current) return r.cancel();
      active.current = r;
      setRecording(r);
    } catch (e) {
      const name = (e as Error).name;
      setMicError(
        name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this site in your browser settings, or type your note.'
        : name === 'NotFoundError' ? 'No microphone was found. You can type your note instead.'
        : 'The microphone did not start. Close other apps that use it, or type your note.',
      );
    }
  };
  const level = useCallback(() => active.current?.level() ?? 0, []);

  if (typing) {
    return (
      <Page title={`What did ${person.name} say?`}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); const text = String(new FormData(e.currentTarget).get('text')).trim(); if (text) done(text, lang, false); }}>
          <label>Your note<textarea name="text" required maxLength={4000} rows={6} /></label>
          <Language lang={lang} set={setLang} />
          <button>Continue</button>
          <button type="button" className="quiet" onClick={() => setTyping(false)}>Speak instead</button>
        </form>
      </Page>
    );
  }
  return (
    <Page title={`What did ${person.name} say?`}>
      {recording ? (
        <section className="speaking">
          <LiveCord level={level} />
          <p className="clock" role="timer">{clock(seconds)}</p>
          <p>{seconds >= MAX_SECONDS - 15 ? `Stops by itself at ${clock(MAX_SECONDS)}.` : 'Listening. Say it the way you would tell a friend.'}</p>
          <button onClick={recording.stop}>Finish</button>
        </section>
      ) : busy ? (
        <p className="working" role="status">{audio && audio.seconds > 28 ? 'Writing down a longer note. This can take up to a minute.' : 'Writing it down…'}</p>
      ) : (
        <div className="stack">
          <p>Health, plans, worries, good news. Mention days if you heard them.</p>
          <Language lang={lang} set={setLang} />
          <button onClick={start}>Start speaking</button>
          <button className="quiet" onClick={() => setTyping(true)}>Type instead</button>
          {micError && <p className="problem" role="alert">{micError}</p>}
          <Problem error={error} retry={audio && (() => transcribe(audio.blob, audio.seconds))} />
        </div>
      )}
    </Page>
  );
}

function Language({ lang, set }: { lang: Lang; set: (l: Lang) => void }) {
  return (
    <fieldset className="switch">
      <legend>Language</legend>
      {([['hi', 'Hindi and English mixed'], ['en', 'English']] as const).map(([value, label]) => (
        <label key={value}><input type="radio" name="lang" checked={lang === value} onChange={() => set(value)} />{label}</label>
      ))}
    </fieldset>
  );
}
