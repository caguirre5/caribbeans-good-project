import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleInfo } from '@fortawesome/free-solid-svg-icons';

export default function AdminFieldLabel({ htmlFor, label, optional = false, help }: {
  htmlFor: string; label: string; optional?: boolean; help?: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 16, top: 16, width: 300 });
  const close = () => setOpen(false);
  const show = () => {
    document.dispatchEvent(new CustomEvent('admin-field-help-open', { detail: id }));
    setOpen(true);
  };
  useEffect(() => {
    if (!help) return;
    const opened = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) close(); };
    document.addEventListener('admin-field-help-open', opened);
    return () => document.removeEventListener('admin-field-help-open', opened);
  }, [id, help]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = button.current?.getBoundingClientRect();
      if (!anchor) return;
      const width = Math.min(320, window.innerWidth - 32);
      const height = popup.current?.getBoundingClientRect().height || 180;
      const below = anchor.bottom + 8;
      setPosition({ width, left: Math.max(16, Math.min(anchor.left, window.innerWidth - width - 16)),
        top: Math.max(16, Math.min(below + height > window.innerHeight - 16 ? anchor.top - height - 8 : below, window.innerHeight - height - 16)) });
    };
    place();
    const outside = (event: PointerEvent) => { if (!button.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { close(); event.stopPropagation(); } };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [open]);
  return <div className="flex min-w-0 items-center gap-1">
    <label htmlFor={htmlFor}><span>{label}{optional && <span className="font-normal text-gray-500"> (optional)</span>}</span></label>
    {help && <button ref={button} type="button" className="admin-field-help-button" aria-label={`About ${label}`} aria-expanded={open}
      aria-describedby={open ? id : undefined} onBlur={close} onClick={() => { if (open) close(); else show(); }}><FontAwesomeIcon icon={faCircleInfo} /></button>}
    {open && createPortal(<div className="admin-form fixed z-[100]" style={position}>
      <div ref={popup} id={id} role="tooltip"
        className="max-h-[calc(100dvh-2rem)] space-y-2 overflow-y-auto rounded-lg border border-gray-200 bg-white p-3 text-xs leading-5 text-gray-700 shadow-lg">{help}</div>
    </div>, button.current?.closest('dialog') || document.body)}
  </div>;
}
