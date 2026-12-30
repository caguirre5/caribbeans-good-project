import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faImage, faUpload, faTrash, faCircleNotch } from '@fortawesome/free-solid-svg-icons';
import AdminFieldLabel from './AdminFieldLabel';
import { prepareDispatchPhoto } from '../utils/orderDispatchPhotos';
import type { EventCoverDraft } from '../utils/eventParticipation';
import defaultCover from '../assets/optimized/roastersFarm-480.webp';

export function EventCoverImage({ src, alt, fallbackTitle, contain = false, className = 'aspect-video w-full' }: {
  src?: string; alt: string; fallbackTitle?: string; contain?: boolean; className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <div className={`relative overflow-hidden rounded-lg bg-gray-50 ${className}`}>
    {src && !failed ? <img src={src} alt={alt} width={1600} height={900} loading="lazy" decoding="async" className={`h-full w-full ${contain ? 'object-contain' : 'object-cover'}`} onError={() => setFailed(true)} /> :
      fallbackTitle ? <div aria-hidden="true" className="relative h-full w-full bg-[#19462b] text-white">
        <img src={defaultCover} alt="" className="absolute inset-y-0 right-0 h-full w-1/2 object-cover" loading="lazy" decoding="async" />
        <div className="relative flex h-full w-1/2 flex-col justify-center gap-1 px-3 py-2">
          <span className="text-[10px] font-semibold text-[#dce8d9]">Caribbean Goods</span>
          <span className="line-clamp-2 break-words text-xs font-semibold sm:text-sm">{fallbackTitle}</span>
        </div>
      </div> : <p role="status" title="Image unavailable" className="flex h-full min-h-8 items-center justify-center p-2 text-gray-500"><FontAwesomeIcon icon={faImage} /><span className="sr-only">Image unavailable</span></p>}
  </div>;
}

export async function prepareEventPhoto(file: File) {
  const prepared = await prepareDispatchPhoto(file);
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The image could not be read.')); reader.readAsDataURL(prepared);
  });
}

export default function EventCoverInput({ value, onChange, onBusyChange, disabled }: {
  value: EventCoverDraft | null; onChange: (cover: EventCoverDraft | null) => void; onBusyChange: (busy: boolean) => void; disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const choose = async (file?: File) => {
    if (!file || preparing) return;
    setError(''); setPreparing(true); onBusyChange(true);
    try {
      const dataUrl = await prepareEventPhoto(file);
      if (mounted.current) onChange({ dataUrl, alt: value?.alt || '' });
    } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'This image could not be prepared.'); }
    finally { if (mounted.current) { setPreparing(false); onBusyChange(false); if (input.current) input.current.value = ''; } }
  };
  return <div className="mt-3 space-y-2">
    <AdminFieldLabel htmlFor="event-cover-file" label="Cover image" optional />
    <p className="text-xs text-gray-500">Public image / JPG, PNG or WebP / Up to 12 MB</p>
    <input ref={input} id="event-cover-file" type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={disabled || preparing}
      onChange={event => void choose(event.target.files?.[0])} aria-describedby={error ? 'event-cover-error' : undefined} />
    <div className="grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-[200px_minmax(0,1fr)]">
      {value && <EventCoverImage src={'dataUrl' in value ? value.dataUrl : value.url} alt={value.alt || 'Event cover preview'} />}
      <div className={`min-w-0 space-y-2 ${value ? '' : 'sm:col-span-2'}`}>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={disabled || preparing} onClick={() => input.current?.click()}><FontAwesomeIcon icon={preparing ? faCircleNotch : faUpload} spin={preparing} />{preparing ? 'Preparing image...' : value ? 'Replace image' : 'Choose image'}</button>
          {value && <button type="button" disabled={disabled || preparing} title="Remove cover image" aria-label="Remove cover image" onClick={() => { setError(''); onChange(null); }}><FontAwesomeIcon icon={faTrash} /></button>}
        </div>
        {value && <div className="space-y-1"><AdminFieldLabel htmlFor="event-cover-alt" label="Image description" optional />
          <input id="event-cover-alt" value={value.alt} disabled={disabled || preparing} maxLength={200} placeholder="e.g. Coffee cupping" onChange={event => onChange({ ...value, alt: event.target.value })} /></div>}
        {error && <p id="event-cover-error" role="alert" className="text-xs text-red-700">{error}</p>}
        {preparing && <p role="status" className="text-xs text-gray-500">Preparing cover image...</p>}
      </div>
    </div>
  </div>;
}
