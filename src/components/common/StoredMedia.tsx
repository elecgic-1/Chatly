import { useEffect, useState } from 'react';
import {
  ImageOff,
  Loader2,
  FileText,
  FileCode2,
  Download,
  VideoOff,
  Eye,
} from 'lucide-react';
import {
  downloadStoredFile,
  resolveStoredMediaUrl,
  useStoredMediaUrl,
} from '../../services/storage/firestoreFileStore';
import { formatFileSize } from '../../utils/validation';
import {
  getTextFileLanguageLabel,
  isPreviewableTextFile,
  isSyntaxHighlightable,
  PREVIEW_TEXT_READ_BYTES_LIMIT,
} from '../../utils/textFilePreview';
import { useLanguage } from '../../contexts/LanguageContext';
import { TextFilePreviewModal } from './TextFilePreviewModal';
import { PdfPreviewModal } from './PdfPreviewModal';

interface StoredImageProps {
  url: string;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  compact?: boolean;
  draggable?: boolean;
}

export function StoredImage({
  url,
  alt,
  className = '',
  fallbackClassName = '',
  compact = false,
  draggable,
}: StoredImageProps) {
  const { language } = useLanguage();
  const { resolvedUrl, loading, missing } = useStoredMediaUrl(url);
  const [imgError, setImgError] = useState(false);

  if (loading) {
    return (
      <div
        className={`flex items-center justify-center bg-[#EFEFEC] dark:bg-[#232320] text-[#9A9A92] animate-pulse ${
          compact ? 'w-full h-full' : 'w-56 h-40 rounded-2xl'
        } ${fallbackClassName}`}
      >
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }

  if (missing || imgError || !resolvedUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-[#EFEFEC] dark:bg-[#20201D] border border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] ${
          compact ? 'w-full h-full p-2' : 'w-56 h-36 px-4 py-3 rounded-2xl'
        } ${fallbackClassName}`}
      >
        <ImageOff className={compact ? 'w-4 h-4 opacity-70' : 'w-5 h-5 opacity-70'} />
        {!compact && (
          <span className="text-[11px] font-medium text-center leading-snug">
            {language === 'vi'
              ? 'Ảnh đã hết hạn trên server'
              : 'Image expired on server'}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      draggable={draggable}
      onError={() => setImgError(true)}
      className={className}
    />
  );
}

interface StoredVideoProps {
  url: string;
  controls?: boolean;
  autoPlay?: boolean;
  className?: string;
  compact?: boolean;
  controlsList?: string;
}

export function StoredVideo({
  url,
  controls = true,
  autoPlay = false,
  className = '',
  compact = false,
  controlsList,
}: StoredVideoProps) {
  const { language } = useLanguage();
  const { resolvedUrl, loading, missing } = useStoredMediaUrl(url);
  const [vidError, setVidError] = useState(false);

  if (loading) {
    return (
      <div
        className={`flex items-center justify-center bg-[#181816] text-[#9A9A92] ${
          compact ? 'w-full h-full' : 'w-64 h-44 rounded-2xl'
        }`}
      >
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  if (missing || vidError || !resolvedUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-[#EFEFEC] dark:bg-[#20201D] border border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] ${
          compact ? 'w-full h-full p-2' : 'w-60 h-36 px-4 py-3 rounded-2xl'
        }`}
      >
        <VideoOff className={compact ? 'w-4 h-4 opacity-70' : 'w-5 h-5 opacity-70'} />
        {!compact && (
          <span className="text-[11px] font-medium text-center leading-snug">
            {language === 'vi'
              ? 'Video đã hết hạn trên server'
              : 'Video expired on server'}
          </span>
        )}
      </div>
    );
  }

  return (
    <video
      src={resolvedUrl}
      controls={controls}
      autoPlay={autoPlay}
      controlsList={controlsList}
      onError={() => setVidError(true)}
      className={className}
    />
  );
}

interface StoredFileButtonProps {
  url: string;
  name: string;
  size: number;
  mimeType?: string;
  variant?: 'mine' | 'other' | 'panel';
  onMissing?: () => void;
}

export function StoredFileButton({
  url,
  name,
  size,
  mimeType,
  variant = 'other',
  onMissing,
}: StoredFileButtonProps) {
  const { language, t } = useLanguage();
  const [downloading, setDownloading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [snippet, setSnippet] = useState<string | null>(null);

  const previewable = isPreviewableTextFile(name, mimeType);
  const isPdf =
    (mimeType || '').split(';')[0].trim().toLowerCase() === 'application/pdf' ||
    name.trim().toLowerCase().endsWith('.pdf');
  const isCode = previewable && isSyntaxHighlightable(name);
  const languageLabel = previewable ? getTextFileLanguageLabel(name, mimeType) : isPdf ? 'PDF' : '';

  useEffect(() => {
    if (!previewable || variant === 'panel' || size > PREVIEW_TEXT_READ_BYTES_LIMIT) {
      setSnippet(null);
      return;
    }

    let cancelled = false;
    const loadSnippet = async () => {
      try {
        const resolved = await resolveStoredMediaUrl(url);
        if (!resolved || cancelled) return;
        const resp = await fetch(resolved);
        if (!resp.ok || cancelled) return;
        const raw = await resp.text();
        if (cancelled || !raw || raw.includes('\u0000')) return;
        const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const previewLines = normalized.split('\n').slice(0, 4).join('\n');
        const trimmed =
          previewLines.length > 220
            ? `${previewLines.slice(0, 220)}…`
            : normalized.split('\n').length > 4
              ? `${previewLines}\n…`
              : previewLines;
        setSnippet(trimmed);
      } catch {
        // Inline snippet is best-effort; modal handles explicit errors cleanly
      }
    };

    void loadSnippet();
    return () => {
      cancelled = true;
    };
  }, [url, previewable, variant, size]);

  const handleDownload = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (downloading) return;
    setDownloading(true);
    setFailed(false);
    try {
      const ok = await downloadStoredFile(url, name);
      if (!ok) {
        setFailed(true);
        onMissing?.();
      }
    } catch {
      setFailed(true);
      onMissing?.();
    } finally {
      setDownloading(false);
    }
  };

  const styles =
    variant === 'mine'
      ? 'bg-black/15 border-white/25 text-white hover:bg-black/25'
      : variant === 'panel'
        ? 'bg-[#FFFFFF] dark:bg-[#181816] border-[#E4E4E0] dark:border-[#282825] text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
        : 'bg-[#F7F7F5] dark:bg-[#111110] border-[#E4E4E0] dark:border-[#2C2C28] text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]';

  if (!previewable && !isPdf) {
    return (
      <button
        type="button"
        onClick={() => void handleDownload()}
        className={`w-full flex items-center gap-3 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${styles}`}
      >
        <FileText
          className={`w-4 h-4 shrink-0 ${
            variant === 'mine' ? 'text-white/90' : 'text-[#2563EB] dark:text-[#60A5FA]'
          }`}
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium truncate">{name}</p>
          <p className="text-[11px] opacity-75 tabular-nums font-mono">
            {failed
              ? language === 'vi'
                ? 'Tệp không khả dụng'
                : 'File unavailable'
              : formatFileSize(size)}
          </p>
        </div>
        {downloading ? (
          <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
        ) : (
          <Download className="w-4 h-4 shrink-0 opacity-80" />
        )}
      </button>
    );
  }

  return (
    <>
      <div
        className={`w-full rounded-xl border transition-colors overflow-hidden ${styles}`}
      >
        <div className="flex items-center gap-2.5 p-2.5">
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="min-w-0 flex-1 flex items-center gap-2.5 text-left cursor-pointer"
            title={t('preview.clickToPreview')}
          >
            {isCode ? (
              <FileCode2
                className={`w-4 h-4 shrink-0 ${
                  variant === 'mine' ? 'text-white/95' : 'text-[#2563EB] dark:text-[#60A5FA]'
                }`}
              />
            ) : (
              <FileText
                className={`w-4 h-4 shrink-0 ${
                  variant === 'mine' ? 'text-white/95' : 'text-[#2563EB] dark:text-[#60A5FA]'
                }`}
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="text-xs font-medium truncate">{name}</p>
                <span
                  className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide ${
                    variant === 'mine'
                      ? 'bg-white/20 text-white'
                      : 'bg-[#EFEFEC] dark:bg-[#242421] text-[#575652] dark:text-[#B4B3AC]'
                  }`}
                >
                  {languageLabel}
                </span>
              </div>
              <p className="text-[11px] opacity-75 tabular-nums font-mono">
                {failed
                  ? language === 'vi'
                    ? 'Tệp không khả dụng'
                    : 'File unavailable'
                  : formatFileSize(size)}
              </p>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              aria-label={t('preview.openAction')}
              title={t('preview.openAction')}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                variant === 'mine'
                  ? 'hover:bg-white/20 text-white'
                  : 'hover:bg-[#E4E4E0]/70 dark:hover:bg-[#2C2C28] text-[#2563EB] dark:text-[#60A5FA]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => void handleDownload(e)}
              disabled={downloading}
              aria-label={t('common.download')}
              title={t('common.download')}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                variant === 'mine'
                  ? 'hover:bg-white/20 text-white'
                  : 'hover:bg-[#E4E4E0]/70 dark:hover:bg-[#2C2C28] opacity-85'
              }`}
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {snippet && variant !== 'panel' && (
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className={`w-full block text-left px-3 py-2 border-t font-mono text-[11px] leading-[1.45] overflow-hidden cursor-pointer ${
              variant === 'mine'
                ? 'border-white/15 bg-black/20 text-white/90 hover:bg-black/30'
                : 'border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#0D0D0C] text-[#32322F] dark:text-[#D8D7D0] hover:bg-[#FAFAF8] dark:hover:bg-[#161614]'
            }`}
            title={t('preview.clickToPreview')}
          >
            <pre className="whitespace-pre-wrap break-words line-clamp-4 m-0 font-mono">
              {snippet}
            </pre>
          </button>
        )}
      </div>

      {isPdf ? (
        <PdfPreviewModal
          open={previewOpen}
          fileName={name}
          fileSize={size}
          url={url}
          onClose={() => setPreviewOpen(false)}
          onMissing={onMissing}
        />
      ) : (
        <TextFilePreviewModal
          open={previewOpen}
          fileName={name}
          fileSize={size}
          mimeType={mimeType}
          url={url}
          onClose={() => setPreviewOpen(false)}
          onMissing={onMissing}
        />
      )}
    </>
  );
}
