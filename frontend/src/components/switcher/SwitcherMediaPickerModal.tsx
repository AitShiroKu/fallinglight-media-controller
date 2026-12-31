import { useEffect } from 'react';
import { Film, Image as ImageIcon, X } from 'lucide-react';
import { useI18n } from '../../services/i18n';
import { useFileStore } from '../../stores/useFileStore';
import { useSwitcherStore } from '../../stores/useSwitcherStore';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v', '.ogv']);

interface SwitcherMediaPickerModalProps {
  onClose: () => void;
}

export default function SwitcherMediaPickerModal({ onClose }: SwitcherMediaPickerModalProps) {
  const { t } = useI18n();

  const files = useFileStore((s) => s.files);
  const loadFiles = useFileStore((s) => s.loadFiles);
  const addMediaSource = useSwitcherStore((s) => s.addMediaSource);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const visualMediaFiles = files.filter((f) => {
    const ext = (f.extension || '').toLowerCase();
    return f.isVideo || f.isImage || VIDEO_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext);
  });

  const handleSelectMediaFile = async (
    filePath: string,
    name: string,
    ext: string,
    isVideoFlag: boolean,
    isImageFlag?: boolean
  ) => {
    const lowerExt = (ext || '').toLowerCase();
    const isImg = Boolean(isImageFlag) || IMAGE_EXTENSIONS.has(lowerExt);
    const isVid = !isImg && (isVideoFlag || VIDEO_EXTENSIONS.has(lowerExt));
    await addMediaSource(filePath, name, isVid);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-dark-800 border border-dark-500 rounded-2xl w-full max-w-lg max-h-[75vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-dark-600 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Film className="w-4 h-4 text-accent-light" />
            {t('switcher_select_media')}
          </h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-dark-700 text-muted hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 overflow-y-auto flex-1 flex flex-col gap-1.5">
          {visualMediaFiles.length === 0 ? (
            <div className="text-center py-8 text-xs text-muted">
              {t('switcher_no_media_files')}
            </div>
          ) : (
            visualMediaFiles.map((file) => {
              const lowerExt = (file.extension || '').toLowerCase();
              const isImg = Boolean(file.isImage) || IMAGE_EXTENSIONS.has(lowerExt);
              const isVid = !isImg && (file.isVideo || VIDEO_EXTENSIONS.has(lowerExt));
              return (
                <button
                  key={file.path}
                  onClick={() =>
                    handleSelectMediaFile(file.path, file.name, file.extension, file.isVideo, file.isImage)
                  }
                  className="w-full text-left px-3 py-2.5 rounded-xl bg-dark-900/70 hover:bg-dark-700 border border-dark-600/60 flex items-center justify-between gap-2 transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isVid ? (
                      <Film className="w-4 h-4 text-sky-400 shrink-0" />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-pink-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-gray-100 truncate">
                          {file.name}
                        </span>
                        <span
                          className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                            isVid
                              ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                              : 'bg-pink-500/20 text-pink-300 border border-pink-500/30'
                          }`}
                        >
                          {isVid ? t('badge_video') : t('badge_image')}
                        </span>
                      </div>
                      <div className="text-[10px] text-muted font-mono">
                        {file.sizeFormatted} • {file.extension}
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-accent/20 text-accent-light shrink-0">
                    {t('btn_add')}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
