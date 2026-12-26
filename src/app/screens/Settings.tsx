import { useEffect, useState } from 'react';
import { api, openSpace } from '../api';
import { keepUnsaved } from '../draft';
import { go } from '../nav';
import { type PushState, pushState } from '../push';
import { Page, Problem, useAction } from '../ui';
import { PushHelp } from './Review';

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
      <section>
        <h2>Your notes and privacy</h2>
        <p>There is no account. Your circle belongs to this browser, so clearing its data loses access to it.</p>
        <p>Your recordings and notes are sent to Sarvam AI to be written down, understood and read aloud. This app keeps the text, not the recording. It never listens to your calls.</p>
      </section>
      <section>
        <h2>Delete everything</h2>
        {sure ? (
          <>
            <p>This deletes every person, note and reminder. It cannot be undone.</p>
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
