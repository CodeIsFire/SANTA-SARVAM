import { type Followup, type Tone, TONES, type Urgency } from '../../shared/types';
import { sarvam, type SarvamConfig, SarvamError } from './client';

export const YES = 0.7;
export const NO = 0.3;

const URGENCY = [
  'No rush: it can wait until they next happen to talk',
  'Worth asking about some time this week',
  'Should be asked about within a day or two',
  'Needs a call or message today',
];

const TONE: Record<Tone, string> = {
  gentle: 'Illness, pain, worry, loss, loneliness or any other hard news',
  encouraging: 'Something still ahead that needs luck or courage, such as an exam, interview, test or first day',
  cheerful: 'Happy news or a celebration, including something hard that turned out well',
  warm: 'Everyday news with no strong feeling',
};
const SURE = 0.3;

interface Choice { choice?: string; confidence?: number; probabilities?: Record<string, number> }

function toTone(a: Choice | undefined): Tone {
  const tone = TONES.find((t) => t === a?.choice);
  if (!tone || !(a!.confidence! >= SURE)) return 'warm';
  // Sounding happy about bad news is the worst mistake, so a real chance of it is enough.
  return tone === 'cheerful' && (a!.probabilities?.gentle ?? 0) >= 0.25 ? 'gentle' : tone;
}

const toFollowup = (p: number): Followup => (p >= YES ? 'yes' : p <= NO ? 'no' : 'ask');

/** Asks Sarvam Prism, for each item, whether to follow up, how soon, and how the reminder should sound. */
export async function decide(cfg: SarvamConfig, note: string, items: string[]): Promise<{ followup: Followup; urgency: Urgency; tone: Tone }[]> {
  if (!items.length) return [];
  const questions = Object.fromEntries(
    items.flatMap((item, i) => [
      [`follow_${i}`, {
        type: 'noul',
        instructions: `A caring friend or relative took this note after a call. Should they check back about this: "${item}"?`,
        criteria: {
          true: 'Something is unresolved, upcoming, worrying or important to the person, so asking later would show care',
          false: 'It is finished, trivial, or there is nothing to ask about later',
        },
      }],
      [`urgency_${i}`, { type: 'score', instructions: `How soon should they check back about this: "${item}"?`, criteria: URGENCY }],
      [`tone_${i}`, { type: 'choice', instructions: `How does the person in this note feel, or likely feel, about this: "${item}"?`, criteria: TONE }],
    ]),
  );
  const res = await sarvam(cfg, 'POST', '/v2/systemone', { model: 'sarvam-prism', state: { note }, questions });
  const { answers } = await res.json<{ answers?: Record<string, { noul?: number; score?: number } & Choice> }>();
  return items.map((_, i) => {
    const p = answers?.[`follow_${i}`]?.noul;
    const s = answers?.[`urgency_${i}`]?.score;
    if (typeof p !== 'number' || typeof s !== 'number') throw new SarvamError('bad_output', 200);
    return { followup: toFollowup(p), urgency: Math.min(3, Math.max(0, Math.round(s))) as Urgency, tone: toTone(answers?.[`tone_${i}`]) };
  });
}
