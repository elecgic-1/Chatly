import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  Copy,
  FolderLock,
  Maximize2,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { useLanguage } from '../../contexts/LanguageContext';
import { useToast } from '../../contexts/ToastContext';

export interface ScreenCapturePayload {
  dataUrl: string;
  width: number;
  height: number;
}

interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ScreenCaptureCropModalProps {
  capture: ScreenCapturePayload | null;
  onConfirmFile: (file: File) => void;
  onSaveToMyDoc?: (file: File) => void;
  onRetake: () => void;
  onClose: () => void;
}

export function ScreenCaptureCropModal({
  capture,
  onConfirmFile,
  onSaveToMyDoc,
  onRetake,
  onClose,
}: ScreenCaptureCropModalProps) {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [selection, setSelection] = useState<NormalizedRect | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setSelection(null);
    setCopied(false);
    setBusy(false);
    dragOriginRef.current = null;
  }, [capture?.dataUrl]);

  const toNormalizedPoint = useCallback((clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x, y };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || busy) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = pt;
    setSelection({ x: pt.x, y: pt.y, w: 0, h: 0 });
    setCopied(false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    const x = Math.min(origin.x, pt.x);
    const y = Math.min(origin.y, pt.y);
    const w = Math.abs(pt.x - origin.x);
    const h = Math.abs(pt.y - origin.y);
    setSelection({ x, y, w, h });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragOriginRef.current = null;
    setSelection((prev) => {
      if (!prev || prev.w < 0.015 || prev.h < 0.015) {
        return null;
      }
      return prev;
    });
  };

  const buildCroppedCanvas = useCallback(async (): Promise<HTMLCanvasElement | null> => {
    if (!capture) return null;
    const img = imgRef.current;
    if (!img) return null;
    if (!img.complete) {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Failed to load screenshot'));
      });
    }
    const natW = img.naturalWidth || capture.width || 1;
    const natH = img.naturalHeight || capture.height || 1;

    const activeRect =
      selection && selection.w >= 0.015 && selection.h >= 0.015
        ? selection
        : { x: 0, y: 0, w: 1, h: 1 };

    const sx = Math.max(0, Math.min(natW - 1, Math.round(activeRect.x * natW)));
    const sy = Math.max(0, Math.min(natH - 1, Math.round(activeRect.y * natH)));
    const sw = Math.max(1, Math.min(natW - sx, Math.round(activeRect.w * natW)));
    const sh = Math.max(1, Math.min(natH - sy, Math.round(activeRect.h * natH)));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return canvas;
  }, [capture, selection]);

  const handleCopy = useCallback(async () => {
    if (busy || !capture) return;
    setBusy(true);
    try {
      const canvas = await buildCroppedCanvas();
      if (!canvas) return;
      if (window.chatlyDesktop?.copyImageDataUrl) {
        const dataUrl = canvas.toDataURL('image/png');
        const ok = await window.chatlyDesktop.copyImageDataUrl(dataUrl);
        if (ok) {
          setCopied(true);
          showToast(t('screenshot.copiedToast'), 'success');
          return;
        }
      }
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
        if (blob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          setCopied(true);
          showToast(t('screenshot.copiedToast'), 'success');
        }
      }
    } catch {
      showToast(t('common.error'), 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, capture, buildCroppedCanvas, showToast, t]);

  const handleSendToChat = useCallback(async () => {
    if (busy || !capture) return;
    setBusy(true);
    try {
      const canvas = await buildCroppedCanvas();
      if (!canvas) return;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) return;
      const file = new File([blob], `screenshot-${Date.now()}.png`, {
        type: 'image/png',
      });
      onConfirmFile(file);
    } finally {
      setBusy(false);
    }
  }, [busy, capture, buildCroppedCanvas, onConfirmFile]);

  const handleSaveToMyDoc = useCallback(async () => {
    if (busy || !capture || !onSaveToMyDoc) return;
    setBusy(true);
    try {
      const canvas = await buildCroppedCanvas();
      if (!canvas) return;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) return;
      const file = new File([blob], `screenshot-${Date.now()}.png`, {
        type: 'image/png',
      });
      onSaveToMyDoc(file);
    } finally {
      setBusy(false);
    }
  }, [busy, capture, buildCroppedCanvas, onSaveToMyDoc]);

  useEffect(() => {
    if (!capture) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter' && !busy) {
        e.preventDefault();
        void handleSendToChat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [capture, busy, onClose, handleSendToChat]);

  if (!capture || typeof document === 'undefined') return null;

  const activeRect =
    selection && selection.w >= 0.015 && selection.h >= 0.015 ? selection : null;
  const displayWidth = activeRect
    ? Math.max(1, Math.round(activeRect.w * capture.width))
    : capture.width;
  const displayHeight = activeRect
    ? Math.max(1, Math.round(activeRect.h * capture.height))
    : capture.height;

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex flex-col bg-black/92 text-[#F5F4F0] backdrop-blur-xs select-none"
      role="dialog"
      aria-modal="true"
      aria-label={t('screenshot.modalTitle')}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/10 bg-[#141413]/90">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#2563EB]/20 text-[#60A5FA] flex items-center justify-center shrink-0">
            <Camera className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{t('screenshot.modalTitle')}</p>
            <p className="text-[11px] text-[#9A9A92] truncate">{t('screenshot.dragHint')}</p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-1.5">
          <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-white/8 text-[#C8C7C0] tabular-nums">
            {displayWidth} × {displayHeight} px
          </span>

          <button
            type="button"
            disabled={busy}
            onClick={() => setSelection({ x: 0, y: 0, w: 1, h: 1 })}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            {t('screenshot.fullScreen')}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onRetake}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t('screenshot.retake')}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {t('screenshot.copy')}
          </button>

          {onSaveToMyDoc && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveToMyDoc}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <FolderLock className="w-3.5 h-3.5 text-[#60A5FA]" />
              {t('screenshot.saveToMyDoc')}
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleSendToChat}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {t('screenshot.sendToChat')}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-[#9A9A92] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Interactive Crop Canvas Area */}
      <div className="flex-1 flex items-center justify-center p-4 overflow-hidden">
        <div
          ref={stageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="relative inline-block max-w-full max-h-full cursor-crosshair touch-none shadow-2xl rounded-lg overflow-hidden border border-white/15"
        >
          <img
            ref={imgRef}
            src={capture.dataUrl}
            alt={t('screenshot.modalTitle')}
            draggable={false}
            className="block max-w-full max-h-[calc(100vh-110px)] object-contain pointer-events-none"
          />

          {/* Dimmed backdrop around active crop selection */}
          {selection && selection.w > 0.005 && selection.h > 0.005 && (
            <>
              {/* Top mask */}
              <div
                className="absolute left-0 right-0 top-0 bg-black/55 pointer-events-none"
                style={{ height: `${selection.y * 100}%` }}
              />
              {/* Bottom mask */}
              <div
                className="absolute left-0 right-0 bottom-0 bg-black/55 pointer-events-none"
                style={{ top: `${(selection.y + selection.h) * 100}%` }}
              />
              {/* Left mask */}
              <div
                className="absolute left-0 bg-black/55 pointer-events-none"
                style={{
                  top: `${selection.y * 100}%`,
                  height: `${selection.h * 100}%`,
                  width: `${selection.x * 100}%`,
                }}
              />
              {/* Right mask */}
              <div
                className="absolute right-0 bg-black/55 pointer-events-none"
                style={{
                  top: `${selection.y * 100}%`,
                  height: `${selection.h * 100}%`,
                  left: `${(selection.x + selection.w) * 100}%`,
                }}
              />
              {/* Selection frame */}
              <div
                className="absolute border-2 border-[#3B82F6] shadow-[0_0_0_1px_rgba(255,255,255,0.5)] pointer-events-none"
                style={{
                  left: `${selection.x * 100}%`,
                  top: `${selection.y * 100}%`,
                  width: `${selection.w * 100}%`,
                  height: `${selection.h * 100}%`,
                }}
              >
                <span className="absolute -top-1.5 -left-1.5 w-3 h-3 rounded-xs bg-white border border-[#2563EB]" />
                <span className="absolute -top-1.5 -right-1.5 w-3 h-3 rounded-xs bg-white border border-[#2563EB]" />
                <span className="absolute -bottom-1.5 -left-1.5 w-3 h-3 rounded-xs bg-white border border-[#2563EB]" />
                <span className="absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-xs bg-white border border-[#2563EB]" />
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
