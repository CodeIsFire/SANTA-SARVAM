export type Lang = 'hi' | 'en';
/** 0 when you next talk, 1 this week, 2 in a day or two, 3 today */
export type Urgency = 0 | 1 | 2 | 3;
export type Followup = 'yes' | 'no' | 'ask';

export interface DraftItem {
  text: string;
  /** YYYY-MM-DD */
  eventDate: string | null;
  remind: 'before' | 'after';
  reminderLine: string;
  followup: Followup;
  urgency: Urgency;
  /** Epoch ms, or null when it only belongs in the next brief */
  remindAt: number | null;
}

export interface Draft {
  summary: string;
  items: DraftItem[];
  askNext: string[];
}
