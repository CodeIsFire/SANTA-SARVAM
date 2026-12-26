import { useEffect, useState } from 'react';
import { openSpace } from './api';
import { go, usePath } from './nav';
import { AddPeople } from './screens/AddPeople';
import { HomeScreen } from './screens/Home';
import { EditPerson, PersonScreen } from './screens/Person';
import { RecordScreen } from './screens/Record';
import { ReminderScreen } from './screens/Reminder';
import { SettingsScreen } from './screens/Settings';
import { Problem } from './ui';

export function App() {
  const url = new URL(usePath(), location.origin);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<unknown>();

  const open = () => {
    setError(undefined);
    openSpace().then(() => setReady(true), setError);
  };
  useEffect(open, []);
  useEffect(() => {
    // Sent by sw.js when a notification is tapped while the app is open.
    const onMessage = (e: MessageEvent<{ go?: string }>) => {
      if (!e.data?.go) return;
      const to = new URL(e.data.go);
      go(to.pathname + to.search);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  if (error) return <main><Problem error={error} retry={open} /></main>;
  if (!ready) return null;

  const [, section, id] = url.pathname.split('/');
  if (section === 'person' && id === 'new') return <AddPeople />;
  if (section === 'person' && id) return <PersonScreen key={id} id={id} />;
  if (section === 'edit' && id) return <EditPerson key={id} id={id} />;
  if (section === 'note') return <RecordScreen key={id ?? ''} personId={id} />;
  if (section === 'reminder' && id) return <ReminderScreen key={id} id={id} auto={url.searchParams.has('play')} />;
  if (section === 'settings') return <SettingsScreen />;
  return <HomeScreen />;
}
