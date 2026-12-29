import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Download,
  FileText,
  FolderLock,
  Image as ImageIcon,
  Paperclip,
  Search,
  Send,
  StickyNote,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import { StoredFileButton, StoredImage, StoredVideo } from '../../components/common/StoredMedia';
import { FormattedMessageContent } from '../../components/chat/FormattedMessageContent';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useToast } from '../../contexts/ToastContext';
import {
  downloadStoredFile,
  useStoredMediaUrl,
} from '../../services/storage/firestoreFileStore';
import {
  deleteB2DocumentFile,
  uploadPersonalDocumentFile,
  validateAttachmentFile,
} from '../../services/storage/storageService';
import {
  MY_DOC_QUOTA_BYTES,
  MY_DOC_RETENTION_DAYS,
  addMyDocumentAttachment,
  addMyDocumentNote,
  calculateUsedBytes,
  cleanupExpiredMyDocuments,
  deleteMyDocumentItem,
  ensureMyDocumentConversation,
  getMyDocumentConvId,
  getRemainingDays,
  isDocumentExpired,
  subscribeMyDocuments,
} from '../../services/documents/myDocumentService';
import { formatConversationTime, formatFileSize } from '../../utils/validation';
import type { ChatMessage } from '../../types/chatly';

type DocFilter = 'all' | 'notes' | 'media' | 'files';

function StoredAudioPlayer({ url, name, size }: { url: string; name: string; size: number }) {
  const { resolvedUrl, loading, missing } = useStoredMediaUrl(url);
  const { t } = useLanguage();

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#111110] p-3">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <Volume2 className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
          <span className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
            {name}
          </span>
        </div>
        <span className="text-[11px] font-mono text-[#85847E] tabular-nums shrink-0">
          {formatFileSize(size)}
        </span>
      </div>
      {loading ? (
        <div className="h-9 rounded-lg bg-[#EFEFEC] dark:bg-[#232320] animate-pulse" />
      ) : missing || !resolvedUrl ? (
        <p className="text-xs text-[#85847E]">{t('myDoc.mediaUnavailable')}</p>
      ) : (
        <audio src={resolvedUrl} controls preload="metadata" className="w-full h-9" />
      )}
    </div>
  );
}

export default function MyDocumentPage() {
  const { profile, ownerUid } = useAuth();
  const { t, language } = useLanguage();
  const { showToast } = useToast();

  const [items, setItems] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<DocFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const cancelUploadRef = useRef<(() => void) | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<{
    url: string;
    title?: string;
    kind: 'image' | 'video';
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cleanedUpRef = useRef(false);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    let unsub: (() => void) | null = null;
    cleanedUpRef.current = false;

    setLoading(true);
    ensureMyDocumentConversation(profile.uid, ownerUid || undefined)
      .then(() => {
        if (!active) return;
        unsub = subscribeMyDocuments(
          profile.uid,
          (nextItems) => {
            setItems(nextItems);
            setLoading(false);
            if (!cleanedUpRef.current && nextItems.length > 0) {
              cleanedUpRef.current = true;
              cleanupExpiredMyDocuments(profile.uid, nextItems).then((removed) => {
                if (removed > 0) {
                  showToast(
                    t('myDoc.autoCleanedToast', { count: removed }),
                    'info'
                  );
                }
              });
            }
          },
          () => {
            setLoading(false);
          }
        );
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      unsub?.();
      cancelUploadRef.current?.();
    };
  }, [profile?.uid, ownerUid]);

  useEffect(() => {
    if (!lightboxMedia) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxMedia(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxMedia]);

  const activeItems = useMemo(() => {
    const now = Date.now();
    return items.filter((item) => !isDocumentExpired(item, now));
  }, [items]);

  const usedBytes = useMemo(() => calculateUsedBytes(activeItems), [activeItems]);
  const usedPercent = Math.min(100, (usedBytes / MY_DOC_QUOTA_BYTES) * 100);
  const remainingBytes = Math.max(0, MY_DOC_QUOTA_BYTES - usedBytes);
  const isFull = remainingBytes <= 0;

  const counts = useMemo(() => {
    let notes = 0;
    let media = 0;
    let files = 0;
    for (const item of activeItems) {
      const att = item.attachments?.[0];
      if (!att) {
        notes += 1;
      } else if (att.kind === 'image' || att.kind === 'video') {
        media += 1;
      } else {
        files += 1;
      }
    }
    return { all: activeItems.length, notes, media, files };
  }, [activeItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((item) => {
      const att = item.attachments?.[0];
      if (filter === 'notes' && att) return false;
      if (filter === 'media' && (!att || (att.kind !== 'image' && att.kind !== 'video'))) {
        return false;
      }
      if (filter === 'files' && (!att || att.kind === 'image' || att.kind === 'video')) {
        return false;
      }
      if (!q) return true;
      const contentMatch = (item.content || '').toLowerCase().includes(q);
      const fileMatch = (att?.name || '').toLowerCase().includes(q);
      return contentMatch || fileMatch;
    });
  }, [activeItems, filter, searchQuery]);

  if (!profile) return null;

  const barColor =
    usedPercent >= 90
      ? 'bg-rose-500'
      : usedPercent >= 75
        ? 'bg-amber-500'
        : 'bg-[#2563EB] dark:bg-[#3B82F6]';

  const handleSaveNote = async () => {
    const trimmed = noteInput.trim();
    if (!trimmed || savingNote) return;
    setSavingNote(true);
    try {
      await addMyDocumentNote({
        uid: profile.uid,
        displayName: profile.displayName,
        content: trimmed,
        ownerUid: ownerUid || undefined,
      });
      setNoteInput('');
      showToast(t('myDoc.noteSaved'), 'success');
    } catch (err: unknown) {
      showToast(t('common.error'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingNote(false);
    }
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || uploadingName) return;

    let runningUsed = usedBytes;
    const convId = getMyDocumentConvId(profile.uid);

    for (const file of files) {
      try {
        validateAttachmentFile(file);
      } catch (err: unknown) {
        showToast(t('myDoc.uploadFailed'), 'error', err instanceof Error ? err.message : undefined);
        continue;
      }

      if (runningUsed + file.size > MY_DOC_QUOTA_BYTES) {
        showToast(
          t('myDoc.quotaExceededTitle'),
          'error',
          t('myDoc.quotaExceededDesc', {
            remaining: formatFileSize(Math.max(0, MY_DOC_QUOTA_BYTES - runningUsed)),
          })
        );
        break;
      }

      setUploadingName(file.name);
      setUploadProgress(0);
      const handle = uploadPersonalDocumentFile({
        file,
        ownerUid: ownerUid || profile.uid,
        conversationId: convId,
        onProgress: (pct) => setUploadProgress(pct),
      });
      cancelUploadRef.current = handle.cancel;

      try {
        const attachment = await handle.promise;
        if (runningUsed + attachment.size > MY_DOC_QUOTA_BYTES) {
          if (attachment.url.startsWith('/api/storage/file/documents/')) {
            await deleteB2DocumentFile(attachment.url);
          }
          showToast(
            t('myDoc.quotaExceededTitle'),
            'error',
            t('myDoc.quotaExceededDesc', {
              remaining: formatFileSize(Math.max(0, MY_DOC_QUOTA_BYTES - runningUsed)),
            })
          );
          break;
        }
        await addMyDocumentAttachment({
          uid: profile.uid,
          displayName: profile.displayName,
          attachment,
          ownerUid: ownerUid || undefined,
        });
        runningUsed += attachment.size;
        showToast(t('myDoc.fileSaved'), 'success', file.name);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'Upload cancelled.') {
          showToast(t('myDoc.uploadCancelled'), 'info');
          break;
        }
        showToast(t('myDoc.uploadFailed'), 'error', msg || undefined);
      } finally {
        cancelUploadRef.current = null;
        setUploadingName(null);
        setUploadProgress(0);
      }
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      showToast(t('common.error'), 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteMyDocumentItem({ uid: profile.uid, item: deleteTarget });
      setDeleteTarget(null);
      showToast(t('myDoc.deletedToast'), 'info');
    } catch (err: unknown) {
      showToast(t('common.error'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleting(false);
    }
  };

  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDragActive(true);
  };

  const onDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragActive(false);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  return (
    <div
      className="min-h-dvh bg-[#F7F7F5] dark:bg-[#111110] text-[#141413] dark:text-[#F5F4F0]"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Top sticky header */}
      <header className="sticky top-0 z-20 border-b border-[#E4E4E0] dark:border-[#282825] bg-white/95 dark:bg-[#181816]/95 backdrop-blur-sm">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <Link
            to="/chat"
            className="inline-flex items-center gap-2 text-sm font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('common.backToMessages')}
          </Link>
          <ChatlyLogo size="sm" />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Title & subtitle */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#E4E4E0] dark:border-[#282825]">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#2563EB]/10 dark:bg-[#60A5FA]/15 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <FolderLock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
                {t('myDoc.title')}
              </h1>
              <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 leading-relaxed">
                {t('myDoc.subtitle', { days: MY_DOC_RETENTION_DAYS })}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] shrink-0">
            <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
            {t('myDoc.autoDeleteBadge', { days: MY_DOC_RETENTION_DAYS })}
          </span>
        </div>

        {/* 100 MB Storage Quota Card */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-lg font-semibold tabular-nums text-[#141413] dark:text-[#F5F4F0]">
                {formatFileSize(usedBytes)}
              </span>
              <span className="text-xs font-mono text-[#85847E] tabular-nums">
                / 100 MB
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs text-[#6E6E68] dark:text-[#9A9A92]">
              <span className="font-mono tabular-nums">
                {t('myDoc.remainingLabel', { size: formatFileSize(remainingBytes) })}
              </span>
              <span className="font-mono tabular-nums text-[#85847E]">
                {t('myDoc.itemCount', { count: activeItems.length })}
              </span>
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-[#EFEFEC] dark:bg-[#232320] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${barColor}`}
              style={{ width: `${Math.max(usedBytes > 0 ? 1.5 : 0, usedPercent)}%` }}
            />
          </div>

          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
            {isFull ? t('myDoc.quotaFullWarning') : t('myDoc.quotaHint')}
          </p>
        </section>

        {/* Quick Composer (Notes, Links, Photos, Files) */}
        <section
          className={`rounded-2xl border transition-colors bg-[#FFFFFF] dark:bg-[#181816] p-4 space-y-3 ${
            dragActive
              ? 'border-[#2563EB] ring-2 ring-[#2563EB]/25 bg-[#2563EB]/[0.03]'
              : 'border-[#E4E4E0] dark:border-[#282825]'
          }`}
        >
          <textarea
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSaveNote();
              }
            }}
            rows={2}
            maxLength={4000}
            placeholder={t('myDoc.notePlaceholder')}
            className="w-full resize-none rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/35"
          />

          {uploadingName && (
            <div className="flex items-center gap-3 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] px-3 py-2">
              <Upload className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-[#141413] dark:text-[#F5F4F0]">
                    {uploadingName}
                  </span>
                  <span className="font-mono text-[#6E6E68] dark:text-[#9A9A92] tabular-nums shrink-0">
                    {uploadProgress}%
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-[#E4E4E0] dark:bg-[#282825] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#2563EB] transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => cancelUploadRef.current?.()}
                aria-label={t('common.cancel')}
                className="p-1 rounded-lg text-[#6E6E68] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleUploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleUploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={Boolean(uploadingName) || isFull}
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#111110] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                {t('myDoc.addMedia')}
              </button>
              <button
                type="button"
                disabled={Boolean(uploadingName) || isFull}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#111110] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Paperclip className="w-3.5 h-3.5 text-[#6E6E68] dark:text-[#9A9A92]" />
                {t('myDoc.addFile')}
              </button>
              <span className="hidden md:inline text-[11px] text-[#85847E]">
                {t('myDoc.fileCapHint')}
              </span>
            </div>

            <button
              type="button"
              disabled={!noteInput.trim() || savingNote}
              onClick={() => void handleSaveNote()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {savingNote ? t('common.saving') : t('myDoc.saveNote')}
            </button>
          </div>
        </section>

        {/* Filter Tabs + Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#EFEFEC] dark:bg-[#1B1B19]">
            {(
              [
                ['all', t('myDoc.tabAll'), counts.all],
                ['notes', t('myDoc.tabNotes'), counts.notes],
                ['media', t('myDoc.tabMedia'), counts.media],
                ['files', t('myDoc.tabFiles'), counts.files],
              ] as Array<[DocFilter, string, number]>
            ).map(([id, label, count]) => {
              const active = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-1 ${
                    active
                      ? 'bg-[#FFFFFF] dark:bg-[#2A2A26] text-[#141413] dark:text-[#F5F4F0] shadow-[0_1px_2px_rgba(20,20,19,0.06)]'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  <span>{label}</span>
                  <span className="font-mono text-[10px] opacity-70 tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-60">
            <Search className="w-3.5 h-3.5 text-[#9A9A92] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('myDoc.searchPlaceholder')}
              className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] pl-8.5 pr-3 py-2 text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/35"
            />
          </div>
        </div>

        {/* Saved Items Feed */}
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] animate-pulse"
              />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D6D6D0] dark:border-[#2C2C28] bg-[#FFFFFF]/60 dark:bg-[#181816]/60 py-14 px-6 text-center space-y-2">
            <FolderLock className="w-8 h-8 text-[#9A9A92] mx-auto mb-2" />
            <p className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {searchQuery.trim() ? t('myDoc.noSearchResults') : t('myDoc.emptyTitle')}
            </p>
            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] max-w-sm mx-auto leading-relaxed">
              {searchQuery.trim() ? t('myDoc.noSearchResultsDesc') : t('myDoc.emptyDesc')}
            </p>
          </div>
        ) : (
          <div className="space-y-3 pb-10">
            {filteredItems.map((item) => {
              const att = item.attachments?.[0];
              const daysLeft = getRemainingDays(item);
              const expClass =
                daysLeft <= 3
                  ? 'text-rose-600 dark:text-rose-400'
                  : daysLeft <= 14
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-[#85847E]';
              const isCopied = copiedId === item.id;

              return (
                <article
                  key={item.id}
                  className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] p-4 space-y-3 hover:border-[#CFCFC8] dark:hover:border-[#363632] transition-colors"
                >
                  {/* Item metadata row */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                        {att ? (
                          att.kind === 'image' || att.kind === 'video' ? (
                            <ImageIcon className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                          ) : att.kind === 'audio' ? (
                            <Volume2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                          )
                        ) : (
                          <StickyNote className="w-3.5 h-3.5 text-amber-500" />
                        )}
                        <span className="font-mono text-[11px] tabular-nums">
                          {formatConversationTime(item.createdAt)}
                        </span>
                      </span>
                      <span className={`inline-flex items-center gap-1 font-mono text-[11px] tabular-nums ${expClass}`}>
                        <Clock className="w-3 h-3" />
                        {language === 'vi' ? `Còn ${daysLeft} ngày` : `${daysLeft}d left`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {item.content && (
                        <button
                          type="button"
                          onClick={() => void handleCopy(item.id, item.content)}
                          title={t('myDoc.copyNote')}
                          aria-label={t('myDoc.copyNote')}
                          className="p-1.5 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      {att && (
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await downloadStoredFile(att.url, att.name);
                            if (!ok) {
                              showToast(t('myDoc.mediaUnavailable'), 'error');
                            }
                          }}
                          title={t('common.download')}
                          aria-label={t('common.download')}
                          className="p-1.5 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        title={t('common.delete')}
                        aria-label={t('common.delete')}
                        className="p-1.5 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Attachment body */}
                  {att && att.kind === 'image' && (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxMedia({ url: att.url, title: att.name, kind: 'image' })
                        }
                        className="block rounded-xl overflow-hidden border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#111110] cursor-pointer max-w-md"
                      >
                        <StoredImage
                          url={att.url}
                          alt={att.name}
                          className="max-h-80 w-auto object-contain"
                        />
                      </button>
                      <p className="text-[11px] font-mono text-[#85847E] tabular-nums truncate">
                        {att.name} · {formatFileSize(att.size)}
                      </p>
                    </div>
                  )}

                  {att && att.kind === 'video' && (
                    <div className="space-y-1.5">
                      <StoredVideo
                        url={att.url}
                        controls
                        className="max-h-80 w-full max-w-lg rounded-xl bg-black"
                      />
                      <p className="text-[11px] font-mono text-[#85847E] tabular-nums truncate">
                        {att.name} · {formatFileSize(att.size)}
                      </p>
                    </div>
                  )}

                  {att && att.kind === 'audio' && (
                    <StoredAudioPlayer url={att.url} name={att.name} size={att.size} />
                  )}

                  {att && att.kind === 'file' && (
                    <StoredFileButton
                      url={att.url}
                      name={att.name}
                      size={att.size}
                      mimeType={att.mimeType}
                      variant="other"
                    />
                  )}

                  {/* Note / link / caption text */}
                  {item.content && (
                    <div className="text-sm text-[#141413] dark:text-[#F5F4F0]">
                      <FormattedMessageContent
                        content={item.content}
                        highlightTerm={searchQuery.trim() || undefined}
                        isMine={false}
                        paddingClassName=""
                        showLinkPreview
                      />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Drag-and-drop full screen overlay */}
      {dragActive && (
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center bg-[#2563EB]/12 backdrop-blur-[2px]">
          <div className="rounded-2xl border-2 border-dashed border-[#2563EB] bg-white dark:bg-[#181816] px-8 py-6 text-center shadow-2xl">
            <Upload className="w-8 h-8 text-[#2563EB] mx-auto mb-2" />
            <p className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {t('myDoc.dropToUpload')}
            </p>
          </div>
        </div>
      )}

      {/* Confirm delete modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t('myDoc.deleteTitle')}
        description={t('myDoc.deleteDesc')}
        confirmLabel={deleting ? t('common.deleting') : t('common.delete')}
        danger
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Lightbox preview */}
      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0C0B]/92 p-4"
          onClick={() => setLightboxMedia(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute -top-11 right-0 flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await downloadStoredFile(
                    lightboxMedia.url,
                    lightboxMedia.title || 'document'
                  );
                  if (!ok) showToast(t('myDoc.mediaUnavailable'), 'error');
                }}
                aria-label={t('common.download')}
                className="p-2 rounded-xl bg-[#232320] text-[#F5F4F0] hover:bg-[#32322E] cursor-pointer"
              >
                <Download className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                aria-label={t('chat.closePreview')}
                className="p-2 rounded-xl bg-[#232320] text-[#F5F4F0] hover:bg-[#32322E] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {lightboxMedia.kind === 'video' ? (
              <StoredVideo
                url={lightboxMedia.url}
                controls
                autoPlay
                className="max-h-[82vh] max-w-full rounded-2xl shadow-2xl bg-black"
              />
            ) : (
              <StoredImage
                url={lightboxMedia.url}
                alt={lightboxMedia.title || t('myDoc.title')}
                className="max-h-[82vh] max-w-full rounded-2xl object-contain shadow-2xl"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
