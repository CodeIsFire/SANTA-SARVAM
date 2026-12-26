import type { Lang } from '../../shared/types';
import { sarvam, type SarvamConfig, SarvamError } from './client';

const VOICE = {
  hi: { language_code: 'hi-IN', speaker: 'shalini_enhi_companion' },
  en: { language_code: 'en-IN', speaker: 'shalini_en_companion' },
};

/** Bulbul speech as MP3. */
export async function speak(cfg: SarvamConfig, text: string, lang: Lang): Promise<Uint8Array<ArrayBuffer>> {
  const res = await sarvam(cfg, 'POST', '/text-to-speech', { model: 'bulbul:v4-flash', text, ...VOICE[lang], output_audio_codec: 'mp3' });
  const audio = (await res.json<{ audios?: string[] }>()).audios?.[0];
  if (!audio) throw new SarvamError('bad_output', 200);
  return Uint8Array.from(atob(audio), (c) => c.charCodeAt(0));
}
