import { Sliders, Headphones, Volume2, VolumeX } from 'lucide-react';
import { useI18n } from '../../services/i18n';
import { useSwitcherStore } from '../../stores/useSwitcherStore';

export default function SwitcherAudioMixer() {
  const { t } = useI18n();

  const audioChannels = useSwitcherStore((s) => s.audioChannels);
  const masterVolume = useSwitcherStore((s) => s.masterVolume);
  const masterMuted = useSwitcherStore((s) => s.masterMuted);
  const masterVu = useSwitcherStore((s) => s.masterVu);
  const localMonitor = useSwitcherStore((s) => s.localMonitor);
  const duckingActive = useSwitcherStore((s) => s.duckingActive);
  const setChannelVolume = useSwitcherStore((s) => s.setChannelVolume);
  const toggleChannelMute = useSwitcherStore((s) => s.toggleChannelMute);
  const toggleChannelDuck = useSwitcherStore((s) => s.toggleChannelDuck);
  const setMasterVolume = useSwitcherStore((s) => s.setMasterVolume);
  const toggleMasterMute = useSwitcherStore((s) => s.toggleMasterMute);
  const toggleLocalMonitor = useSwitcherStore((s) => s.toggleLocalMonitor);
  const toggleDucking = useSwitcherStore((s) => s.toggleDucking);

  return (
    <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-accent-light" />
          {t('switcher_audio_mixer')}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={toggleDucking}
            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition ${
              duckingActive
                ? 'bg-amber-500 text-dark-950'
                : 'bg-dark-700 text-muted hover:text-gray-200'
            }`}
            title="Duck non-mic audio channels to 25%"
          >
            DUCK
          </button>
          <button
            onClick={toggleLocalMonitor}
            className={`p-1 rounded-lg transition ${
              localMonitor
                ? 'bg-accent/25 text-accent-light'
                : 'bg-dark-700 text-muted hover:text-gray-200'
            }`}
            title={t('switcher_local_monitor')}
          >
            <Headphones className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Master Bus */}
      <div className="bg-dark-900/80 border border-dark-600/80 rounded-xl p-2 flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-white uppercase tracking-wide">
            {t('switcher_master_out')}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono text-muted">
              {Math.round(masterVolume * 100)}%
            </span>
            <button
              onClick={toggleMasterMute}
              className={`p-1 rounded-lg transition ${
                masterMuted
                  ? 'bg-rose-500/20 text-rose-400'
                  : 'bg-dark-700 text-emerald-400 hover:bg-dark-600'
              }`}
            >
              {masterMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
        {/* Master VU Bar */}
        <div className="w-full h-2 bg-dark-950 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-emerald-500 via-yellow-400 to-rose-500 transition-all duration-75"
            style={{ width: `${Math.round(masterVu * 100)}%` }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.05}
          value={masterVolume}
          onChange={(e) => setMasterVolume(Number(e.target.value))}
          className="w-full accent-indigo-500 h-1.5 cursor-pointer"
        />
      </div>

      {/* Per-Channel Strips */}
      <div className="flex flex-col gap-1.5 overflow-y-auto flex-1 pr-0.5">
        {audioChannels.length === 0 ? (
          <div className="text-[11px] text-muted text-center py-4 bg-dark-900/40 rounded-xl border border-dashed border-dark-600">
            {t('switcher_no_audio_channels')}
          </div>
        ) : (
          audioChannels.map((ch) => (
            <div
              key={ch.sourceId}
              className="bg-dark-900/60 border border-dark-600/60 rounded-xl p-2 flex flex-col gap-1"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium text-gray-200 truncate">
                  {ch.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[10px] font-mono text-muted">
                    {Math.round(ch.volume * 100)}%
                  </span>
                  <button
                    onClick={() => toggleChannelDuck(ch.sourceId)}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold transition ${
                      ch.ducked ? 'bg-amber-500/30 text-amber-300' : 'bg-dark-700 text-muted hover:text-gray-200'
                    }`}
                    title="Duck channel"
                  >
                    -12dB
                  </button>
                  <button
                    onClick={() => toggleChannelMute(ch.sourceId)}
                    className={`p-1 rounded transition ${
                      ch.muted ? 'bg-rose-500/20 text-rose-400' : 'bg-dark-700 text-gray-300 hover:text-white'
                    }`}
                  >
                    {ch.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                  </button>
                </div>
              </div>
              <div className="w-full h-1.5 bg-dark-950 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 via-yellow-400 to-rose-500 transition-all duration-75"
                  style={{ width: `${Math.round(ch.vu * 100)}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={ch.volume}
                onChange={(e) => setChannelVolume(ch.sourceId, Number(e.target.value))}
                className="w-full accent-indigo-500 h-1 cursor-pointer"
              />
            </div>
          ))
        )}
      </div>
    </div>
  );
}
