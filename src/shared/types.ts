export type Lang = 'hi' | 'en';
/** 0 when you next talk, 1 this week, 2 in a day or two, 3 today */
export type Urgency = 0 | 1 | 2 | 3;
export type Followup = 'yes' | 'no' | 'ask';
/** How a line should sound. When notes differ, the earliest here wins, so a worry is never read out cheerfully. */
export const TONES = ['gentle', 'encouraging', 'cheerful', 'warm'] as const;
export type Tone = (typeof TONES)[number];

export interface DraftItem {
  text: string;
  /** YYYY-MM-DD */
  eventDate: string | null;
  /** HH:MM, only when the note says one */
  eventTime?: string | null;
  remind: 'before' | 'after';
  reminderLine: string;
  /** The user wrote this line, so it is never reworded */
  lineEdited?: boolean;
  followup: Followup;
  urgency: Urgency;
  tone: Tone;
  /** Epoch ms, or null when it only belongs in the next brief */
  remindAt: number | null;
}

export interface Draft {
  summary: string;
  items: DraftItem[];
  askNext: string[];
}
