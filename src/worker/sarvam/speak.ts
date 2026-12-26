import type { Lang, Tone } from '../../shared/types';
import { sarvam, type SarvamConfig, SarvamError } from './client';

interface Voice { speaker: string; pace: number; temperature: number }

/** Each tone is a style of the same speaker, with its own speed. `temperature` matters only to Flash. */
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

/**
 * Feeling for v4 Pro. Checked by transcribing its audio on 2026-12-27: only happy, sad, angry and whisper are performed.
 * It reads any other tag out loud ("less than gentle, greater than") and does not warn, so test before adding one.
 */
const TAG: Record<Tone, string> = { gentle: '<sad> ', encouraging: '<happy> ', cheerful: '<happy> ', warm: '' };
const PRO_LIMIT = 500;
const PRO_TIMEOUT = 15_000;

async function request(cfg: SarvamConfig, body: object): Promise<Uint8Array<ArrayBuffer>> {
  const res = await sarvam(cfg, 'POST', '/text-to-speech', { ...body, output_audio_codec: 'mp3' });
  const audio = (await res.json<{ audios?: string[] }>()).audios?.[0];
  if (!audio) throw new SarvamError('bad_output', 200);
  // Built in, so a long brief stays within the processing time of a free Worker.
  return (Uint8Array as unknown as { fromBase64(s: string): Uint8Array<ArrayBuffer> }).fromBase64(audio);
}

/** Another voice or model cannot help when the account itself is refused. */
const hopeless = (e: unknown) => e instanceof SarvamError && (e.code === 'credits' || e.code === 'auth');

/** Speech as MP3: Bulbul v4 Pro for its feeling, or v4 Flash if Pro is busy, slow or not available. */
export async function speak(cfg: SarvamConfig, words: string, lang: Lang, tone: Tone): Promise<Uint8Array<ArrayBuffer>> {
  // Brackets would be taken as directions for the voice.
  const text = words.replace(/[<>[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  const { speaker, pace, temperature } = VOICES[lang][tone];
  const language_code = `${lang}-IN`;
  const acted = TAG[tone] + text;
  if (acted.length <= PRO_LIMIT) {
    const impatient: SarvamConfig = { ...cfg, fetch: (url, init) => cfg.fetch(url, { ...init, signal: AbortSignal.timeout(PRO_TIMEOUT) }) };
    try {
      return await request(impatient, { model: 'bulbul:v4-pro', text: acted, language_code, speaker, pace });
    } catch (e) {
      if (hopeless(e)) throw e;
      console.warn('bulbul pro', e instanceof SarvamError ? e.status : 'no answer');
    }
  }
  const flash = (v: Voice) => request(cfg, { model: 'bulbul:v4-flash', text, language_code, ...v });
  try {
    return await flash({ speaker, pace, temperature });
  } catch (e) {
    // The words matter more than the style.
    if (tone === 'warm' || !(e instanceof SarvamError) || (e.code !== 'failed' && e.code !== 'bad_output')) throw e;
    return flash(VOICES[lang].warm);
  }
}
