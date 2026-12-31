import {useState} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Grid2x2,
  Hash,
  LayoutGrid,
  MonitorOff,
  Music,
  Pause,
  Play,
  Presentation,
  SkipBack,
  SkipForward,
  Video,
  Volume1,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  ControlToolId,
  InputPayload,
  MediaCommand,
  NowPlayingState,
  SafeShortcutId,
} from '../shared/protocol';
import {triggerHaptic, triggerMechanicalClick} from '../lib/audioHaptics';
import type {CursorhSettings} from '../lib/settings';
import {GameControllerSurface} from './tools/GameControllerSurface';
import {PresentationSurface} from './tools/PresentationSurface';
import {NumpadSurface} from './tools/NumpadSurface';
import {MacroPadSurface} from './tools/MacroPadSurface';
import {CustomDeckSurface} from './tools/CustomDeckSurface';

interface ControlSurfaceProps {
  locked?: boolean;
  connected: boolean;
  settings: CursorhSettings;
  nowPlaying: NowPlayingState | null;
  onSendInput: (payload: InputPayload) => boolean;
  onReleaseAll: () => void;
}

const TOOL_TABS: Array<{
  id: ControlToolId;
  label: string;
  icon: React.ComponentType<{className?: string}>;
}> = [
  {id: 'media', label: 'Media', icon: Play},
  {id: 'gamepad', label: 'Game', icon: Gamepad2},
  {id: 'presentation', label: 'Slides', icon: Presentation},
  {id: 'numpad', label: 'Numpad', icon: Hash},
  {id: 'macros', label: 'Macros', icon: Zap},
  {id: 'deck', label: 'Deck', icon: LayoutGrid},
];

export function ControlSurface({
  locked,
  connected,
  settings,
  nowPlaying,
  onSendInput,
  onReleaseAll,
}: ControlSurfaceProps) {
  const [activeTool, setActiveTool] = useState<ControlToolId>('media');

  const feedback = (pitch = 1) => {
    triggerHaptic(settings.haptics, 10);
    triggerMechanicalClick(settings.soundFeedback, pitch);
  };

  const sendMedia = (command: MediaCommand) => {
    feedback(command === 'play_pause' ? 1.15 : 1);
    onSendInput({type: 'media', command});
  };

  const sendShortcut = (id: SafeShortcutId) => {
    feedback(1.05);
    onSendInput({type: 'shortcut', id});
  };

  const isPlaying = Boolean(nowPlaying?.playing);
  const isMuted = Boolean(nowPlaying?.muted);
  const hasThumbnail = Boolean(nowPlaying?.thumbnailDataUrl);
  const MediaIcon = nowPlaying?.kind === 'video' ? Video : Music;

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      {/* Compact single-line hardware tool switcher */}
      <div
        role="tablist"
        aria-label="Control tools"
        className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--surface-panel)]/60 px-2 sm:px-4"
      >
        <div className="max-w-5xl mx-auto flex items-center gap-1 overflow-x-auto no-scrollbar py-1.5">
          {TOOL_TABS.map(({id, label, icon: Icon}) => {
            const active = activeTool === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={locked && !active}
                onClick={() => {
                  if (active) return;
                  triggerHaptic(settings.haptics, 5);
                  setActiveTool(id);
                }}
                className={`${
                  active ? 'hw-cap-accent' : 'hw-cap text-[var(--text-secondary)]'
                } h-7 sm:h-8 px-2.5 rounded-lg text-[10px] sm:text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0`}
              >
                <Icon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                {label}
              </button>
            );
          })}
          {activeTool === 'media' && !locked && (
            <button
              type="button"
              onClick={() => setActiveTool('deck')}
              aria-label="Open Custom Hardware Deck"
              className="ml-auto hidden sm:inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] px-2 whitespace-nowrap shrink-0"
            >
              <Grid2x2 className="w-3 h-3" />
              Customize
            </button>
          )}
        </div>
      </div>

      {/* Active Tool Stage */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTool === 'media' && (
          <div className="h-full w-full overflow-y-auto flex flex-col px-4 sm:px-6 py-4 [@media(max-height:500px)]:py-2">
            <div className="w-full max-w-md sm:max-w-lg lg:max-w-4xl [@media(min-width:600px)_and_(orientation:landscape)]:max-w-4xl mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] [@media(min-width:600px)_and_(orientation:landscape)]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-5 lg:gap-8 [@media(min-width:600px)_and_(orientation:landscape)]:gap-6 [@media(max-height:500px)]:gap-4 items-center my-auto">
              {/* Clean media thumbnail / video preview frame */}
              <div className="w-full space-y-2.5 [@media(max-height:500px)]:space-y-1.5">
                <div className="hw-well w-full aspect-video [@media(max-height:500px)]:max-h-[170px] rounded-2xl overflow-hidden relative flex items-center justify-center">
                  {hasThumbnail && nowPlaying?.thumbnailDataUrl ? (
                    <>
                      <img
                        src={nowPlaying.thumbnailDataUrl}
                        alt={nowPlaying.title || 'Now playing thumbnail'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 via-black/30 to-transparent"
                      />
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-[var(--text-muted)]">
                      {isPlaying && nowPlaying?.kind !== 'audio' ? (
                        <div className="flex items-end gap-1.5 h-10" aria-hidden="true">
                          {[0, 0.3, 0.15, 0.45, 0.2].map((delay) => (
                            <span
                              key={delay}
                              className="w-1.5 h-full rounded-full bg-[#2878f0] origin-bottom animate-[eq_0.9s_ease-in-out_infinite_alternate]"
                              style={{animationDelay: `-${delay * 2}s`}}
                            />
                          ))}
                        </div>
                      ) : nowPlaying?.kind === 'audio' ? (
                        <div
                          className={`w-20 h-20 rounded-full border border-[var(--border-hairline)] flex items-center justify-center ${isPlaying ? 'animate-pulse' : ''}`}
                        >
                          <Music className="w-9 h-9" />
                        </div>
                      ) : (
                        <MediaIcon className="w-8 h-8 sm:w-9 sm:h-9 opacity-45" />
                      )}
                      <span className="text-xs px-4 text-center truncate max-w-full">
                        {nowPlaying?.title ? nowPlaying.title : 'Nothing playing'}
                      </span>
                    </div>
                  )}

                  {hasThumbnail && nowPlaying?.title && (
                    <div className="absolute inset-x-4 bottom-3 flex items-baseline justify-between gap-3">
                      <span className="text-sm font-medium text-white truncate">{nowPlaying.title}</span>
                      <span className="text-[11px] text-white/75 shrink-0">
                        {isPlaying ? 'Playing' : 'Paused'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Quiet status line when no overlay title is shown */}
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)] px-1">
                  <span className="truncate">
                    {nowPlaying?.title
                      ? hasThumbnail
                        ? nowPlaying.kind === 'video'
                          ? 'Video'
                          : 'Audio'
                        : nowPlaying.title
                      : connected
                        ? 'Ready'
                        : 'Offline'}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {nowPlaying
                      ? isMuted
                        ? 'Muted'
                        : `Vol ${Math.round(nowPlaying.volume)}%`
                      : connected
                        ? 'Connected'
                        : 'Disconnected'}
                  </span>
                </div>
              </div>

              {/* Simple hardware media & slide controls */}
              <div className="w-full space-y-3.5 sm:space-y-4 [@media(max-height:500px)]:space-y-2">
                <div className="w-full grid grid-cols-3 gap-2.5 sm:gap-3 [@media(max-height:500px)]:gap-2">
                  <button
                    type="button"
                    onClick={() => sendMedia('prev')}
                    aria-label="Previous track"
                    className="hw-cap h-14 sm:h-16 [@media(max-height:500px)]:h-11 rounded-2xl flex items-center justify-center"
                  >
                    <SkipBack className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => sendMedia('play_pause')}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className="hw-cap-accent h-14 sm:h-16 [@media(max-height:500px)]:h-11 rounded-2xl flex items-center justify-center"
                  >
                    {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 ml-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => sendMedia('next')}
                    aria-label="Next track"
                    className="hw-cap h-14 sm:h-16 [@media(max-height:500px)]:h-11 rounded-2xl flex items-center justify-center"
                  >
                    <SkipForward className="w-5 h-5" />
                  </button>
                </div>

                <div className="w-full grid grid-cols-3 gap-2.5 sm:gap-3 [@media(max-height:500px)]:gap-2">
                  <button
                    type="button"
                    onClick={() => sendMedia('vol_down')}
                    aria-label="Volume down"
                    className="hw-cap h-11 sm:h-12 [@media(max-height:500px)]:h-9 rounded-xl flex items-center justify-center text-[var(--text-secondary)]"
                  >
                    <Volume1 className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => sendMedia('mute')}
                    aria-label={isMuted ? 'Unmute' : 'Mute'}
                    className={`${isMuted ? 'hw-cap-accent' : 'hw-cap'} h-11 sm:h-12 [@media(max-height:500px)]:h-9 rounded-xl flex items-center justify-center`}
                  >
                    <VolumeX className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => sendMedia('vol_up')}
                    aria-label="Volume up"
                    className="hw-cap h-11 sm:h-12 [@media(max-height:500px)]:h-9 rounded-xl flex items-center justify-center text-[var(--text-secondary)]"
                  >
                    <Volume2 className="w-5 h-5" />
                  </button>
                </div>

                <div className="w-full pt-3.5 sm:pt-4 [@media(max-height:500px)]:pt-2 border-t border-[var(--border-hairline)] space-y-2.5 [@media(max-height:500px)]:space-y-1.5">
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3 [@media(max-height:500px)]:gap-2">
                    <button
                      type="button"
                      onClick={() => sendShortcut('slide_prev')}
                      className="hw-cap h-11 sm:h-12 [@media(max-height:500px)]:h-9 rounded-xl px-3 flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap"
                    >
                      <ChevronLeft className="w-4 h-4 shrink-0" />
                      <span className="truncate">Previous Slide</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendShortcut('slide_next')}
                      className="hw-cap h-11 sm:h-12 [@media(max-height:500px)]:h-9 rounded-xl px-3 flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap"
                    >
                      <span className="truncate">Next Slide</span>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  </div>

                  <div className="flex items-center justify-center gap-4 sm:gap-5 text-xs text-[var(--text-muted)]">
                    <button
                      type="button"
                      onClick={() => sendShortcut('present_start')}
                      className="min-h-[36px] [@media(max-height:500px)]:min-h-[28px] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                    >
                      Start Slides
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => sendShortcut('present_end')}
                      className="min-h-[36px] [@media(max-height:500px)]:min-h-[28px] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                    >
                      End
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => sendShortcut('black_screen')}
                      className="min-h-[36px] [@media(max-height:500px)]:min-h-[28px] inline-flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                    >
                      <MonitorOff className="w-3.5 h-3.5" />
                      Black
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTool === 'gamepad' && (
          <GameControllerSurface
            connected={connected}
            isActive={activeTool === 'gamepad'}
            settings={settings}
            onSendInput={onSendInput}
            onReleaseAll={onReleaseAll}
          />
        )}

        {activeTool === 'presentation' && (
          <PresentationSurface
            connected={connected}
            settings={settings}
            onSendInput={onSendInput}
          />
        )}

        {activeTool === 'numpad' && (
          <NumpadSurface
            connected={connected}
            settings={settings}
            onSendInput={onSendInput}
          />
        )}

        {activeTool === 'macros' && (
          <MacroPadSurface
            connected={connected}
            settings={settings}
            onSendInput={onSendInput}
          />
        )}

        {activeTool === 'deck' && (
          <CustomDeckSurface
            connected={connected}
            settings={settings}
            onSendInput={onSendInput}
          />
        )}
      </div>
    </div>
  );
}
