import { useState } from 'react';
import { Layers, Plus, Check, Pencil, Trash2 } from 'lucide-react';
import { useI18n } from '../../services/i18n';
import { useSwitcherStore } from '../../stores/useSwitcherStore';

export default function SwitcherScenesPanel() {
  const { t } = useI18n();

  const scenes = useSwitcherStore((s) => s.scenes);
  const programSceneId = useSwitcherStore((s) => s.programSceneId);
  const previewSceneId = useSwitcherStore((s) => s.previewSceneId);
  const studioMode = useSwitcherStore((s) => s.studioMode);
  const selectPreviewScene = useSwitcherStore((s) => s.selectPreviewScene);
  const selectProgramScene = useSwitcherStore((s) => s.selectProgramScene);
  const createScene = useSwitcherStore((s) => s.createScene);
  const renameScene = useSwitcherStore((s) => s.renameScene);
  const deleteScene = useSwitcherStore((s) => s.deleteScene);

  const [newSceneName, setNewSceneName] = useState('');
  const [showNewSceneInput, setShowNewSceneInput] = useState(false);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editingSceneName, setEditingSceneName] = useState('');

  const handleCreateScene = () => {
    if (!newSceneName.trim()) return;
    createScene(newSceneName);
    setNewSceneName('');
    setShowNewSceneInput(false);
  };

  const handleCommitRename = () => {
    if (editingSceneId && editingSceneName.trim()) {
      renameScene(editingSceneId, editingSceneName);
    }
    setEditingSceneId(null);
    setEditingSceneName('');
  };

  return (
    <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-accent-light" />
          {t('switcher_scenes')}
        </span>
        <button
          onClick={() => setShowNewSceneInput((v) => !v)}
          className="p-1 rounded-lg bg-dark-700 hover:bg-dark-600 text-gray-200 transition"
          title={t('switcher_add_scene')}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {showNewSceneInput && (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={newSceneName}
            onChange={(e) => setNewSceneName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreateScene()}
            placeholder={t('switcher_scene_name_placeholder')}
            className="flex-1 bg-dark-900 border border-dark-500 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-accent"
            autoFocus
          />
          <button
            onClick={handleCreateScene}
            className="p-1.5 rounded-lg bg-accent text-white hover:bg-accent-light"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-col gap-1.5 overflow-y-auto flex-1 pr-0.5">
        {scenes.map((scene) => {
          const isProg = scene.id === programSceneId;
          const isPrev = studioMode && scene.id === previewSceneId;

          return (
            <div
              key={scene.id}
              onClick={() => selectPreviewScene(scene.id)}
              onDoubleClick={() => selectProgramScene(scene.id)}
              className={`group rounded-xl px-2.5 py-2 border cursor-pointer transition flex items-center justify-between gap-2 ${
                isProg
                  ? 'bg-rose-500/15 border-rose-500/50 text-white'
                  : isPrev
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-white'
                  : 'bg-dark-900/60 border-dark-600/60 text-gray-300 hover:bg-dark-700/60'
              }`}
            >
              {editingSceneId === scene.id ? (
                <div className="flex items-center gap-1 flex-1" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="text"
                    value={editingSceneName}
                    onChange={(e) => setEditingSceneName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleCommitRename()}
                    className="flex-1 bg-dark-950 border border-accent rounded px-1.5 py-0.5 text-xs text-white focus:outline-none"
                    autoFocus
                  />
                  <button onClick={handleCommitRename} className="text-emerald-400">
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold truncate">{scene.name}</span>
                    {isProg && (
                      <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500 text-white shrink-0">
                        PGM
                      </span>
                    )}
                    {isPrev && (
                      <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500 text-dark-950 shrink-0">
                        PRV
                      </span>
                    )}
                  </div>
                  <div
                    className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => {
                        setEditingSceneId(scene.id);
                        setEditingSceneName(scene.name);
                      }}
                      className="p-1 rounded hover:bg-dark-600 text-muted hover:text-white"
                      title="Rename"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    {scenes.length > 1 && (
                      <button
                        onClick={() => deleteScene(scene.id)}
                        className="p-1 rounded hover:bg-rose-500/20 text-muted hover:text-rose-400"
                        title="Delete"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
