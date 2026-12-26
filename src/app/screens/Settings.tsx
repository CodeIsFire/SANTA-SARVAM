import { useEffect, useState } from 'react';
import { api, openSpace } from '../api';
import { keepUnsaved } from '../draft';
import { go } from '../nav';
import { type PushState, pushState } from '../push';
import { Page, Problem, useAction, useLoad } from '../ui';
import { PushHelp } from './Review';

function Calendar() {
  const { data, error, reload } = useLoad(api.google, 'google');
  const { busy, error: failed, run } = useAction();
  const [sure, setSure] = useState(false);
  const result = new URLSearchParams(location.search).get('google');
  if (!data) return error ? <section><h2>Google Calendar</h2><Problem error={error} retry={reload} /></section> : null;
  if (!data.available) return null;
  return (
    <section>
      <h2>Google Calendar</h2>
      {data.calendar === 'on' ? (
        <>
          <p>Connected. Your reminders are added, moved and removed for you, in a calendar called Ghar Ki Baat. Events show only the name, never your note.</p>
          {sure ? (
            <>
              <p>This removes the Ghar Ki Baat calendar from Google. Your reminders stay in this app.</p>
              <div className="pair">
                <button disabled={busy} onClick={() => run(async () => { await api.disconnectGoogle(); setSure(false); go('/settings', true); await reload(); })}>{busy ? 'Disconnecting…' : 'Disconnect'}</button>
                <button className="quiet" onClick={() => setSure(false)}>Keep</button>
              </div>
            </>
          ) : (
            <button className="quiet" onClick={() => setSure(true)}>Disconnect</button>
          )}
          <Problem error={failed} />
        </>
      ) : (
        <>
          {result === 'failed' && <p className="problem" role="alert">Google Calendar was not connected. Try again.</p>}
          {result === 'cancelled' && <p className="problem" role="alert">Nothing was connected. To connect, allow the calendar permission when Google asks.</p>}
          <p>{data.calendar === 'lost'
            ? 'Google no longer lets this app update your calendar. Connect again to bring it up to date.'
            : 'See your reminders next to the rest of your day. The app makes its own calendar and cannot see your other events.'}</p>
          <a className="button" href="/api/google/connect">{data.calendar === 'lost' ? 'Connect again' : 'Connect Google Calendar'}</a>
        </>
      )}
    </section>
  );
}

export function SettingsScreen() {
  const [push, setPush] = useState<PushState>();
  const [sure, setSure] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => { void pushState().then(setPush); }, []);
  const wipe = () => run(async () => {
    await api.deleteSpace();
    keepUnsaved(null);
    const registration = await navigator.serviceWorker?.getRegistration();
    await (await registration?.pushManager?.getSubscription())?.unsubscribe();
    await openSpace();
    go('/', true);
  });
  return (
    <Page title="Settings">
      <section><h2>Reminders</h2><PushHelp state={push} setState={setPush} /></section>
      <Calendar />
      <section>
        <h2>Your notes and privacy</h2>
        <p>There is no account. Your circle belongs to this browser, so clearing its data loses access to it.</p>
        <p>Your recordings and notes are sent to Sarvam AI to be written down, understood and read aloud. This app keeps the text, not the recording. It never listens to your calls.</p>
        <a href="/privacy">Read the full privacy page</a>
      </section>
      <section>
        <h2>Delete everything</h2>
        {sure ? (
          <>
            <p>This deletes every person, note and reminder, and the Ghar Ki Baat calendar if you connected one. It cannot be undone.</p>
            <div className="pair"><button disabled={busy} onClick={wipe}>{busy ? 'Deleting…' : 'Delete everything'}</button><button className="quiet" onClick={() => setSure(false)}>Keep</button></div>
          </>
        ) : (
          <button className="quiet" onClick={() => setSure(true)}>Delete everything</button>
        )}
        <Problem error={error} />
      </section>
    </Page>
  );
}
