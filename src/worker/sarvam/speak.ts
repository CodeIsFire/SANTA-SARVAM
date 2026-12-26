import type { Lang, Tone } from '../../shared/types';
import { sarvam, type SarvamConfig, SarvamError } from './client';

interface Voice { speaker: string; pace: number; temperature: number }

/** Bulbul has no setting for emotion, so each tone is a style of the same speaker, with its own speed and liveliness. */
const VOICES: Record<Lang, Record<Tone, Voice>> = {
  hi: {
    gentle: { speaker: 'simran_hi_latenight', pace: 0.95, temperature: 0.5 },
    encouraging: { speaker: 'simran_enhi_companion', pace: 1.05, temperature: 0.8 },
    cheerful: { speaker: 'simran_hi_social_excited', pace: 1, temperature: 0.7 },
    warm: { speaker: 'simran_enhi_companion', pace: 1, temperature: 0.6 },
  },
  en: {
    gentle: { speaker: 'simran_en_therapist', pace: 0.95, temperature: 0.5 },
    encouraging: { speaker: 'simran_en_conversation', pace: 1.03, temperature: 0.75 },
    cheerful: { speaker: 'simran_en_conversation', pace: 1.08, temperature: 0.9 },
    warm: { speaker: 'simran_en_conversation', pace: 1, temperature: 0.6 },
  },
};

/** Bulbul speech as MP3. */
export async function speak(cfg: SarvamConfig, text: string, lang: Lang, tone: Tone): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const res = await sarvam(cfg, 'POST', '/text-to-speech', {
      model: 'bulbul:v4-flash', text, language_code: `${lang}-IN`, ...VOICES[lang][tone], output_audio_codec: 'mp3',
    });
    const audio = (await res.json<{ audios?: string[] }>()).audios?.[0];
    if (!audio) throw new SarvamError('bad_output', 200);
    return Uint8Array.from(atob(audio), (c) => c.charCodeAt(0));
  } catch (e) {
    // The words matter more than the style.
    const styleMayBeTheProblem = e instanceof SarvamError && (e.code === 'failed' || e.code === 'bad_output');
    if (tone === 'warm' || !styleMayBeTheProblem) throw e;
    return speak(cfg, text, lang, 'warm');
  }
}
