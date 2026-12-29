// Team L: Rider awaz mein pata. Browser ki muft speechSynthesis, koi paid API nahi.
// Pata sirf tab bolta hai jab assignment unlocked ho (button wahi lagta hai),
// taake accept se pehle pata leak na ho.
export type RiderSpeechLanguage = 'en' | 'ur';

export interface RiderSpeechInput {
  address?: string | null;
  customerName?: string | null;
  codDuePkr?: number | null;
  language: RiderSpeechLanguage;
}

export function buildRiderSpeechText(input: RiderSpeechInput): string {
  const address = String(input.address || '').trim();
  if (!address) return '';
  const name = String(input.customerName || '').trim();
  const due = Number(input.codDuePkr || 0);
  if (input.language === 'ur') {
    const parts = [`پتہ: ${address}`];
    if (name) parts.push(`گاہک: ${name}`);
    if (due > 0) parts.push(`نقد باقی رقم: ${Math.round(due)} روپے`);
    else parts.push('کوئی نقد رقم باقی نہیں');
    return parts.join('۔ ');
  }
  const parts = [`Address: ${address}`];
  if (name) parts.push(`Customer: ${name}`);
  if (due > 0) parts.push(`Cash to collect: ${Math.round(due)} rupees`);
  else parts.push('No cash to collect');
  return parts.join('. ');
}

interface SpeechSynthLike {
  cancel: () => void;
  speak: (utterance: unknown) => void;
  getVoices?: () => Array<{lang?: string}>;
}

// Returns false when speech is unavailable or there is nothing to say,
// so the caller can stay silent instead of claiming it spoke.
export function speakRiderAddress(
  input: RiderSpeechInput,
  synth?: SpeechSynthLike | null,
  makeUtterance?: (text: string) => {lang: string; rate: number; voice?: unknown},
): boolean {
  const text = buildRiderSpeechText(input);
  if (!text) return false;
  const engine =
    synth ??
    (typeof window !== 'undefined' && 'speechSynthesis' in window
      ? (window.speechSynthesis as unknown as SpeechSynthLike)
      : null);
  if (!engine) return false;
  const create =
    makeUtterance ??
    ((t: string) => new SpeechSynthesisUtterance(t) as unknown as {lang: string; rate: number; voice?: unknown});
  const utterance = create(text);
  utterance.lang = input.language === 'ur' ? 'ur-PK' : 'en-PK';
  utterance.rate = 0.95;
  try {
    const voices = engine.getVoices?.() || [];
    const prefix = input.language === 'ur' ? 'ur' : 'en';
    const voice = voices.find((v) => String(v.lang || '').toLowerCase().startsWith(prefix));
    if (voice) utterance.voice = voice;
  } catch {
    // Voice list na mile to browser apni default awaz chune ga.
  }
  engine.cancel();
  engine.speak(utterance);
  return true;
}
