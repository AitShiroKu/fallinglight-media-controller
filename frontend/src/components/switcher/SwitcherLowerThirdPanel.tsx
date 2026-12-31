import { Type } from 'lucide-react';
import { useI18n } from '../../services/i18n';
import { useSwitcherStore } from '../../stores/useSwitcherStore';

const ACCENT_COLORS = ['#6366f1', '#ec4899', '#10b981', '#f59e0b', '#0ea5e9', '#ef4444'];

export default function SwitcherLowerThirdPanel() {
  const { t } = useI18n();

  const lowerThird = useSwitcherStore((s) => s.lowerThird);
  const updateLowerThird = useSwitcherStore((s) => s.updateLowerThird);
  const scenes = useSwitcherStore((s) => s.scenes);
  const studioMode = useSwitcherStore((s) => s.studioMode);
  const previewSceneId = useSwitcherStore((s) => s.previewSceneId);
  const programSceneId = useSwitcherStore((s) => s.programSceneId);
  const updateScene = useSwitcherStore((s) => s.updateScene);

  const activeEditSceneId = studioMode ? previewSceneId : programSceneId;
  const activeEditScene = scenes.find((s) => s.id === activeEditSceneId) || scenes[0];

  return (
    <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
          <Type className="w-3.5 h-3.5 text-accent-light" />
          {t('switcher_lower_third')}
        </span>
        <button
          onClick={() => updateLowerThird({ enabled: !lowerThird.enabled })}
          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase transition ${
            lowerThird.enabled
              ? 'bg-emerald-500 text-dark-950'
              : 'bg-dark-700 text-muted hover:text-gray-200'
          }`}
        >
          {lowerThird.enabled ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <div>
          <label className="text-[10px] text-muted uppercase font-semibold block mb-1">
            {t('switcher_lt_title')}
          </label>
          <input
            type="text"
            value={lowerThird.title}
            onChange={(e) => updateLowerThird({ title: e.target.value })}
            placeholder="Announcement Title"
            className="w-full bg-dark-900 border border-dark-600 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-accent"
          />
        </div>

        <div>
          <label className="text-[10px] text-muted uppercase font-semibold block mb-1">
            {t('switcher_lt_subtitle')}
          </label>
          <input
            type="text"
            value={lowerThird.subtitle}
            onChange={(e) => updateLowerThird({ subtitle: e.target.value })}
            placeholder="Speaker name or details"
            className="w-full bg-dark-900 border border-dark-600 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-accent"
          />
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[10px] text-muted uppercase font-semibold">Accent</span>
          <div className="flex items-center gap-1.5">
            {ACCENT_COLORS.map((color) => (
              <button
                key={color}
                onClick={() => updateLowerThird({ accentColor: color })}
                className={`w-5 h-5 rounded-full border-2 transition ${
                  lowerThird.accentColor === color ? 'border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </div>

        {activeEditScene && (
          <label className="flex items-center justify-between bg-dark-900/60 border border-dark-600/60 rounded-xl px-2.5 py-2 mt-1 cursor-pointer">
            <span className="text-[11px] text-gray-300">
              {t('switcher_lt_scene_toggle')} ({activeEditScene.name})
            </span>
            <input
              type="checkbox"
              checked={activeEditScene.showLowerThird}
              onChange={(e) =>
                updateScene(activeEditScene.id, { showLowerThird: e.target.checked })
              }
              className="accent-indigo-500 w-3.5 h-3.5"
            />
          </label>
        )}
      </div>
    </div>
  );
}
