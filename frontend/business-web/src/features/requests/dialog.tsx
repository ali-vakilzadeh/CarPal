'use client';
// A centred modal on the native <dialog> element (PP5; reduced from pwa/src/components/shell/dialog.tsx, modal variant
// only): showModal() gives the top layer, an inert page behind, a focus trap and Esc; closing returns focus to the
// opener. Clicking the scrim closes. The caller owns `open`.
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { IconButton } from '@/components/ds/icon-button';
import { useT } from '@/lib/i18n/client';

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  name,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  name?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!open && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="cpw-dialog"
      aria-labelledby={titleId}
      data-dialog={name}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className="cpw-dialog-frame">
          <div className="cpw-dialog-head">
            <h2 id={titleId} className="cpw-dialog-title">
              {title}
            </h2>
            <IconButton icon="close" label={t('common.actions.close')} onClick={onClose} />
          </div>
          <div className="cpw-dialog-body">{children}</div>
          {footer ? <div className="cpw-dialog-foot">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}
