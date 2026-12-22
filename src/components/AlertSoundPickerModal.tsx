import React, {useEffect, useState} from 'react';
import {BellRing, Check, Play, Volume2, VolumeX, X} from 'lucide-react';
import {
  ALERT_SOUND_PRESETS,
  getAlertSoundSettings,
  playConfiguredAlertSound,
  saveAlertSoundSettings,
  unlockSharedAlertAudio,
  type AlertSoundPresetId,
  type AlertSoundSettings,
  type StaffAlertPortal,
} from '../lib/alertSounds';

interface AlertSoundPickerModalProps {
  open: boolean;
  onClose: () => void;
  portal: StaffAlertPortal;
  title?: string;
}

const PORTAL_LABELS: Record<StaffAlertPortal, string> = {
  admin: 'Admin App',
  counter: 'Counter POS',
  waiter: 'Waiter App',
  rider: 'Rider App',
};

export const AlertSoundPickerModal: React.FC<AlertSoundPickerModalProps> = ({
  open,
  onClose,
  portal,
  title,
}) => {
  const [settings, setSettings] = useState<AlertSoundSettings>(() => getAlertSoundSettings(portal));
  const [playingId, setPlayingId] = useState<AlertSoundPresetId | null>(null);

  useEffect(() => {
    if (open) {
      setSettings(getAlertSoundSettings(portal));
    }
  }, [open, portal]);

  if (!open) return null;

  const handleSelectAndTest = (presetId: AlertSoundPresetId) => {
    unlockSharedAlertAudio();
    const updated = saveAlertSoundSettings({...settings, presetId, muted: false}, portal);
    setSettings(updated);
    setPlayingId(presetId);
    playConfiguredAlertSound({
      portal,
      presetId,
      repeat: 1,
      volume: updated.volume,
      forceUnmuted: true,
    });
    window.setTimeout(() => {
      setPlayingId((cur) => (cur === presetId ? null : cur));
    }, 900);
  };

  const handleRepeatChange = (repeat: 1 | 2 | 3) => {
    const updated = saveAlertSoundSettings({...settings, repeat}, portal);
    setSettings(updated);
  };

  const handleVolumeChange = (volume: number) => {
    const updated = saveAlertSoundSettings({...settings, volume}, portal);
    setSettings(updated);
  };

  const handleToggleMute = () => {
    const updated = saveAlertSoundSettings({...settings, muted: !settings.muted}, portal);
    setSettings(updated);
  };

  const handleFullTest = () => {
    unlockSharedAlertAudio();
    playConfiguredAlertSound({
      portal,
      presetId: settings.presetId,
      repeat: settings.repeat,
      volume: settings.volume,
      forceUnmuted: true,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Order Alert Sound Settings"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[var(--ds-surface)] border border-[var(--ds-border)] text-[var(--ds-text)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[var(--ds-border)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <BellRing className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--ds-text)] truncate">
                {title || `${PORTAL_LABELS[portal]} · Custom Order Bell`}
              </h3>
              <p className="text-[11px] text-[var(--ds-text-muted)] truncate">
                10 high-frequency multi-beep tones · Tap any tone to preview &amp; set
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sound picker"
            className="w-8 h-8 rounded-lg bg-[var(--ds-surface-2)] hover:opacity-80 flex items-center justify-center text-[var(--ds-text)] shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Volume & Repeat Controls */}
        <div className="px-4 py-3 border-b border-[var(--ds-border)] bg-[var(--ds-surface-2)]/60 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleMute}
                className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                  settings.muted
                    ? 'bg-red-500/15 border-red-500/40 text-red-600 dark:text-red-400'
                    : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {settings.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{settings.muted ? 'Muted' : 'Bell Active'}</span>
              </button>

              <div className="inline-flex items-center gap-1 bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-lg p-0.5 text-[11px]">
                <span className="px-1.5 text-[var(--ds-text-muted)] font-medium">Repeat:</span>
                {([1, 2, 3] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => handleRepeatChange(r)}
                    className={`h-6 px-2 rounded-md font-bold cursor-pointer transition ${
                      settings.repeat === r
                        ? 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                        : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                    }`}
                  >
                    {r}x
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleFullTest}
              className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Test Ring</span>
            </button>
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <span className="text-[11px] font-semibold text-[var(--ds-text-muted)] shrink-0">
              Volume ({Math.round(settings.volume * 100)}%)
            </span>
            <input
              type="range"
              min={30}
              max={100}
              step={5}
              value={Math.round(settings.volume * 100)}
              onChange={(e) => handleVolumeChange(Number(e.target.value) / 100)}
              aria-label="Alert bell volume"
              className="flex-1 accent-amber-600 cursor-pointer"
            />
          </div>
        </div>

        {/* 10 High-Frequency Multi-Beep Presets */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {ALERT_SOUND_PRESETS.map((preset, index) => {
            const selected = settings.presetId === preset.id;
            const isPlaying = playingId === preset.id;
            return (
              <div
                key={preset.id}
                className={`rounded-xl border p-3 transition flex items-center justify-between gap-2.5 ${
                  selected
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-[var(--ds-border)] bg-[var(--ds-surface)] hover:bg-[var(--ds-surface-2)]/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectAndTest(preset.id)}
                  className="flex-1 min-w-0 text-left flex items-start gap-2.5 cursor-pointer"
                >
                  <span
                    className={`w-7 h-7 rounded-lg text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
                      selected
                        ? 'bg-amber-600 text-white'
                        : 'bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)]'
                    }`}
                  >
                    {selected ? <Check className="w-3.5 h-3.5" /> : index + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-[var(--ds-text)]">{preset.name}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)]">
                        {preset.frequencyTag}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--ds-text-muted)] mt-0.5 leading-snug">
                      {preset.description}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectAndTest(preset.id)}
                  aria-label={`Play ${preset.name}`}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition ${
                    isPlaying
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] hover:opacity-80'
                  }`}
                >
                  <Play className="w-3 h-3" />
                  <span>{isPlaying ? 'Playing' : 'Play'}</span>
                </button>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[var(--ds-border)] flex items-center justify-between gap-2 shrink-0 bg-[var(--ds-surface)]">
          <span className="text-[11px] text-[var(--ds-text-muted)] truncate">
            Saved automatically on this device
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shrink-0"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
