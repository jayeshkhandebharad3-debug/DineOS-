import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Globe,
  Play,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  VOICE_LANGUAGE_LABELS,
  type VoiceChannel,
  type VoiceLanguage,
  type VoiceSettings,
} from '../../lib/voiceAnnouncementEngine';

export interface VoiceAlertControlsProps {
  channel: VoiceChannel;
  theme: 'dark' | 'light';
  settings: VoiceSettings;
  onUpdateSettings: (patch: Partial<VoiceSettings>) => void;
  soundUnlocked: boolean;
  onEnableSound: () => void;
  speaking: boolean;
  speechSupported: boolean;
  usedFallbackChime: boolean;
  lastAnnouncementText: string | null;
  onRepeatLast: () => void;
  onTestAnnouncement: () => void;
}

const LANGUAGES: VoiceLanguage[] = ['en', 'hi', 'mr'];

export function VoiceAlertControls({
  channel,
  theme,
  settings,
  onUpdateSettings,
  soundUnlocked,
  onEnableSound,
  speaking,
  speechSupported,
  usedFallbackChime,
  lastAnnouncementText,
  onRepeatLast,
  onTestAnnouncement,
}: VoiceAlertControlsProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);

  const isDark = theme === 'dark';
  const channelTitle = channel === 'kds' ? 'KDS Voice Settings' : 'Waiter Voice Settings';
  const volumePct = Math.round(settings.volume * 100);

  return (
    <div className="space-y-3">
      {/* Compact Touch-Friendly Action Strip */}
      <div className="flex flex-wrap items-center gap-2">
        {!soundUnlocked ? (
          <button
            type="button"
            onClick={onEnableSound}
            className={
              isDark
                ? 'inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-bold rounded-lg bg-amber-400 hover:bg-amber-300 text-[#071022] transition-colors cursor-pointer'
                : 'inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-bold rounded-lg bg-amber-500 hover:bg-amber-600 text-white transition-colors cursor-pointer'
            }
          >
            <Volume2 className="w-4 h-4 shrink-0" />
            Enable Sound
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onUpdateSettings({ enabled: !settings.enabled })}
            className={
              settings.enabled
                ? isDark
                  ? 'inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30 transition-colors cursor-pointer'
                  : 'inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer'
                : isDark
                ? 'inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-800 border border-slate-700 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer'
                : 'inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 border border-slate-200 text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer'
            }
            title={settings.enabled ? 'Disable voice announcements' : 'Enable voice announcements'}
          >
            {settings.enabled ? (
              <Volume2 className={`w-4 h-4 shrink-0 ${speaking ? 'animate-pulse' : ''}`} />
            ) : (
              <VolumeX className="w-4 h-4 shrink-0" />
            )}
            <span>
              {settings.enabled
                ? speaking
                  ? 'Announcing...'
                  : `Voice On · ${settings.language.toUpperCase()}`
                : 'Voice Muted'}
            </span>
          </button>
        )}

        {lastAnnouncementText && (
          <button
            type="button"
            onClick={onRepeatLast}
            className={
              isDark
                ? 'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-colors cursor-pointer'
                : 'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 transition-colors cursor-pointer'
            }
            title="Repeat last voice announcement"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            Repeat Last
          </button>
        )}

        <button
          type="button"
          onClick={() => setSettingsOpen((prev) => !prev)}
          aria-expanded={settingsOpen}
          className={
            isDark
              ? 'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-colors cursor-pointer'
              : 'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 transition-colors cursor-pointer'
          }
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          Voice Settings
          {settingsOpen ? (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          )}
        </button>
      </div>

      {/* Collapsible Settings Drawer */}
      {settingsOpen && (
        <div
          className={
            isDark
              ? 'rounded-xl bg-[#0F1E3A] border border-slate-700/80 p-4 space-y-4'
              : 'rounded-xl bg-white border border-slate-200 p-4 space-y-4'
          }
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3 border-slate-700/50">
            <div>
              <h3
                className={`font-display text-sm font-bold ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                {channelTitle}
              </h3>
              <p className={`text-xs mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {channel === 'kds'
                  ? 'Saved independently for Kitchen Display System alerts.'
                  : 'Saved independently for Waiter Panel calls & bill requests.'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onUpdateSettings({ enabled: !settings.enabled })}
                className={
                  settings.enabled
                    ? isDark
                      ? 'px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 text-[#071022] cursor-pointer'
                      : 'px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 text-white cursor-pointer'
                    : isDark
                    ? 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 text-slate-300 border border-slate-700 cursor-pointer'
                    : 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer'
                }
              >
                {settings.enabled ? 'Voice Enabled' : 'Voice Disabled'}
              </button>

              <button
                type="button"
                onClick={onTestAnnouncement}
                className={
                  isDark
                    ? 'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#071022] transition-colors cursor-pointer'
                    : 'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0B1933] hover:bg-[#12264A] text-white transition-colors cursor-pointer'
                }
              >
                <Play className="w-3.5 h-3.5 shrink-0" />
                Test Voice
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Language Selector */}
            <div className="space-y-1.5">
              <label
                className={`text-xs font-semibold flex items-center gap-1.5 ${
                  isDark ? 'text-slate-300' : 'text-slate-700'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                Announcement Language
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {LANGUAGES.map((lang) => {
                  const active = settings.language === lang;
                  return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => onUpdateSettings({ language: lang })}
                      className={
                        active
                          ? isDark
                            ? 'px-2 py-2 text-xs font-bold rounded-lg bg-cyan-500 text-[#071022] transition-colors cursor-pointer'
                            : 'px-2 py-2 text-xs font-bold rounded-lg bg-[#0B1933] text-white transition-colors cursor-pointer'
                          : isDark
                          ? 'px-2 py-2 text-xs font-medium rounded-lg bg-slate-800/80 text-slate-300 border border-slate-700 hover:bg-slate-700 transition-colors cursor-pointer'
                          : 'px-2 py-2 text-xs font-medium rounded-lg bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100 transition-colors cursor-pointer'
                      }
                    >
                      {lang === 'en' ? 'English' : lang === 'hi' ? 'हिन्दी' : 'मराठी'}
                    </button>
                  );
                })}
              </div>
              <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Selected: {VOICE_LANGUAGE_LABELS[settings.language]}
              </p>
            </div>

            {/* Volume Control */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`voice-vol-${channel}`}
                  className={`text-xs font-semibold flex items-center gap-1.5 ${
                    isDark ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Announcement Volume
                </label>
                <span
                  className={`font-mono text-xs font-bold tabular-nums ${
                    isDark ? 'text-cyan-300' : 'text-slate-900'
                  }`}
                >
                  {volumePct}%
                </span>
              </div>
              <input
                id={`voice-vol-${channel}`}
                type="range"
                min={10}
                max={100}
                step={5}
                value={volumePct}
                onChange={(e) => onUpdateSettings({ volume: Number(e.target.value) / 100 })}
                className="w-full h-2 rounded-lg accent-cyan-500 cursor-pointer mt-2"
              />
              <div
                className={`flex justify-between text-[11px] ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                <span>Low (10%)</span>
                <span>Loud (100%)</span>
              </div>
            </div>

            {/* Repeat Announcement Control */}
            <div className="space-y-1.5">
              <label
                className={`text-xs font-semibold flex items-center gap-1.5 ${
                  isDark ? 'text-slate-300' : 'text-slate-700'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                Repeat Announcement
              </label>
              <div className="grid grid-cols-2 gap-2">
                {([1, 2] as const).map((count) => {
                  const active = settings.repeatCount === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      onClick={() => onUpdateSettings({ repeatCount: count })}
                      className={
                        active
                          ? isDark
                            ? 'px-3 py-2 text-xs font-bold rounded-lg bg-cyan-500 text-[#071022] transition-colors cursor-pointer'
                            : 'px-3 py-2 text-xs font-bold rounded-lg bg-[#0B1933] text-white transition-colors cursor-pointer'
                          : isDark
                          ? 'px-3 py-2 text-xs font-medium rounded-lg bg-slate-800/80 text-slate-300 border border-slate-700 hover:bg-slate-700 transition-colors cursor-pointer'
                          : 'px-3 py-2 text-xs font-medium rounded-lg bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100 transition-colors cursor-pointer'
                      }
                    >
                      {count === 1 ? '1× Once' : '2× Repeat Twice'}
                    </button>
                  );
                })}
              </div>
              <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Plays sequentially without overlapping.
              </p>
            </div>
          </div>

          {(!speechSupported || usedFallbackChime) && (
            <p
              className={`text-xs rounded-lg px-3 py-2 border ${
                isDark
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              Browser speech synthesis is unavailable on this device. Sound chime fallback is active so alerts continue working reliably.
            </p>
          )}

          {lastAnnouncementText && (
            <div
              className={`text-xs rounded-lg px-3 py-2 border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                isDark
                  ? 'bg-slate-900/70 border-slate-800 text-slate-300'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <span className="truncate">
                <strong className={isDark ? 'text-cyan-300' : 'text-slate-900'}>
                  Last Announcement:
                </strong>{' '}
                {lastAnnouncementText}
              </span>
              <button
                type="button"
                onClick={onRepeatLast}
                className={`text-xs font-semibold shrink-0 underline cursor-pointer ${
                  isDark ? 'text-cyan-300 hover:text-cyan-200' : 'text-[#0B1933] hover:text-cyan-700'
                }`}
              >
                Replay
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
