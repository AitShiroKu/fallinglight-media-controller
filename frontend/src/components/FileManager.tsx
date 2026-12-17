import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useFileStore, FileItem } from '../stores/useFileStore';
import { usePlaylistStore } from '../stores/usePlaylistStore';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useSwitcherStore } from '../stores/useSwitcherStore';
import { audioEngine } from '../services/audio-engine';
import { useI18n } from '../services/i18n';
import CreateFolderModal from './CreateFolderModal';
import MoveFileModal from './MoveFileModal';
import YouTubeDownloader from './YouTubeDownloader';
import YouTubeBrowser from './YouTubeBrowser';
import FilePreviewModal, {
  getMediaCategory,
  getFileUrl,
  getExtensionLabel,
  MediaCategory,
} from './FilePreviewModal';
import {
  Folder,
  FolderPlus,
  Upload,
  Search,
  Trash2,
  Play,
  Pause,
  Plus,
  FolderInput,
  Home,
  ChevronRight,
  ChevronDown,
  Music,
  Video as VideoIcon,
  Image as ImageIcon,
  Eye,
  Tv,
  Check,
  GripVertical,
  RefreshCw,
  X,
  Download,
  LayoutGrid,
  List,
  ArrowUpDown,
  RotateCcw,
} from 'lucide-react';

type MediaFilter = 'all' | MediaCategory;
type SortOption = 'name' | 'newest' | 'largest' | 'type';
type ViewMode = 'grid' | 'list';

const VIEW_MODE_STORAGE_KEY = 'fl_file_explorer_view';

function getInitialViewMode(): ViewMode {
  try {
    const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (saved === 'grid' || saved === 'list') return saved;
  } catch {}
  return 'grid';
}

function VideoThumbnail({
  filePath,
  alt,
  label,
  compact = false,
}: {
  filePath: string;
  alt: string;
  label?: string;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [filePath]);

  if (failed) {
    if (compact) {
      return <VideoIcon className="w-4 h-4" />;
    }
    return (
      <div className="w-full h-full bg-gradient-to-br from-indigo-950/90 via-dark-900 to-violet-950/80 flex flex-col items-center justify-center gap-1.5">
        <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 group-hover/card:scale-110 transition-transform">
          <VideoIcon className="w-5 h-5" />
        </div>
        <span className="text-[10px] font-mono uppercase tracking-wider text-indigo-300/80">
          {label}
        </span>
      </div>
    );
  }

  return (
    <img
      src={`/api/files/thumbnail?path=${encodeURIComponent(filePath)}`}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={
        compact
          ? 'w-full h-full object-cover'
          : 'w-full h-full object-cover transition-transform duration-300 group-hover/card:scale-105'
      }
    />
  );
}

interface FileManagerProps {
  onNavigateToPlayer?: () => void;
}

export default function FileManager({ onNavigateToPlayer: _onNavigateToPlayer }: FileManagerProps = {}) {
  const {
    files,
    folders,
    currentFolder,
    searchQuery,
    isLoading,
    isUploading,
    uploadProgress,
    uploadStatusText,
    draggedFilePath,
    loadFiles,
    navigateTo,
    setSearchQuery,
    deleteFolder,
    deleteFile,
    moveFile,
    uploadFiles,
    setDraggedFilePath,
  } = useFileStore();

  const addTrack = usePlaylistStore((s) => s.addTrack);
  const playFolder = usePlaylistStore((s) => s.playFolder);
  const playFile = usePlaylistStore((s) => s.playFile);
  const addMediaSource = useSwitcherStore((s) => s.addMediaSource);

  // Fine-grained selectors so currentTime ticks do not re-render the file list
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const { t, lang } = useI18n();
  const l = (en: string, th: string) => (lang === 'th' ? th : en);

  // Explorer View, Filter & Sort State
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('name');
  const [viewMode, setViewMode] = useState<ViewMode>(getInitialViewMode);

  // Modals & Transient Feedback
  const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);
  const [movingFilePath, setMovingFilePath] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [addedSlidePath, setAddedSlidePath] = useState<string | null>(null);
  const [addedPlaylistPath, setAddedPlaylistPath] = useState<string | null>(null);

  // Responsive Panels State
  const [isFoldersCollapsed, setIsFoldersCollapsed] = useState(false);
  const [isToolsOpen, setIsToolsOpen] = useState(false);

  // Drag over states
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [isDragOverDropZone, setIsDragOverDropZone] = useState(false);
  const [isWindowDragOver, setIsWindowDragOver] = useState(false);

  // Hidden file input
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  // Keep previewFile in sync if deleted externally
  useEffect(() => {
    if (previewFile && !files.some((f) => f.path === previewFile.path)) {
      setPreviewFile(null);
    }
  }, [files, previewFile]);

  const handleSetViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {}
  };

  // Filter folders: direct children of currentFolder
  const currentFolders = useMemo(() => {
    return folders.filter((f) => {
      if (!currentFolder) {
        return !f.path.includes('/');
      }
      if (f.path.startsWith(currentFolder + '/')) {
        const rest = f.path.slice(currentFolder.length + 1);
        return !rest.includes('/');
      }
      return false;
    });
  }, [folders, currentFolder]);

  // Step 1: Scope files by search query (global) or currentFolder
  const scopedFiles = useMemo(() => {
    const searchLower = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      if (searchLower) {
        return (
          f.name.toLowerCase().includes(searchLower) ||
          f.path.toLowerCase().includes(searchLower) ||
          (f.folder || '').toLowerCase().includes(searchLower)
        );
      }
      return f.folder === currentFolder;
    });
  }, [files, searchQuery, currentFolder]);

  // Live item counts per media category within current scope
  const categoryCounts = useMemo(() => {
    const counts = { all: scopedFiles.length, audio: 0, video: 0, image: 0 };
    for (const f of scopedFiles) {
      counts[getMediaCategory(f)] += 1;
    }
    return counts;
  }, [scopedFiles]);

  // Step 2: Apply media category filter + sorting
  const displayedFiles = useMemo(() => {
    const filtered =
      mediaFilter === 'all'
        ? scopedFiles
        : scopedFiles.filter((f) => getMediaCategory(f) === mediaFilter);

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'newest': {
          const timeA = Date.parse(a.modifiedAt || '') || 0;
          const timeB = Date.parse(b.modifiedAt || '') || 0;
          return timeB - timeA;
        }
        case 'largest':
          return (b.size || 0) - (a.size || 0);
        case 'type': {
          const catOrder: Record<MediaCategory, number> = { image: 0, video: 1, audio: 2 };
          const catDiff = catOrder[getMediaCategory(a)] - catOrder[getMediaCategory(b)];
          if (catDiff !== 0) return catDiff;
          const extDiff = (a.extension || '').localeCompare(b.extension || '');
          if (extDiff !== 0) return extDiff;
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        }
        case 'name':
        default:
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      }
    });
    return sorted;
  }, [scopedFiles, mediaFilter, sortBy]);

  // Breadcrumbs
  const breadcrumbSegments = currentFolder ? currentFolder.split('/') : [];

  const handleBreadcrumbClick = (index: number) => {
    if (index === -1) {
      navigateTo('');
    } else {
      const subpath = breadcrumbSegments.slice(0, index + 1).join('/');
      navigateTo(subpath);
    }
  };

  const handleDropOnFolder = async (targetFolder: string) => {
    if (!draggedFilePath) return;
    await moveFile(draggedFilePath, targetFolder);
    setDraggedFilePath(null);
    setDragOverTarget(null);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      uploadFiles(e.target.files, currentFolder);
      e.target.value = '';
    }
  };

  const handleQuickPlay = async (file: FileItem) => {
    if (getMediaCategory(file) === 'image') {
      setPreviewFile(file);
      return;
    }
    audioEngine.resumeContext();
    await playFile(file.path);
  };

  const handleAddToPlaylist = (file: FileItem) => {
    addTrack(file.path, 1, true);
    setAddedPlaylistPath(file.path);
    setTimeout(() => {
      setAddedPlaylistPath((prev) => (prev === file.path ? null : prev));
    }, 1600);
  };

  const handleAddImageToSwitcher = async (file: FileItem) => {
    const ok = await addMediaSource(file.path, file.name, false);
    if (ok) {
      setAddedSlidePath(file.path);
      setTimeout(() => {
        setAddedSlidePath((prev) => (prev === file.path ? null : prev));
      }, 2000);
    }
  };

  const handlePlayFolder = async (folderPath: string) => {
    audioEngine.resumeContext();
    await playFolder(folderPath);
  };

  const handleDeleteFile = async (filePath: string) => {
    if (confirm(`${t('confirm_delete')} (${filePath})`)) {
      await deleteFile(filePath);
    }
  };

  const handleDeleteFolder = async (folderPath: string) => {
    if (confirm(`${t('confirm_delete_folder')} (${folderPath})`)) {
      await deleteFolder(folderPath);
    }
  };

  const isTrackCurrent = (file: FileItem) => {
    if (getMediaCategory(file) === 'image' || !currentTrack) return false;
    return (
      currentTrack.title === file.name ||
      currentTrack.url.endsWith('/' + encodeURIComponent(file.name)) ||
      currentTrack.url.endsWith('/' + file.path.split('/').map(encodeURIComponent).join('/'))
    );
  };

  const filterPills: { id: MediaFilter; label: string; count: number; icon?: React.ReactNode }[] = [
    { id: 'all', label: l('All', 'ทั้งหมด'), count: categoryCounts.all },
    {
      id: 'audio',
      label: l('Audio', 'เสียง'),
      count: categoryCounts.audio,
      icon: <Music className="w-3 h-3 text-accent" />,
    },
    {
      id: 'video',
      label: l('Video', 'วิดีโอ'),
      count: categoryCounts.video,
      icon: <VideoIcon className="w-3 h-3 text-indigo-400" />,
    },
    {
      id: 'image',
      label: l('Images', 'รูปภาพ'),
      count: categoryCounts.image,
      icon: <ImageIcon className="w-3 h-3 text-pink-400" />,
    },
  ];

  const hasActiveFilters = Boolean(searchQuery.trim()) || mediaFilter !== 'all';

  return (
    <div
      className="relative flex-1 flex flex-col gap-3 overflow-hidden h-full"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          setIsWindowDragOver(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsWindowDragOver(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          setIsWindowDragOver(false);
          uploadFiles(e.dataTransfer.files, currentFolder);
        }
      }}
    >
      {/* Window Wide Drag Drop Overlay */}
      {isWindowDragOver && (
        <div className="absolute inset-0 z-50 bg-dark-950/85 backdrop-blur-sm border-2 border-dashed border-accent rounded-3xl flex flex-col items-center justify-center gap-3 animate-in fade-in duration-150 pointer-events-none">
          <div className="w-16 h-16 rounded-2xl bg-accent/20 text-accent flex items-center justify-center animate-bounce">
            <Upload className="w-8 h-8" />
          </div>
          <p className="text-base font-bold text-white">
            {t('drop_overlay_text') || 'Drop files anywhere to upload'}
          </p>
          <p className="text-xs text-accent font-mono">
            Target: {currentFolder ? `/${currentFolder}` : '(Root)'}
          </p>
        </div>
      )}

      {/* Create Folder Modal */}
      <CreateFolderModal
        isOpen={isCreateFolderOpen}
        onClose={() => setIsCreateFolderOpen(false)}
      />

      {/* Move File Modal */}
      <MoveFileModal
        filePath={movingFilePath}
        onClose={() => setMovingFilePath(null)}
      />

      {/* Rich File Preview Modal (Images, Videos, Audio + Keyboard Navigation) */}
      <FilePreviewModal
        file={previewFile}
        files={displayedFiles}
        onSelectFile={setPreviewFile}
        onClose={() => setPreviewFile(null)}
        onAddToPlaylist={handleAddToPlaylist}
        onAddToSwitcher={handleAddImageToSwitcher}
        addedSlidePath={addedSlidePath}
      />

      {/* Hidden File Input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileInputChange}
        multiple
        className="hidden"
        accept="audio/*,video/*,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.mp3,.mp4,.wav,.flac,.ogg,.m4a,.aac,.wma,.avi,.mkv,.webm,.png,.jpg,.jpeg,.webp,.gif,.svg"
      />

      {/* Top Header & Breadcrumbs Toolbar */}
      <div className="bg-dark-800/80 border border-dark-500/80 rounded-2xl p-2.5 sm:p-3 flex flex-wrap items-center justify-between gap-2.5 shadow-lg shrink-0">
        {/* Left: Breadcrumbs Navigation with Drop Target Support */}
        <div className="flex items-center gap-1 flex-wrap text-xs min-w-0">
          <button
            onClick={() => handleBreadcrumbClick(-1)}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDragOverTarget('__root__');
            }}
            onDragLeave={() => {
              if (dragOverTarget === '__root__') setDragOverTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              handleDropOnFolder('');
            }}
            className={`touch-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
              currentFolder === ''
                ? 'bg-accent/20 text-accent border border-accent/40 shadow-sm'
                : 'text-gray-300 hover:bg-dark-700/60 hover:text-white border border-transparent'
            } ${dragOverTarget === '__root__' ? 'ring-2 ring-accent bg-accent/30 scale-105' : ''}`}
            title={t('drop_on_root_hint')}
          >
            <Home className="w-3.5 h-3.5" />
            <span>{l('All Files', 'ไฟล์ทั้งหมด')}</span>
          </button>

          {breadcrumbSegments.map((segment, idx) => {
            const fullSubpath = breadcrumbSegments.slice(0, idx + 1).join('/');
            const isLast = idx === breadcrumbSegments.length - 1;
            const isOver = dragOverTarget === fullSubpath;

            return (
              <React.Fragment key={fullSubpath}>
                <ChevronRight className="w-3.5 h-3.5 text-dark-500 shrink-0" />
                <button
                  onClick={() => handleBreadcrumbClick(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDragOverTarget(fullSubpath);
                  }}
                  onDragLeave={() => {
                    if (dragOverTarget === fullSubpath) setDragOverTarget(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropOnFolder(fullSubpath);
                  }}
                  className={`touch-btn flex items-center gap-1 px-2.5 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                    isLast
                      ? 'bg-accent/20 text-accent border border-accent/40 shadow-sm'
                      : 'text-gray-300 hover:bg-dark-700/60 hover:text-white border border-transparent'
                  } ${isOver ? 'ring-2 ring-accent bg-accent/30 scale-105' : ''}`}
                  title={`${t('drop_on_folder_hint')}: ${segment}`}
                >
                  <Folder className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                  <span>{segment}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {/* Center: Instant Search Input with Clear Button & Match Count */}
        <div className="relative flex-1 min-w-[180px] max-w-sm">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={l('Search by filename or folder...', 'ค้นหาชื่อไฟล์หรือโฟลเดอร์...')}
            className={`w-full bg-dark-900/90 border border-dark-600/80 rounded-xl pl-8 py-1.5 text-xs text-white placeholder-dark-500 focus:border-accent focus:outline-none transition ${
              searchQuery ? 'pr-24' : 'pr-3'
            }`}
          />
          {searchQuery && (
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
              <span className="text-[10px] font-mono font-semibold text-accent bg-accent/15 border border-accent/30 px-1.5 py-0.5 rounded-md">
                {displayedFiles.length} {l('found', 'รายการ')}
              </span>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-muted hover:text-white p-0.5 rounded-md hover:bg-dark-700 transition cursor-pointer"
                title={l('Clear search', 'ล้างคำค้นหา')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right: Actions Group */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setIsCreateFolderOpen(true)}
            className="touch-btn min-h-[32px] px-2.5 py-1.5 rounded-xl bg-dark-700 hover:bg-dark-600 border border-dark-500 text-xs font-semibold text-gray-200 flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
            title={t('btn_new_folder')}
          >
            <FolderPlus className="w-3.5 h-3.5 text-accent" />
            <span className="hidden md:inline">{t('btn_new_folder')}</span>
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            className="touch-btn min-h-[32px] px-3 py-1.5 rounded-xl bg-accent hover:bg-accent-light text-white text-xs font-bold shadow-sm shadow-accent/25 flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
            title={t('btn_upload')}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t('btn_upload')}</span>
          </button>

          <button
            onClick={() => setIsToolsOpen(!isToolsOpen)}
            className={`touch-btn min-h-[32px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 cursor-pointer ${
              isToolsOpen
                ? 'bg-accent/20 border-accent text-accent shadow-sm'
                : 'bg-dark-700 hover:bg-dark-600 border-dark-500 text-gray-300 hover:text-white'
            }`}
            title={t('btn_tools_panel') || 'Tools & Import'}
          >
            <Download className="w-3.5 h-3.5 text-red-400" />
            <span className="hidden lg:inline">{t('btn_tools_panel') || 'Tools'}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-200 ${
                isToolsOpen ? 'rotate-180 text-accent' : ''
              }`}
            />
          </button>

          <button
            onClick={() => loadFiles(currentFolder)}
            className="touch-btn min-h-[32px] w-8 h-8 rounded-xl bg-dark-700 hover:bg-dark-600 border border-dark-500 text-muted hover:text-white flex items-center justify-center transition active:scale-95 cursor-pointer"
            title={l('Refresh files', 'รีเฟรชไฟล์')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-accent' : ''}`} />
          </button>
        </div>

        {/* Upload Progress Banner */}
        {isUploading && (
          <div className="w-full bg-dark-900/95 border border-accent/40 rounded-xl p-2.5 flex flex-col gap-1.5 animate-in fade-in">
            <div className="flex items-center justify-between text-xs">
              <span className="text-accent font-semibold flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 animate-bounce" />
                {uploadStatusText || 'Uploading...'}
              </span>
              <span className="font-mono font-bold text-accent">{uploadProgress}%</span>
            </div>
            <div className="w-full h-1.5 bg-dark-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-accent to-accent-light transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Content Area: Folders + Collapsible Tools + Media Explorer */}
      <div className="flex-1 flex flex-col gap-3 overflow-hidden min-h-0">
        {/* Folders High-Density Section (Collapsible) */}
        {!searchQuery && currentFolders.length > 0 && (
          <div className="bg-dark-800/80 border border-dark-500/80 rounded-2xl p-2.5 sm:p-3 flex flex-col gap-2 shadow-lg shrink-0 transition-all">
            <div
              onClick={() => setIsFoldersCollapsed(!isFoldersCollapsed)}
              className="flex items-center justify-between cursor-pointer select-none py-0.5"
            >
              <div className="flex items-center gap-2">
                <Folder className="w-4 h-4 text-yellow-400" />
                <span className="text-xs sm:text-sm font-bold text-gray-200">
                  {t('tab_files_folder')}
                </span>
                <span className="text-[10px] font-mono text-muted bg-dark-900/80 px-2 py-0.5 rounded-full border border-dark-600/50">
                  {currentFolders.length}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted hidden sm:inline">
                  {t('drop_on_folder_hint')}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-muted hover:text-white transition-transform duration-200 ${
                    isFoldersCollapsed ? '-rotate-90' : ''
                  }`}
                />
              </div>
            </div>

            {!isFoldersCollapsed && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 pt-1.5 border-t border-dark-700/60 animate-in fade-in duration-150">
                {currentFolders.map((folder) => {
                  const isOver = dragOverTarget === folder.path;

                  return (
                    <div
                      key={folder.path}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDragOverTarget(folder.path);
                      }}
                      onDragLeave={() => {
                        if (dragOverTarget === folder.path) setDragOverTarget(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnFolder(folder.path);
                      }}
                      className={`group/folder relative px-2.5 py-2 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-1.5 min-h-[42px] ${
                        isOver
                          ? 'bg-accent/20 border-accent shadow-md shadow-accent/20 scale-[1.02]'
                          : 'bg-dark-900/70 hover:bg-dark-700/60 border-dark-600/60 hover:border-dark-500'
                      }`}
                      onClick={() => navigateTo(folder.path)}
                      title={`${folder.name} (${folder.fileCount} files, ${folder.totalSizeFormatted})`}
                    >
                      <div className="flex items-center gap-2 truncate min-w-0 flex-1">
                        <Folder className="w-4 h-4 text-yellow-400 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-xs text-gray-100 truncate block group-hover/folder:text-accent transition">
                            {folder.name}
                          </span>
                          <span className="text-[10px] font-mono text-muted">
                            {folder.fileCount} {l('files', 'ไฟล์')}
                            {folder.totalSizeFormatted ? ` · ${folder.totalSizeFormatted}` : ''}
                          </span>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover/folder:opacity-100 transition"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePlayFolder(folder.path);
                          }}
                          className="touch-btn w-6 h-6 rounded-lg bg-dark-800 hover:bg-accent/20 text-accent hover:text-accent-light flex items-center justify-center transition cursor-pointer"
                          title={t('btn_play_folder')}
                        >
                          <Play className="w-2.5 h-2.5 fill-current translate-x-0.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteFolder(folder.path)}
                          className="touch-btn w-6 h-6 rounded-lg bg-dark-800 hover:bg-rose-500/20 text-muted hover:text-rose-400 flex items-center justify-center transition cursor-pointer"
                          title={t('confirm_delete')}
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Tools Deck (Upload Drop Zone + YouTube Tools) */}
        {isToolsOpen && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0 animate-in fade-in slide-in-from-top-2 duration-200">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOverDropZone(true);
              }}
              onDragLeave={() => setIsDragOverDropZone(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOverDropZone(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  uploadFiles(e.dataTransfer.files, currentFolder);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-3 sm:p-4 flex flex-col justify-between gap-2.5 text-center sm:text-left cursor-pointer transition-all ${
                isDragOverDropZone
                  ? 'border-accent bg-accent/15 scale-[1.01]'
                  : 'border-dark-600/70 hover:border-dark-500 bg-dark-950/40 hover:bg-dark-900/40'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-semibold text-gray-200">
                    {t('drop_zone_text')}
                  </p>
                  <p className="text-[11px] text-muted">
                    {t('drop_zone_target')}{' '}
                    <span className="font-mono text-accent font-semibold">
                      {currentFolder || t('folder_root')}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  className="touch-btn px-3.5 py-1.5 rounded-xl bg-dark-700 hover:bg-dark-600 text-gray-200 text-xs font-semibold border border-dark-500 transition shrink-0"
                >
                  {t('btn_upload')}
                </button>
              </div>
            </div>

            <YouTubeDownloader />

            <div className="lg:col-span-2">
              <YouTubeBrowser />
            </div>
          </div>
        )}

        {/* Media Files Explorer Card — Maximized Vertical Height */}
        <div className="flex-1 bg-dark-800/80 border border-dark-500/80 rounded-2xl p-3 sm:p-4 flex flex-col gap-2.5 shadow-xl overflow-hidden min-h-0">
          {/* Filter Pills + Sort Dropdown + Grid/List Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            {/* Media Type Filter Pills */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {filterPills.map((pill) => {
                const active = mediaFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setMediaFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition cursor-pointer ${
                      active
                        ? 'bg-accent/20 border-accent/60 text-white shadow-sm'
                        : 'bg-dark-900/70 hover:bg-dark-700/70 border-dark-600/60 text-gray-300 hover:text-white'
                    }`}
                  >
                    {pill.icon}
                    <span>{pill.label}</span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                        active
                          ? 'bg-accent/30 text-accent-light'
                          : 'bg-dark-800 text-muted'
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Right Controls: Sort + View Mode Toggle */}
            <div className="flex items-center gap-2">
              {/* Sort Dropdown */}
              <div className="relative flex items-center">
                <ArrowUpDown className="w-3.5 h-3.5 text-muted absolute left-2.5 pointer-events-none" />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  aria-label={l('Sort files', 'เรียงลำดับไฟล์')}
                  className="bg-dark-900/90 border border-dark-600/80 hover:border-dark-500 rounded-xl pl-8 pr-3 py-1.5 text-xs font-semibold text-gray-200 focus:border-accent focus:outline-none transition cursor-pointer"
                >
                  <option value="name">{l('Name (A–Z)', 'ชื่อ (A–Z)')}</option>
                  <option value="newest">{l('Newest', 'ใหม่ล่าสุด')}</option>
                  <option value="largest">{l('Largest', 'ขนาดใหญ่สุด')}</option>
                  <option value="type">{l('Type', 'ประเภทไฟล์')}</option>
                </select>
              </div>

              {/* Grid / List View Toggle */}
              <div className="flex items-center bg-dark-900/90 border border-dark-600/80 rounded-xl p-0.5">
                <button
                  type="button"
                  onClick={() => handleSetViewMode('grid')}
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    viewMode === 'grid'
                      ? 'bg-accent text-white shadow-sm'
                      : 'text-muted hover:text-white'
                  }`}
                  title={l('Grid view', 'มุมมองตาราง')}
                  aria-label={l('Grid view', 'มุมมองตาราง')}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSetViewMode('list')}
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    viewMode === 'list'
                      ? 'bg-accent text-white shadow-sm'
                      : 'text-muted hover:text-white'
                  }`}
                  title={l('List view', 'มุมมองรายการ')}
                  aria-label={l('List view', 'มุมมองรายการ')}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* File Explorer Viewport */}
          <div className="flex-1 overflow-auto rounded-xl border border-dark-600/60 bg-dark-950/60 min-h-0">
            {displayedFiles.length === 0 ? (
              <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center p-6 gap-3 text-muted">
                <div className="w-12 h-12 rounded-2xl bg-dark-800 border border-dark-600/60 flex items-center justify-center text-dark-500 shadow-inner">
                  {mediaFilter === 'image' ? (
                    <ImageIcon className="w-6 h-6" />
                  ) : mediaFilter === 'video' ? (
                    <VideoIcon className="w-6 h-6" />
                  ) : (
                    <Music className="w-6 h-6" />
                  )}
                </div>
                <p className="text-xs max-w-xs">
                  {hasActiveFilters ? t('no_search_results') : t('no_files')}
                </p>
                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setMediaFilter('all');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-dark-800 hover:bg-dark-700 border border-dark-500 text-xs font-semibold text-gray-200 flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{l('Reset filters', 'ล้างตัวกรอง')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3.5 py-1.5 rounded-xl bg-accent hover:bg-accent-light text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t('btn_upload')}</span>
                  </button>
                )}
              </div>
            ) : viewMode === 'grid' ? (
              /* GRID VIEW */
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 p-3">
                {displayedFiles.map((file) => {
                  const category = getMediaCategory(file);
                  const fileUrl = getFileUrl(file.path);
                  const extLabel = getExtensionLabel(file);
                  const isCurrent = isTrackCurrent(file);
                  const isCurrentPlaying = isCurrent && isPlaying;

                  return (
                    <div
                      key={file.path}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', file.path);
                        setDraggedFilePath(file.path);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragEnd={() => {
                        setDraggedFilePath(null);
                        setDragOverTarget(null);
                      }}
                      onDoubleClick={() => setPreviewFile(file)}
                      className={`group/card relative flex flex-col rounded-2xl border overflow-hidden transition-all ${
                        isCurrent
                          ? 'bg-accent/15 border-accent/70 shadow-lg shadow-accent/15'
                          : 'bg-dark-900/80 hover:bg-dark-800/90 border-dark-600/60 hover:border-dark-500 hover:shadow-lg'
                      }`}
                    >
                      {/* Visual Thumbnail Area */}
                      <div
                        onClick={() => setPreviewFile(file)}
                        className="relative aspect-[4/3] w-full overflow-hidden cursor-pointer flex items-center justify-center bg-dark-950"
                      >
                        {category === 'image' ? (
                          <img
                            src={fileUrl}
                            alt={file.name}
                            loading="lazy"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover/card:scale-105"
                          />
                        ) : category === 'video' ? (
                          <VideoThumbnail
                            filePath={file.path}
                            alt={file.name}
                            label={l('Video', 'วิดีโอ')}
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-accent/20 via-dark-900 to-cyan-950/60 flex flex-col items-center justify-center gap-1.5">
                            <div className="w-11 h-11 rounded-2xl bg-accent/20 border border-accent/35 flex items-center justify-center text-accent-light group-hover/card:scale-110 transition-transform">
                              {isCurrentPlaying ? (
                                <div className="flex items-end gap-0.5 h-5">
                                  <span className="w-1 h-3 bg-accent-light animate-pulse rounded-full" />
                                  <span className="w-1 h-5 bg-accent-light animate-bounce rounded-full" />
                                  <span className="w-1 h-2.5 bg-accent-light animate-pulse rounded-full" />
                                </div>
                              ) : (
                                <Music className="w-5 h-5" />
                              )}
                            </div>
                            <span className="text-[10px] font-mono uppercase tracking-wider text-accent-light/80">
                              {l('Audio', 'เสียง')}
                            </span>
                          </div>
                        )}

                        {/* Extension Pill (Top-Left) */}
                        <span
                          className={`absolute top-2 left-2 px-1.5 py-0.5 rounded-md text-[9px] font-mono font-bold uppercase backdrop-blur-md border ${
                            category === 'image'
                              ? 'bg-dark-950/75 text-pink-300 border-pink-500/40'
                              : category === 'video'
                                ? 'bg-dark-950/75 text-indigo-300 border-indigo-500/40'
                                : 'bg-dark-950/75 text-accent-light border-accent/40'
                          }`}
                        >
                          {extLabel}
                        </span>

                        {/* Playing Badge or Drag Indicator (Top-Right) */}
                        {isCurrentPlaying ? (
                          <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md text-[9px] font-mono font-bold uppercase bg-emerald-500 text-dark-950 shadow">
                            {l('Playing', 'กำลังเล่น')}
                          </span>
                        ) : (
                          <span className="absolute top-2 right-2 p-1 rounded-md bg-dark-950/60 text-muted opacity-0 group-hover/card:opacity-100 transition pointer-events-none">
                            <GripVertical className="w-3 h-3" />
                          </span>
                        )}

                        {/* Hover Preview Overlay */}
                        <div className="absolute inset-0 bg-dark-950/55 opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center gap-2 backdrop-blur-[1px]">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewFile(file);
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-dark-900/90 hover:bg-dark-800 border border-white/20 text-white text-[11px] font-semibold flex items-center gap-1 shadow-lg transition active:scale-95 cursor-pointer"
                            title={l('Preview', 'ดูตัวอย่าง')}
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{l('Preview', 'ดูตัวอย่าง')}</span>
                          </button>

                          {category !== 'image' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isCurrentPlaying) {
                                  togglePlay();
                                } else {
                                  handleQuickPlay(file);
                                }
                              }}
                              className={`w-8 h-8 rounded-xl flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer ${
                                isCurrentPlaying
                                  ? 'bg-emerald-500 text-dark-950'
                                  : 'bg-emerald-500/90 hover:bg-emerald-400 text-dark-950'
                              }`}
                              title={isCurrentPlaying ? l('Pause', 'หยุดชั่วคราว') : l('Play Now', 'เล่นทันที')}
                            >
                              {isCurrentPlaying ? (
                                <Pause className="w-3.5 h-3.5 fill-current" />
                              ) : (
                                <Play className="w-3.5 h-3.5 fill-current translate-x-0.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Card Body & Compact Action Bar */}
                      <div className="p-2.5 flex flex-col gap-2 flex-1 justify-between">
                        <div className="min-w-0">
                          <p
                            className={`text-xs font-semibold truncate ${
                              isCurrent ? 'text-accent-light' : 'text-gray-100'
                            }`}
                            title={file.name}
                          >
                            {file.name}
                          </p>
                          <div className="flex items-center justify-between gap-1.5 mt-0.5 text-[10px] font-mono text-muted">
                            <span>{file.sizeFormatted}</span>
                            {searchQuery && (
                              <span
                                className="truncate max-w-[90px] bg-dark-800 px-1.5 py-0.2 rounded border border-dark-600/50"
                                title={file.folder || '(Root)'}
                              >
                                {file.folder || '(Root)'}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Quick Actions Footer */}
                        <div
                          className="flex items-center justify-between gap-1 pt-1.5 border-t border-dark-700/60"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1">
                            {category === 'image' ? (
                              <button
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={() => handleAddImageToSwitcher(file)}
                                className={`h-6 px-2 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition active:scale-95 cursor-pointer ${
                                  addedSlidePath === file.path
                                    ? 'bg-emerald-500 text-dark-950'
                                    : 'bg-dark-800 hover:bg-pink-500/20 text-pink-300 border border-dark-600/70'
                                }`}
                                title={
                                  addedSlidePath === file.path
                                    ? t('switcher_added_to_studio')
                                    : t('btn_add_to_switcher')
                                }
                              >
                                {addedSlidePath === file.path ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Tv className="w-3 h-3" />
                                )}
                                <span className="hidden sm:inline">{l('Slide', 'สไลด์')}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={() => handleAddToPlaylist(file)}
                                className={`h-6 px-2 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition active:scale-95 cursor-pointer ${
                                  addedPlaylistPath === file.path
                                    ? 'bg-emerald-500 text-dark-950'
                                    : 'bg-dark-800 hover:bg-accent/20 text-accent-light border border-dark-600/70'
                                }`}
                                title={t('btn_add_file')}
                              >
                                {addedPlaylistPath === file.path ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Plus className="w-3 h-3" />
                                )}
                                <span className="hidden sm:inline">{l('Queue', 'คิว')}</span>
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-0.5">
                            <a
                              href={fileUrl}
                              download={file.name}
                              onMouseDown={(e) => e.stopPropagation()}
                              className="w-6 h-6 rounded-lg bg-dark-800 hover:bg-sky-500/20 text-muted hover:text-sky-400 flex items-center justify-center transition"
                              title={t('btn_download_file') || 'Download'}
                            >
                              <Download className="w-3 h-3" />
                            </a>
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={() => setMovingFilePath(file.path)}
                              className="w-6 h-6 rounded-lg bg-dark-800 hover:bg-cyan-500/20 text-muted hover:text-cyan-400 flex items-center justify-center transition cursor-pointer"
                              title={t('btn_move_file')}
                            >
                              <FolderInput className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={() => handleDeleteFile(file.path)}
                              className="w-6 h-6 rounded-lg bg-dark-800 hover:bg-rose-500/20 text-muted hover:text-rose-400 flex items-center justify-center transition cursor-pointer"
                              title={t('confirm_delete')}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* LIST VIEW */
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-dark-800/95 sticky top-0 z-10 border-b border-dark-600/60 uppercase text-[10px] font-mono text-muted backdrop-blur-sm">
                  <tr>
                    <th className="py-2 px-2 w-8 text-center"></th>
                    <th className="py-2 px-2.5">{t('col_filename')}</th>
                    {searchQuery && <th className="py-2 px-2.5 w-28">{l('Folder', 'โฟลเดอร์')}</th>}
                    <th className="py-2 px-2.5 w-20 text-right">{t('col_size')}</th>
                    <th className="py-2 px-2.5 w-28 hidden md:table-cell">{t('col_modified')}</th>
                    <th className="py-2 px-2.5 w-48 text-center">{t('col_actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dark-600/30">
                  {displayedFiles.map((file) => {
                    const category = getMediaCategory(file);
                    const fileUrl = getFileUrl(file.path);
                    const extLabel = getExtensionLabel(file);
                    const isCurrent = isTrackCurrent(file);
                    const isCurrentPlaying = isCurrent && isPlaying;

                    return (
                      <tr
                        key={file.path}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', file.path);
                          setDraggedFilePath(file.path);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragEnd={() => {
                          setDraggedFilePath(null);
                          setDragOverTarget(null);
                        }}
                        onDoubleClick={() => setPreviewFile(file)}
                        className={`transition-all group/row cursor-pointer ${
                          isCurrent
                            ? 'bg-accent/15 border-l-2 border-accent text-white font-medium'
                            : 'hover:bg-dark-700/50 text-gray-200'
                        }`}
                      >
                        {/* Drag Grip Handle */}
                        <td className="py-2 px-2 text-center">
                          <div className="flex items-center justify-center">
                            <GripVertical className="w-3.5 h-3.5 text-dark-500 group-hover/row:text-accent transition" />
                          </div>
                        </td>

                        {/* Small Thumbnail / Icon + File Name + Extension Pill */}
                        <td
                          className="py-1.5 px-2.5 cursor-pointer"
                          onClick={() => handleQuickPlay(file)}
                          title={
                            category === 'image'
                              ? t('btn_preview_image')
                              : l('Click to play · Double-click to preview', 'คลิกเพื่อเล่น · ดับเบิลคลิกเพื่อดูตัวอย่าง')
                          }
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {/* Mini Thumbnail / Type Icon (Click opens preview) */}
                            <div
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewFile(file);
                              }}
                              className={`w-8 h-8 rounded-lg overflow-hidden shrink-0 flex items-center justify-center border transition hover:scale-105 ${
                                category === 'image'
                                  ? 'bg-dark-950 border-pink-500/30'
                                  : category === 'video'
                                    ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-400'
                                    : 'bg-accent/15 border-accent/30 text-accent'
                              }`}
                              title={l('Preview file', 'ดูตัวอย่างไฟล์')}
                            >
                              {category === 'image' ? (
                                <img
                                  src={fileUrl}
                                  alt={file.name}
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                />
                              ) : isCurrentPlaying ? (
                                <div className="flex items-end gap-0.5 h-3.5">
                                  <span className="w-0.5 h-2.5 bg-accent animate-pulse rounded-full" />
                                  <span className="w-0.5 h-3.5 bg-accent animate-bounce rounded-full" />
                                  <span className="w-0.5 h-2 bg-accent animate-pulse rounded-full" />
                                </div>
                              ) : category === 'video' ? (
                                <VideoThumbnail
                                  filePath={file.path}
                                  alt={file.name}
                                  compact
                                />
                              ) : (
                                <Music className="w-4 h-4" />
                              )}
                            </div>

                            <span
                              className={`truncate font-medium text-xs ${
                                isCurrent
                                  ? 'text-accent-light font-bold'
                                  : 'text-gray-100 group-hover/row:text-accent transition'
                              }`}
                            >
                              {file.name}
                            </span>

                            <span
                              className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border shrink-0 ${
                                category === 'image'
                                  ? 'bg-pink-500/15 text-pink-300 border-pink-500/30'
                                  : category === 'video'
                                    ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                                    : 'bg-accent/10 text-accent-light border-accent/25'
                              }`}
                            >
                              {extLabel}
                            </span>
                          </div>
                        </td>

                        {/* Folder Badge (when searching) */}
                        {searchQuery && (
                          <td className="py-2 px-2.5">
                            <span
                              className="text-[10px] font-mono text-muted bg-dark-800 px-1.5 py-0.5 rounded-md border border-dark-600/50 truncate block max-w-[110px]"
                              title={file.folder || '(Root)'}
                            >
                              {file.folder || '(Root)'}
                            </span>
                          </td>
                        )}

                        {/* Size */}
                        <td className="py-2 px-2.5 text-right font-mono text-[10px] sm:text-[11px] text-muted">
                          {file.sizeFormatted}
                        </td>

                        {/* Modified Date */}
                        <td className="py-2 px-2.5 text-[10px] sm:text-[11px] font-mono text-muted hidden md:table-cell">
                          {file.modifiedAt ? new Date(file.modifiedAt).toLocaleDateString() : '—'}
                        </td>

                        {/* Actions */}
                        <td className="py-2 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-1">
                            {/* Preview (All Media Types) */}
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewFile(file);
                              }}
                              className="touch-btn w-7 h-7 rounded-lg bg-dark-700 hover:bg-pink-500/20 text-gray-300 hover:text-pink-300 flex items-center justify-center transition active:scale-95 cursor-pointer"
                              title={l('Preview', 'ดูตัวอย่าง')}
                            >
                              <Eye className="w-3 h-3" />
                            </button>

                            {category === 'image' ? (
                              <button
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddImageToSwitcher(file);
                                }}
                                className={`touch-btn w-7 h-7 rounded-lg flex items-center justify-center transition active:scale-95 cursor-pointer ${
                                  addedSlidePath === file.path
                                    ? 'bg-emerald-500 text-dark-950 font-bold'
                                    : 'bg-dark-700 hover:bg-accent/20 text-accent'
                                }`}
                                title={
                                  addedSlidePath === file.path
                                    ? t('switcher_added_to_studio')
                                    : t('btn_add_to_switcher')
                                }
                              >
                                {addedSlidePath === file.path ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Tv className="w-3 h-3" />
                                )}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleAddToPlaylist(file);
                                  }}
                                  className={`touch-btn w-7 h-7 rounded-lg flex items-center justify-center transition active:scale-95 cursor-pointer ${
                                    addedPlaylistPath === file.path
                                      ? 'bg-emerald-500 text-dark-950 font-bold'
                                      : 'bg-dark-700 hover:bg-accent/20 text-accent'
                                  }`}
                                  title={t('btn_add_file')}
                                >
                                  {addedPlaylistPath === file.path ? (
                                    <Check className="w-3 h-3" />
                                  ) : (
                                    <Plus className="w-3 h-3" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (isCurrentPlaying) {
                                      togglePlay();
                                    } else {
                                      handleQuickPlay(file);
                                    }
                                  }}
                                  className={`touch-btn w-7 h-7 rounded-lg flex items-center justify-center transition active:scale-95 cursor-pointer ${
                                    isCurrentPlaying
                                      ? 'bg-emerald-500 text-dark-950 font-bold shadow-lg shadow-emerald-500/30'
                                      : 'bg-dark-700 hover:bg-emerald-500/20 text-emerald-400'
                                  }`}
                                  title={isCurrentPlaying ? l('Pause', 'หยุดชั่วคราว') : l('Play Now', 'เล่นทันที')}
                                >
                                  {isCurrentPlaying ? (
                                    <Pause className="w-3 h-3 fill-current" />
                                  ) : (
                                    <Play className="w-3 h-3 fill-current translate-x-0.5" />
                                  )}
                                </button>
                              </>
                            )}

                            <a
                              href={fileUrl}
                              download={file.name}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => e.stopPropagation()}
                              className="touch-btn w-7 h-7 rounded-lg bg-dark-700 hover:bg-sky-500/20 text-muted hover:text-sky-400 flex items-center justify-center transition active:scale-95"
                              title={t('btn_download_file') || 'Download File'}
                            >
                              <Download className="w-3 h-3" />
                            </a>

                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                setMovingFilePath(file.path);
                              }}
                              className="touch-btn w-7 h-7 rounded-lg bg-dark-700 hover:bg-cyan-500/20 text-muted hover:text-cyan-400 flex items-center justify-center transition active:scale-95 cursor-pointer"
                              title={t('btn_move_file')}
                            >
                              <FolderInput className="w-3 h-3" />
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteFile(file.path);
                              }}
                              className="touch-btn w-7 h-7 rounded-lg bg-dark-700 hover:bg-rose-500/20 text-muted hover:text-rose-400 flex items-center justify-center transition active:scale-95 cursor-pointer"
                              title={t('confirm_delete')}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
