import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckSquare,
  Copy,
  Edit3,
  FolderLock,
  Forward,
  Info,
  Pin,
  Reply,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { QUICK_REACTIONS } from './EmojiPickerPopover';
import { useLanguage } from '../../contexts/LanguageContext';
import type { ChatMessage } from '../../types/chatly';

export interface MessageActionMenuTarget {
  message: ChatMessage;
  mode: 'popover' | 'sheet';
  anchorRect?: { top: number; bottom: number; left: number; right: number };
  point?: { x: number; y: number };
  showQuickReactions: boolean;
  preview: string;
  isMine: boolean;
  canCopy: boolean;
  canEdit: boolean;
  canSaveToMyDoc: boolean;
  savingToMyDoc?: boolean;
}

interface MessageActionMenuProps {
  target: MessageActionMenuTarget | null;
  onClose: () => void;
  onReact: (msg: ChatMessage, emoji: string) => void;
  onReply: (msg: ChatMessage) => void;
  onCopy: (msg: ChatMessage) => void;
  onSaveToMyDoc: (msg: ChatMessage) => void;
  onForward: (msg: ChatMessage) => void;
  onPin: (msg: ChatMessage) => void;
  onEdit: (msg: ChatMessage) => void;
  onInfo: (msg: ChatMessage) => void;
  onSelectMultiple: (msg: ChatMessage) => void;
  onUnsend: (msg: ChatMessage) => void;
  onDeleteForMe: (msg: ChatMessage) => void;
}

export function MessageActionMenu({
  target,
  onClose,
  onReact,
  onReply,
  onCopy,
  onSaveToMyDoc,
  onForward,
  onPin,
  onEdit,
  onInfo,
  onSelectMultiple,
  onUnsend,
  onDeleteForMe,
}: MessageActionMenuProps) {
  const { t } = useLanguage();
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onScrollOrResize = () => {
      if (target.mode === 'popover') onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [target, onClose]);

  useLayoutEffect(() => {
    if (!target || target.mode !== 'popover') return;
    const el = menuRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const width = el?.offsetWidth || 230;
    const height = el?.offsetHeight || 320;

    let left = margin;
    let top = margin;

    if (target.point) {
      left = target.point.x;
      top = target.point.y;
      if (left + width > vw - margin) left = vw - width - margin;
      if (left < margin) left = margin;
      if (top + height > vh - margin) top = Math.max(margin, target.point.y - height);
    } else if (target.anchorRect) {
      const r = target.anchorRect;
      left = target.isMine ? r.right - width : r.left;
      if (left + width > vw - margin) left = vw - width - margin;
      if (left < margin) left = margin;

      const spaceBelow = vh - r.bottom - margin;
      const spaceAbove = r.top - margin;
      if (spaceBelow >= height || spaceBelow >= spaceAbove) {
        top = Math.min(r.bottom + 6, vh - height - margin);
      } else {
        top = Math.max(margin, r.top - height - 6);
      }
    }

    setCoords({ top: Math.max(margin, top), left: Math.max(margin, left) });
  }, [target]);

  if (!target || typeof document === 'undefined') return null;

  const { message: msg, mode, showQuickReactions, preview, isMine, canCopy, canEdit, canSaveToMyDoc, savingToMyDoc } =
    target;

  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  interface MenuAction {
    key: string;
    label: string;
    icon: typeof Reply;
    onClick: () => void;
    danger?: boolean;
    disabled?: boolean;
  }

  const primaryActions: MenuAction[] = [];
  if (!msg.unsent) {
    primaryActions.push({
      key: 'reply',
      label: t('chat.reply'),
      icon: Reply,
      onClick: () => onReply(msg),
    });
    if (canCopy) {
      primaryActions.push({
        key: 'copy',
        label: t('chat.copy'),
        icon: Copy,
        onClick: () => onCopy(msg),
      });
    }
    if (canSaveToMyDoc) {
      primaryActions.push({
        key: 'save',
        label: t('myDoc.saveFromChatBtn'),
        icon: FolderLock,
        disabled: Boolean(savingToMyDoc),
        onClick: () => onSaveToMyDoc(msg),
      });
    }
    primaryActions.push({
      key: 'forward',
      label: t('chat.forward'),
      icon: Forward,
      onClick: () => onForward(msg),
    });
    primaryActions.push({
      key: 'pin',
      label: t('chat.pin'),
      icon: Pin,
      onClick: () => onPin(msg),
    });
    if (canEdit) {
      primaryActions.push({
        key: 'edit',
        label: t('chat.edit'),
        icon: Edit3,
        onClick: () => onEdit(msg),
      });
    }
    primaryActions.push({
      key: 'info',
      label: t('msgInfo.title'),
      icon: Info,
      onClick: () => onInfo(msg),
    });
  }

  primaryActions.push({
    key: 'select',
    label: t('cw.selectMultiple'),
    icon: CheckSquare,
    onClick: () => onSelectMultiple(msg),
  });

  const destructiveActions: MenuAction[] = [];
  if (isMine && !msg.unsent) {
    destructiveActions.push({
      key: 'unsend',
      label: t('cw.unsend'),
      icon: RotateCcw,
      danger: true,
      onClick: () => onUnsend(msg),
    });
  }
  destructiveActions.push({
    key: 'deleteForMe',
    label: t('cw.deleteForMe'),
    icon: Trash2,
    danger: true,
    onClick: () => onDeleteForMe(msg),
  });

  if (mode === 'sheet') {
    return createPortal(
      <div
        className="fixed inset-0 z-[135] flex items-end justify-center bg-black/45 backdrop-blur-[1px]"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-lg rounded-t-3xl border-t border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] px-3 pt-2 pb-[max(0.875rem,env(safe-area-inset-bottom))] shadow-2xl space-y-2 animate-chatly-in"
        >
          <div className="w-10 h-1 rounded-full bg-[#D5D4CE] dark:bg-[#3A3A35] mx-auto mb-1" />

          {!msg.unsent && (
            <div className="flex items-center justify-around gap-1 px-2 py-2 rounded-2xl bg-[#F4F4F1] dark:bg-[#111110]">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => runAndClose(() => onReact(msg, emoji))}
                  className="text-2xl leading-none p-1.5 rounded-xl active:scale-125 transition-transform cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {preview && (
            <p className="px-2 text-xs text-[#6E6E68] dark:text-[#9A9A92] truncate">
              {preview}
            </p>
          )}

          <div className="max-h-[55vh] overflow-y-auto rounded-2xl border border-[#EFEFEC] dark:border-[#262623] bg-[#FBFBF9] dark:bg-[#121211] divide-y divide-[#EFEFEC] dark:divide-[#242421]">
            {primaryActions.map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.key}
                  type="button"
                  disabled={act.disabled}
                  onClick={() => runAndClose(act.onClick)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-[#141413] dark:text-[#F5F4F0] active:bg-[#EFEFEC] dark:active:bg-[#232320] disabled:opacity-50 text-left cursor-pointer"
                >
                  <Icon className="w-4.5 h-4.5 text-[#575652] dark:text-[#B4B3AC] shrink-0" />
                  <span className="truncate">{act.label}</span>
                </button>
              );
            })}
            {destructiveActions.map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.key}
                  type="button"
                  onClick={() => runAndClose(act.onClick)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-400 active:bg-rose-50 dark:active:bg-rose-950/30 text-left cursor-pointer"
                >
                  <Icon className="w-4.5 h-4.5 shrink-0" />
                  <span className="truncate">{act.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-2xl bg-[#EFEFEC] dark:bg-[#232320] text-sm font-semibold text-[#141413] dark:text-[#F5F4F0] cursor-pointer"
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[135]"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        ref={menuRef}
        style={{ top: coords.top, left: coords.left }}
        onClick={(e) => e.stopPropagation()}
        role="menu"
        className="fixed w-[228px] max-w-[92vw] rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] p-1.5 shadow-2xl animate-chatly-in"
      >
        {showQuickReactions && !msg.unsent && (
          <div className="flex items-center justify-between gap-0.5 px-1.5 py-1.5 mb-1 border-b border-[#EFEFEC] dark:border-[#262623]">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => runAndClose(() => onReact(msg, emoji))}
                className="text-base leading-none p-1 rounded-lg hover:bg-[#F4F4F1] dark:hover:bg-[#232320] hover:scale-115 transition-transform cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-0.5">
          {primaryActions.map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.key}
                type="button"
                role="menuitem"
                disabled={act.disabled}
                onClick={() => runAndClose(act.onClick)}
                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#141413] dark:text-[#F5F4F0] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] disabled:opacity-50 text-left transition-colors cursor-pointer"
              >
                <Icon className="w-3.5 h-3.5 text-[#6E6E68] dark:text-[#9A9A92] shrink-0" />
                <span className="truncate">{act.label}</span>
              </button>
            );
          })}
        </div>

        <div className="my-1 h-px bg-[#EFEFEC] dark:bg-[#262623]" />

        <div className="space-y-0.5">
          {destructiveActions.map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.key}
                type="button"
                role="menuitem"
                onClick={() => runAndClose(act.onClick)}
                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-left transition-colors cursor-pointer"
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{act.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}
