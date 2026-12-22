export type AlertSoundPresetId =
  | 'rapid_triple_high'
  | 'kitchen_urgent_5x'
  | 'counter_dual_siren'
  | 'service_bell_double'
  | 'pos_scanner_chirp_4x'
  | 'rider_dispatch_6x'
  | 'loud_kitchen_buzzer'
  | 'rising_fanfare_high'
  | 'pager_burst_4x'
  | 'max_attention_trill';

export type StaffAlertPortal = 'admin' | 'counter' | 'waiter' | 'rider';

export interface AlertToneStep {
  freq: number;
  offsetSec: number;
  durationSec: number;
  wave: OscillatorType;
  harmonicFreq?: number;
  gainScale?: number;
}

export interface AlertSoundPreset {
  id: AlertSoundPresetId;
  name: string;
  urduName: string;
  description: string;
  frequencyTag: string;
  beepCount: number;
  steps: AlertToneStep[];
}

export interface AlertSoundSettings {
  presetId: AlertSoundPresetId;
  repeat: 1 | 2 | 3;
  volume: number; // 0.3 to 1.0
  muted?: boolean;
}

export const ALERT_SOUND_PRESETS: AlertSoundPreset[] = [
  {
    id: 'rapid_triple_high',
    name: 'High-Freq Triple Beep',
    urduName: 'تیز 3 بیپ الرٹ',
    description: 'Loud sharp 3-beep alert engineered for busy kitchens & counters',
    frequencyTag: '2400–2900 Hz · 3x',
    beepCount: 3,
    steps: [
      {freq: 2400, offsetSec: 0.0, durationSec: 0.13, wave: 'square', harmonicFreq: 3600},
      {freq: 2700, offsetSec: 0.17, durationSec: 0.13, wave: 'square', harmonicFreq: 4050},
      {freq: 2950, offsetSec: 0.34, durationSec: 0.22, wave: 'square', harmonicFreq: 4400},
    ],
  },
  {
    id: 'kitchen_urgent_5x',
    name: 'Kitchen Urgent 5-Beep',
    urduName: 'کچن ارجنٹ 5 بیپ',
    description: 'Five crisp high-frequency pulses that cut through kitchen noise',
    frequencyTag: '2550 Hz · 5x',
    beepCount: 5,
    steps: [
      {freq: 2550, offsetSec: 0.0, durationSec: 0.09, wave: 'sawtooth', harmonicFreq: 3400},
      {freq: 2550, offsetSec: 0.13, durationSec: 0.09, wave: 'sawtooth', harmonicFreq: 3400},
      {freq: 2550, offsetSec: 0.26, durationSec: 0.09, wave: 'sawtooth', harmonicFreq: 3400},
      {freq: 2850, offsetSec: 0.39, durationSec: 0.09, wave: 'sawtooth', harmonicFreq: 3800},
      {freq: 3100, offsetSec: 0.52, durationSec: 0.18, wave: 'square', harmonicFreq: 4100},
    ],
  },
  {
    id: 'counter_dual_siren',
    name: 'Counter Dual Siren',
    urduName: 'کاؤنٹر ڈوئل سائرن',
    description: 'Alternating dual-pitch attention alarm for instant new-order notice',
    frequencyTag: '1950 / 2850 Hz · 4x',
    beepCount: 4,
    steps: [
      {freq: 1950, offsetSec: 0.0, durationSec: 0.14, wave: 'square'},
      {freq: 2850, offsetSec: 0.16, durationSec: 0.14, wave: 'square'},
      {freq: 1950, offsetSec: 0.32, durationSec: 0.14, wave: 'square'},
      {freq: 2850, offsetSec: 0.48, durationSec: 0.24, wave: 'square'},
    ],
  },
  {
    id: 'service_bell_double',
    name: 'Service Desk Double Bell',
    urduName: 'سروس کاؤنٹر ڈبل گھنٹی',
    description: 'Bright metallic double desk bell with high harmonic clarity',
    frequencyTag: '1880 / 3760 Hz · 2x',
    beepCount: 2,
    steps: [
      {freq: 1880, offsetSec: 0.0, durationSec: 0.28, wave: 'triangle', harmonicFreq: 3760, gainScale: 1.15},
      {freq: 2120, offsetSec: 0.3, durationSec: 0.42, wave: 'triangle', harmonicFreq: 4240, gainScale: 1.15},
    ],
  },
  {
    id: 'pos_scanner_chirp_4x',
    name: 'POS Multi-Chirp 4x',
    urduName: 'پی او ایس 4 چرپ بیپ',
    description: 'Fast supermarket-grade 4-chirp high-pitched order trigger',
    frequencyTag: '2650–3300 Hz · 4x',
    beepCount: 4,
    steps: [
      {freq: 2650, offsetSec: 0.0, durationSec: 0.08, wave: 'square'},
      {freq: 3150, offsetSec: 0.11, durationSec: 0.08, wave: 'square'},
      {freq: 2650, offsetSec: 0.22, durationSec: 0.08, wave: 'square'},
      {freq: 3300, offsetSec: 0.33, durationSec: 0.19, wave: 'square'},
    ],
  },
  {
    id: 'rider_dispatch_6x',
    name: 'Rider Dispatch 6-Pulse',
    urduName: 'رائڈر ڈسپیچ 6 بیپ',
    description: 'Outdoor & traffic-ready 6-pulse alert for delivery riders',
    frequencyTag: '2200–3050 Hz · 6x',
    beepCount: 6,
    steps: [
      {freq: 2200, offsetSec: 0.0, durationSec: 0.08, wave: 'square'},
      {freq: 2700, offsetSec: 0.11, durationSec: 0.08, wave: 'square'},
      {freq: 3050, offsetSec: 0.22, durationSec: 0.11, wave: 'square'},
      {freq: 2200, offsetSec: 0.38, durationSec: 0.08, wave: 'square'},
      {freq: 2700, offsetSec: 0.49, durationSec: 0.08, wave: 'square'},
      {freq: 3050, offsetSec: 0.6, durationSec: 0.18, wave: 'square'},
    ],
  },
  {
    id: 'loud_kitchen_buzzer',
    name: 'Loud Kitchen Buzzer',
    urduName: 'لاؤڈ کچن بزر',
    description: 'Piercing triple sawtooth buzzer for tandoor & grill stations',
    frequencyTag: '1650 / 2475 Hz · 3x',
    beepCount: 3,
    steps: [
      {freq: 1650, offsetSec: 0.0, durationSec: 0.18, wave: 'sawtooth', harmonicFreq: 2475},
      {freq: 1650, offsetSec: 0.24, durationSec: 0.18, wave: 'sawtooth', harmonicFreq: 2475},
      {freq: 1850, offsetSec: 0.48, durationSec: 0.28, wave: 'sawtooth', harmonicFreq: 2775},
    ],
  },
  {
    id: 'rising_fanfare_high',
    name: 'High-Pitch Rising Alert',
    urduName: 'ہائی پچ رائزنگ الرٹ',
    description: 'Four ascending high-clarity notes repeated in a crisp burst',
    frequencyTag: '1760→3136 Hz · 4x',
    beepCount: 4,
    steps: [
      {freq: 1760, offsetSec: 0.0, durationSec: 0.1, wave: 'square'},
      {freq: 2217, offsetSec: 0.12, durationSec: 0.1, wave: 'square'},
      {freq: 2637, offsetSec: 0.24, durationSec: 0.1, wave: 'square'},
      {freq: 3136, offsetSec: 0.36, durationSec: 0.24, wave: 'square', harmonicFreq: 4186},
    ],
  },
  {
    id: 'pager_burst_4x',
    name: 'Restaurant Pager Burst',
    urduName: 'ریسٹورنٹ پیجر برسٹ',
    description: 'Classic high-frequency 4-beep restaurant pager notification',
    frequencyTag: '2850 Hz · 4x',
    beepCount: 4,
    steps: [
      {freq: 2850, offsetSec: 0.0, durationSec: 0.075, wave: 'square'},
      {freq: 2850, offsetSec: 0.11, durationSec: 0.075, wave: 'square'},
      {freq: 2850, offsetSec: 0.22, durationSec: 0.075, wave: 'square'},
      {freq: 2850, offsetSec: 0.33, durationSec: 0.2, wave: 'square'},
    ],
  },
  {
    id: 'max_attention_trill',
    name: 'Max-Attention Double Trill',
    urduName: 'میکس اٹینشن ڈبل ٹرل',
    description: 'Ultra-high-visibility alternating 8-step trill for peak rush hours',
    frequencyTag: '2300↔3200 Hz · 8x',
    beepCount: 8,
    steps: [
      {freq: 2300, offsetSec: 0.0, durationSec: 0.06, wave: 'square'},
      {freq: 3200, offsetSec: 0.07, durationSec: 0.06, wave: 'square'},
      {freq: 2300, offsetSec: 0.14, durationSec: 0.06, wave: 'square'},
      {freq: 3200, offsetSec: 0.21, durationSec: 0.08, wave: 'square'},
      {freq: 2300, offsetSec: 0.36, durationSec: 0.06, wave: 'square'},
      {freq: 3200, offsetSec: 0.43, durationSec: 0.06, wave: 'square'},
      {freq: 2300, offsetSec: 0.5, durationSec: 0.06, wave: 'square'},
      {freq: 3200, offsetSec: 0.57, durationSec: 0.18, wave: 'square'},
    ],
  },
];

const DEFAULT_SETTINGS_BY_PORTAL: Record<StaffAlertPortal, AlertSoundSettings> = {
  admin: {presetId: 'rapid_triple_high', repeat: 2, volume: 0.85, muted: false},
  counter: {presetId: 'kitchen_urgent_5x', repeat: 2, volume: 0.9, muted: false},
  waiter: {presetId: 'service_bell_double', repeat: 2, volume: 0.85, muted: false},
  rider: {presetId: 'rider_dispatch_6x', repeat: 2, volume: 0.95, muted: false},
};

function storageKeyForPortal(portal: StaffAlertPortal): string {
  return `dera_alert_sound_settings_v2_${portal}`;
}

export function getAlertSoundPresetById(id: string | undefined | null): AlertSoundPreset {
  return ALERT_SOUND_PRESETS.find((p) => p.id === id) || ALERT_SOUND_PRESETS[0];
}

export function getAlertSoundSettings(portal: StaffAlertPortal = 'admin'): AlertSoundSettings {
  const fallback = DEFAULT_SETTINGS_BY_PORTAL[portal] || DEFAULT_SETTINGS_BY_PORTAL.admin;
  if (typeof window === 'undefined') return {...fallback};
  try {
    const raw = window.localStorage.getItem(storageKeyForPortal(portal));
    if (!raw) return {...fallback};
    const parsed = JSON.parse(raw) as Partial<AlertSoundSettings>;
    const validPreset = ALERT_SOUND_PRESETS.some((p) => p.id === parsed.presetId)
      ? (parsed.presetId as AlertSoundPresetId)
      : fallback.presetId;
    const repeat = parsed.repeat === 1 || parsed.repeat === 2 || parsed.repeat === 3 ? parsed.repeat : fallback.repeat;
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.min(1, Math.max(0.25, parsed.volume))
        : fallback.volume;
    return {
      presetId: validPreset,
      repeat,
      volume,
      muted: Boolean(parsed.muted),
    };
  } catch {
    return {...fallback};
  }
}

export function saveAlertSoundSettings(
  settings: Partial<AlertSoundSettings>,
  portal: StaffAlertPortal = 'admin',
): AlertSoundSettings {
  const current = getAlertSoundSettings(portal);
  const next: AlertSoundSettings = {
    presetId: ALERT_SOUND_PRESETS.some((p) => p.id === settings.presetId)
      ? (settings.presetId as AlertSoundPresetId)
      : current.presetId,
    repeat:
      settings.repeat === 1 || settings.repeat === 2 || settings.repeat === 3
        ? settings.repeat
        : current.repeat,
    volume:
      typeof settings.volume === 'number' && Number.isFinite(settings.volume)
        ? Math.min(1, Math.max(0.25, settings.volume))
        : current.volume,
    muted: typeof settings.muted === 'boolean' ? settings.muted : current.muted,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKeyForPortal(portal), JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('dera-alert-sound-updated', {detail: {portal, settings: next}}));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

let sharedAudioCtx: AudioContext | null = null;

function getOrCreateAudioContext(externalCtx?: AudioContext | null): AudioContext | null {
  if (externalCtx) return externalCtx;
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export function unlockSharedAlertAudio(): boolean {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export interface PlayAlertSoundOptions {
  portal?: StaffAlertPortal;
  presetId?: AlertSoundPresetId;
  kind?: 'new_order' | 'kitchen_overdue' | 'rider_dispatch';
  repeat?: 1 | 2 | 3;
  volume?: number;
  ctx?: AudioContext | null;
  forceUnmuted?: boolean;
}

export function playConfiguredAlertSound(options: PlayAlertSoundOptions = {}): boolean {
  try {
    const portal = options.portal || 'admin';
    const stored = getAlertSoundSettings(portal);
    if (stored.muted && !options.forceUnmuted) return false;

    const ctx = getOrCreateAudioContext(options.ctx);
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const effectivePresetId =
      options.presetId ||
      (options.kind === 'kitchen_overdue' ? 'max_attention_trill' : stored.presetId);
    const preset = getAlertSoundPresetById(effectivePresetId);
    const repeatCount = options.repeat ?? stored.repeat ?? 1;
    const baseVolume = Math.min(1, Math.max(0.2, options.volume ?? stored.volume ?? 0.85));

    const maxStepEnd = preset.steps.reduce((m, s) => Math.max(m, s.offsetSec + s.durationSec), 0.5);
    const cycleGap = maxStepEnd + 0.22;
    const now = ctx.currentTime + 0.01;

    for (let rep = 0; rep < repeatCount; rep++) {
      const cycleStart = now + rep * cycleGap;
      for (const step of preset.steps) {
        const start = cycleStart + step.offsetSec;
        const end = start + step.durationSec;
        const peakGain = Math.min(0.45, baseVolume * 0.34 * (step.gainScale || 1));

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = step.wave;
        osc.frequency.setValueAtTime(step.freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peakGain, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, end);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(end + 0.01);

        if (step.harmonicFreq) {
          const osc2 = ctx.createOscillator();
          const gain2 = ctx.createGain();
          osc2.type = 'sine';
          osc2.frequency.setValueAtTime(step.harmonicFreq, start);
          gain2.gain.setValueAtTime(0.0001, start);
          gain2.gain.linearRampToValueAtTime(peakGain * 0.45, start + 0.012);
          gain2.gain.exponentialRampToValueAtTime(0.001, end);
          osc2.connect(gain2);
          gain2.connect(ctx.destination);
          osc2.start(start);
          osc2.stop(end + 0.01);
        }
      }
    }

    // Trigger tactile mobile vibration if supported
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(repeatCount >= 2 ? [180, 90, 180, 90, 220] : [180, 90, 180]);
      } catch {
        // ignore vibration restrictions
      }
    }

    return ctx.state === 'running';
  } catch {
    return false;
  }
}
