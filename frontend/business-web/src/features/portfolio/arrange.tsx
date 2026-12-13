'use client';
// Before and After columns of the showcase editor (provider plan PP8.T2, P-PORT-02 "Before/After media"): a photo is
// dragged to the other column or to another place, and the same moves are buttons for the keyboard and for touch
// (Move to Before/After, Earlier, Later). The board only reports moves; the editor keeps the order and saves it
// (media.attachment_update) with the rest of the draft. The dragged photo is kept in a ref, not only in
// dataTransfer, which some browsers do not let a drop read before the drop.
import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { IconButton } from '@/components/ds/icon-button';
import { useT } from '@/lib/i18n/client';
import type { PhotoRole } from './model';

export interface PhotoBoardProps {
  cols: Record<PhotoRole, readonly string[]>;
  /** A photo is dropped before another (beforeId) or at the end of a column (beforeId null). */
  onDrop: (id: string, to: PhotoRole, beforeId: string | null) => void;
  /** A keyboard move: to the other column's end, or one place earlier or later in its own. */
  onStep: (id: string, move: 'other' | 'earlier' | 'later') => void;
  /** One photo's card (PhotoCheck), by attachment id and its place in its column. */
  render: (id: string, role: PhotoRole, index: number) => ReactNode;
  disabled?: boolean;
}

const ROLES: readonly PhotoRole[] = ['before', 'after'];

/** A board photo's drag type: not text, so a photo dropped on the caption types nothing. */
const PHOTO_TYPE = 'application/x-cpw-photo';

export function PhotoBoard({ cols, onDrop, onStep, render, disabled }: PhotoBoardProps) {
  const t = useT();
  const dragged = useRef<string | null>(null);
  const [over, setOver] = useState<PhotoRole | null>(null);

  const drop = (e: DragEvent, to: PhotoRole, beforeId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    const id = dragged.current ?? e.dataTransfer?.getData(PHOTO_TYPE) ?? null;
    dragged.current = null;
    setOver(null);
    // Only the board's own photos move (text dragged in from the caption is not a photo).
    if (id && !disabled && (cols.before.includes(id) || cols.after.includes(id))) onDrop(id, to, beforeId);
  };

  return (
    <div className="cpw-port-board" data-testid="photo-board">
      {ROLES.map((role) => (
        <section
          key={role}
          className={over === role ? 'cpw-port-col is-over' : 'cpw-port-col'}
          aria-labelledby={`port-col-${role}`}
          data-column={role}
          onDragOver={(e) => {
            if (disabled) return;
            e.preventDefault();
            if (over !== role) setOver(role);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
          }}
          onDrop={(e) => drop(e, role, null)}
        >
          <h4 id={`port-col-${role}`} className="cpw-port-label">
            {t(role === 'before' ? 'provider.photos.before' : 'provider.photos.after')}
          </h4>
          {cols[role].length === 0 ? <p className="cpw-caption cpw-port-col-empty">{t('web.portfolio.arrange.empty')}</p> : null}
          <ol className="cpw-port-photos">
            {cols[role].map((id, i) => (
              <li
                key={id}
                className="cpw-port-photo"
                draggable={!disabled}
                data-attachment={id}
                onDragStart={(e) => {
                  dragged.current = id;
                  // The browser has already put the image's address in the drag (text, link, html): cleared, so a photo
                  // dropped on the caption types nothing.
                  e.dataTransfer?.clearData();
                  e.dataTransfer?.setData(PHOTO_TYPE, id);
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => {
                  dragged.current = null;
                  setOver(null);
                }}
                onDragOver={(e) => {
                  if (disabled) return;
                  e.preventDefault();
                }}
                onDrop={(e) => drop(e, role, id)}
              >
                {render(id, role, i)}
                <div className="cpw-port-photo-moves" role="group" aria-label={t('web.portfolio.arrange.movesLabel', { n: i + 1 })}>
                  <IconButton
                    icon={role === 'before' ? 'next' : 'back'}
                    label={t(role === 'before' ? 'web.portfolio.arrange.toAfter' : 'web.portfolio.arrange.toBefore')}
                    onClick={() => onStep(id, 'other')}
                    data-move="other"
                    disabled={disabled}
                    size={20}
                  />
                  <IconButton
                    icon="up"
                    label={t('web.portfolio.arrange.earlier')}
                    onClick={() => onStep(id, 'earlier')}
                    data-move="earlier"
                    disabled={disabled || i === 0}
                    size={20}
                  />
                  <IconButton
                    icon="down"
                    label={t('web.portfolio.arrange.later')}
                    onClick={() => onStep(id, 'later')}
                    data-move="later"
                    disabled={disabled || i === cols[role].length - 1}
                    size={20}
                  />
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
