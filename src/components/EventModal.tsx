import { useEffect, useId, useRef, type ReactNode } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import '../styles/admin-forms.css';

export default function EventModal({ title, busy = false, onClose, children, wide = false, closeLabel = 'Close event dialog' }: {
  closeLabel?: string;
  title: string; busy?: boolean; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    element?.showModal(); heading.current?.focus();
    return () => { element?.close(); document.body.style.overflow = overflow; if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={dialog} aria-labelledby={headingId} aria-busy={busy}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className={`admin-form m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-gray-200 bg-white p-0 shadow-xl backdrop:bg-black/40 ${wide ? 'max-w-4xl' : 'max-w-xl'}`}>
    <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-gray-200 bg-white px-5 py-4">
      <h2 ref={heading} tabIndex={-1} id={headingId} className="text-base font-semibold outline-none">{title}</h2>
      <button type="button" aria-label={closeLabel} title="Close" disabled={busy} onClick={onClose}><FontAwesomeIcon icon={faXmark} /></button>
    </header>
    <div className="space-y-4 p-5">{children}</div>
  </dialog>;
}
