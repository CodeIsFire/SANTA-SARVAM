import { addDays, atHour, localDate } from './schedule';
import type { Space } from './space';

const DAY = 86_400_000;

/** Three invented people, so the app can be tried without speaking first. */
export async function addSample(db: D1Database, space: Space, now: number): Promise<void> {
  if (await db.prepare('SELECT 1 FROM people WHERE space_id = ?').bind(space.id).first()) return;
  const today = localDate(now, space.tz);
  const circle = [
    {
      name: 'Maa', lang: 'hi', rhythm: 3, ago: 2,
      note: 'Maa से बात हुई। घुटने का दर्द फिर शुरू हो गया है, आज doctor को दिखाना था। छत पर tomato के पौधे लगाए हैं।',
      summary: 'घुटने का दर्द फिर शुरू हुआ है और नए पौधे लगाए हैं।',
      ask: ['Doctor ने घुटने के लिए क्या कहा?', 'Tomato के पौधे कैसे हैं?'],
      items: [
        { text: 'घुटने के लिए doctor visit', date: today, urgency: 2, tone: 'gentle', line: 'Maa से पूछ लीजिए, doctor ने घुटने के लिए क्या कहा?', due: now },
        { text: 'छत पर tomato के पौधे लगाए हैं', date: null, urgency: 0, tone: 'cheerful', line: '', due: null },
      ],
    },
    {
      name: 'Riya', lang: 'en', rhythm: 7, ago: 4,
      note: 'Spoke to Riya. Her chemistry exam is coming up and she is nervous about it. She has joined a badminton club.',
      summary: 'Riya is nervous about her chemistry exam and has joined a badminton club.',
      ask: ['How is chemistry revision going?', 'How is the badminton club?'],
      items: [
        { text: 'Chemistry exam', date: addDays(today, 3), urgency: 2, tone: 'encouraging', line: 'Riya has her chemistry exam tomorrow. Call and wish her luck.', due: atHour(addDays(today, 2), 19, space.tz) },
        { text: 'Joined a badminton club', date: null, urgency: 0, tone: 'cheerful', line: '', due: null },
      ],
    },
    {
      name: 'Kabir', lang: 'en', rhythm: 14, ago: 36,
      note: 'Kabir has moved to Pune for a new job. He is still looking for a flat and invited me to visit.',
      summary: 'Kabir moved to Pune for a new job and is looking for a flat.',
      ask: ['Did you find a flat in Pune?', 'How is the new job?'],
      items: [{ text: 'Looking for a flat in Pune', date: null, urgency: 1, tone: 'warm', line: '', due: null }],
    },
  ];
  const statements: D1PreparedStatement[] = [];
  for (const p of circle) {
    const person = crypto.randomUUID();
    const note = crypto.randomUUID();
    const at = now - p.ago * DAY;
    statements.push(
      // last_nudge_at is set so a sample never sends a surprise nudge.
      db.prepare('INSERT INTO people (id, space_id, name, lang, rhythm_days, last_spoke_at, last_nudge_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(person, space.id, p.name, p.lang, p.rhythm, at, now, at),
      db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(note, space.id, person, p.note, p.summary, p.lang, JSON.stringify(p.ask), at),
    );
    for (const i of p.items) {
      const item = crypto.randomUUID();
      statements.push(
        db.prepare('INSERT INTO items (id, space_id, person_id, note_id, text, event_date, urgency, tone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(item, space.id, person, note, i.text, i.date, i.urgency, i.tone, at),
      );
      if (i.due !== null) {
        statements.push(
          db.prepare("INSERT INTO reminders (id, space_id, person_id, item_id, kind, line, lang, tone, due_at) VALUES (?, ?, ?, ?, 'item', ?, ?, ?, ?)")
            .bind(crypto.randomUUID(), space.id, person, item, i.line, p.lang, i.tone, i.due),
        );
      }
    }
  }
  await db.batch(statements);
}
