import React, { useEffect, useState } from 'react';
import { FileItem } from '../stores/useFileStore';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useI18n } from '../services/i18n';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Check,
  Tv,
  Image as ImageIcon,
  Video as VideoIcon,
  Music,
  Folder,
  Calendar,
  HardDrive,
} from 'lucide-react';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mkv', '.avi', '.mov', '.m4v']);

export type MediaCategory = 'image' | 'video' | 'audio';

export function getMediaCategory(file: FileItem): MediaCategory {
  const ext = (file.extension || '').toLowerCase();
  if (file.isImage || IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (file.isVideo || VIDEO_EXTENSIONS.has(ext)) return 'video';
  return 'audio';
}

export function getFileUrl(filePath: string): string {
  return `/uploads/${filePath.split('/').map(encodeURIComponent).join('/')}`;
}

export function getExtensionLabel(file: FileItem): string {
  const ext = (file.extension || '').replace(/^\./, '').toUpperCase();
  if (ext) return ext;
  const dotIdx = file.name.lastIndexOf('.');
  return dotIdx > 0 ? file.name.slice(dotIdx + 1).toUpperCase() : 'FILE';
}

interface FilePreviewModalProps {
  file: FileItem | null;
  files: FileItem[];
  onSelectFile: (file: FileItem) => void;
  onClose: () => void;
  onAddToPlaylist: (file: FileItem) => void;
  onAddToSwitcher: (file: FileItem) => Promise<void> | void;
  addedSlidePath?: string | null;
}

export default function FilePreviewModal({
  file,
  files,
  onSelectFile,
  onClose,
  onAddToPlaylist,
  onAddToSwitcher,
  addedSlidePath,
}: FilePreviewModalProps) {
  const { t, lang } = useI18n();
  const l = (en: string, th: string) => (lang === 'th' ? th : en);

  const [addedPlaylistPath, setAddedPlaylistPath] = useState<string | null>(null);

  const currentIndex = file ? files.findIndex((f) => f.path === file.path) : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < files.length - 1;

  // Pause global player when auditioning an audio or video file to avoid double playback
  useEffect(() => {
    if (!file) return;
    const cat = getMediaCategory(file);
    if (cat === 'audio' || cat === 'video') {
      const player = usePlayerStore.getState();
      if (player.isPlaying) {
        player.pause();
      }
    }
  }, [file]);

  useEffect(() => {
    if (!file) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'ArrowLeft' && hasPrev) {
        e.preventDefault();
        onSelectFile(files[currentIndex - 1]);
      } else if (e.key === 'ArrowRight' && hasNext) {
        e.preventDefault();
        onSelectFile(files[currentIndex + 1]);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [file, files, currentIndex, hasPrev, hasNext, onSelectFile, onClose]);

  if (!file) return null;

  const category = getMediaCategory(file);
  const fileUrl = getFileUrl(file.path);
  const extLabel = getExtensionLabel(file);
  const isSlideAdded = addedSlidePath === file.path;
  const isPlaylistAdded = addedPlaylistPath === file.path;

  const handleAddPlaylistClick = () => {
    onAddToPlaylist(file);
    setAddedPlaylistPath(file.path);
    setTimeout(() => {
      setAddedPlaylistPath((prev) => (prev === file.path ? null : prev));
    }, 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={file.name}
    >
      {/* Floating Previous Button (Desktop) */}
      {files.length > 1 && (
        <button
          type="button"
          disabled={!hasPrev}
          onClick={(e) => {
            e.stopPropagation();
            if (hasPrev) onSelectFile(files[currentIndex - 1]);
          }}
          className={`hidden md:flex fixed left-4 lg:left-6 top-1/2 -translate-y-1/2 z-50 w-11 h-11 rounded-2xl border items-center justify-center transition ${
            hasPrev
              ? 'bg-dark-800/90 hover:bg-dark-700 border-dark-500 text-white shadow-xl hover:scale-105 active:scale-95 cursor-pointer'
              : 'bg-dark-900/40 border-dark-700/40 text-dark-500 cursor-not-allowed opacity-40'
          }`}
          title={l('Previous file (←)', 'ไฟล์ก่อนหน้า (←)')}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      )}

      {/* Floating Next Button (Desktop) */}
      {files.length > 1 && (
        <button
          type="button"
          disabled={!hasNext}
          onClick={(e) => {
            e.stopPropagation();
            if (hasNext) onSelectFile(files[currentIndex + 1]);
          }}
          className={`hidden md:flex fixed right-4 lg:right-6 top-1/2 -translate-y-1/2 z-50 w-11 h-11 rounded-2xl border items-center justify-center transition ${
            hasNext
              ? 'bg-dark-800/90 hover:bg-dark-700 border-dark-500 text-white shadow-xl hover:scale-105 active:scale-95 cursor-pointer'
              : 'bg-dark-900/40 border-dark-700/40 text-dark-500 cursor-not-allowed opacity-40'
          }`}
          title={l('Next file (→)', 'ไฟล์ถัดไป (→)')}
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      )}

      {/* Modal Container */}
      <div
        className="bg-dark-800 border border-dark-500/90 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className="px-4 py-3 border-b border-dark-600/80 flex items-center justify-between gap-3 bg-dark-800/95 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                category === 'image'
                  ? 'bg-pink-500/15 text-pink-400 border-pink-500/30'
                  : category === 'video'
                    ? 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30'
                    : 'bg-accent/15 text-accent border-accent/30'
              }`}
            >
              {category === 'image' ? (
                <ImageIcon className="w-4 h-4" />
              ) : category === 'video' ? (
                <VideoIcon className="w-4 h-4" />
              ) : (
                <Music className="w-4 h-4" />
              )}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white truncate" title={file.name}>
                  {file.name}
                </h3>
                <span
                  className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                    category === 'image'
                      ? 'bg-pink-500/15 text-pink-300 border-pink-500/30'
                      : category === 'video'
                        ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                        : 'bg-accent/15 text-accent-light border-accent/30'
                  }`}
                >
                  {extLabel}
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-muted font-mono mt-0.5 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <HardDrive className="w-3 h-3" />
                  {file.sizeFormatted}
                </span>
                {file.folder && (
                  <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                    <Folder className="w-3 h-3 text-yellow-400/80" />
                    /{file.folder}
                  </span>
                )}
                {file.modifiedAt && (
                  <span className="hidden sm:inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {new Date(file.modifiedAt).toLocaleDateString()}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Primary Actions + Close */}
          <div className="flex items-center gap-1.5 shrink-0">
            {category === 'image' ? (
              <button
                type="button"
                onClick={() => onAddToSwitcher(file)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 cursor-pointer ${
                  isSlideAdded
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                    : 'bg-pink-500/20 hover:bg-pink-500/30 border-pink-500/40 text-pink-200'
                }`}
              >
                {isSlideAdded ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Tv className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isSlideAdded
                    ? t('switcher_added_to_studio')
                    : t('btn_add_to_switcher')}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleAddPlaylistClick}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 cursor-pointer ${
                  isPlaylistAdded
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                    : 'bg-accent/20 hover:bg-accent/30 border-accent/40 text-accent-light'
                }`}
              >
                {isPlaylistAdded ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isPlaylistAdded
                    ? l('Added to Playlist', 'เพิ่มลงเพลย์ลิสต์แล้ว')
                    : l('Add to Playlist', 'เพิ่มลงเพลย์ลิสต์')}
                </span>
              </button>
            )}

            <a
              href={fileUrl}
              download={file.name}
              className="px-2.5 py-1.5 rounded-xl bg-dark-700 hover:bg-sky-500/20 border border-dark-500/70 hover:border-sky-500/40 text-gray-200 hover:text-sky-300 text-xs font-semibold flex items-center gap-1.5 transition active:scale-95"
              title={t('btn_download_file') || 'Download'}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{l('Download', 'ดาวน์โหลด')}</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-dark-700/70 hover:bg-dark-600 text-muted hover:text-white transition cursor-pointer"
              title={l('Close (Esc)', 'ปิด (Esc)')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div
          className="relative flex-1 min-h-[260px] flex items-center justify-center overflow-auto p-4 sm:p-6 bg-dark-950"
          style={
            category === 'image'
              ? {
                  backgroundColor: '#0b0d14',
                  backgroundImage:
                    'linear-gradient(45deg, #151926 25%, transparent 25%), linear-gradient(-45deg, #151926 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #151926 75%), linear-gradient(-45deg, transparent 75%, #151926 75%)',
                  backgroundSize: '20px 20px',
                  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
                }
              : undefined
          }
        >
          {category === 'image' && (
            <img
              key={file.path}
              src={fileUrl}
              alt={file.name}
              className="max-w-full max-h-[64vh] object-contain rounded-lg shadow-2xl select-none"
            />
          )}

          {category === 'video' && (
            <video
              key={file.path}
              src={fileUrl}
              controls
              autoPlay
              playsInline
              className="max-w-full max-h-[64vh] w-full rounded-xl bg-black shadow-2xl outline-none"
            />
          )}

          {category === 'audio' && (
            <div className="w-full max-w-lg flex flex-col items-center gap-5 py-8 px-6 rounded-2xl bg-gradient-to-b from-dark-800/90 to-dark-900/95 border border-dark-600/70 shadow-2xl">
              <div className="relative flex items-center justify-center">
                <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-accent/30 via-indigo-500/20 to-cyan-500/20 border border-accent/40 flex items-center justify-center shadow-lg shadow-accent/20">
                  <Music className="w-11 h-11 text-accent-light" />
                </div>
                <span className="absolute -bottom-2 px-2 py-0.5 rounded-full bg-dark-950 border border-accent/40 text-[10px] font-mono font-bold text-accent-light">
                  {extLabel}
                </span>
              </div>

              <div className="text-center max-w-full px-2">
                <p className="text-sm sm:text-base font-bold text-white break-words line-clamp-2">
                  {file.name}
                </p>
                <p className="text-xs text-muted mt-1">
                  {l('Quick audio audition', 'ทดลองฟังเสียง')} · {file.sizeFormatted}
                </p>
              </div>

              <audio
                key={file.path}
                src={fileUrl}
                controls
                autoPlay
                className="w-full rounded-xl"
              />
            </div>
          )}
        </div>

        {/* Footer Navigation Bar */}
        <div className="px-4 py-2.5 border-t border-dark-600/80 bg-dark-900/90 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => hasPrev && onSelectFile(files[currentIndex - 1])}
              className={`px-2.5 py-1 rounded-lg border flex items-center gap-1 transition ${
                hasPrev
                  ? 'bg-dark-800 hover:bg-dark-700 border-dark-500 text-gray-200 cursor-pointer'
                  : 'bg-dark-900 border-dark-700/50 text-dark-500 cursor-not-allowed opacity-50'
              }`}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>{l('Prev', 'ก่อนหน้า')}</span>
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => hasNext && onSelectFile(files[currentIndex + 1])}
              className={`px-2.5 py-1 rounded-lg border flex items-center gap-1 transition ${
                hasNext
                  ? 'bg-dark-800 hover:bg-dark-700 border-dark-500 text-gray-200 cursor-pointer'
                  : 'bg-dark-900 border-dark-700/50 text-dark-500 cursor-not-allowed opacity-50'
              }`}
            >
              <span>{l('Next', 'ถัดไป')}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono text-muted">
            {currentIndex >= 0 && (
              <span>
                {currentIndex + 1} / {files.length}
              </span>
            )}
            <span className="hidden sm:inline text-dark-500">•</span>
            <span className="hidden sm:inline">
              {l('← / → Navigate · Esc Close', '← / → เลื่อนดู · Esc ปิด')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
