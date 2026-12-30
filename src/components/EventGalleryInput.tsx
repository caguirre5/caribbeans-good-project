import { useId, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faImage, faTrash, faChevronLeft, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { EventCoverImage, prepareEventPhoto } from './EventCoverInput';
import { MAX_EVENT_PHOTOS, type EventCoverDraft } from '../utils/eventParticipation';

export default function EventGalleryInput({ gallery, onChange, videoUrl, onVideoChange, onBusyChange }: {
  gallery: EventCoverDraft[]; onChange: (photos: EventCoverDraft[]) => void;
  videoUrl: string; onVideoChange: (value: string) => void; onBusyChange: (value: boolean) => void;
}) {
  const id = useId(), fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = async (files: FileList | null) => {
    const selected = Array.from(files || []);
    if (fileInput.current) fileInput.current.value = '';
    if (!selected.length || busy) return;
    setError('');
    if (gallery.length + selected.length > MAX_EVENT_PHOTOS) { setError(`Choose up to ${MAX_EVENT_PHOTOS} gallery photos.`); return; }
    setBusy(true); onBusyChange(true);
    try {
      const next = [...gallery];
      for (const file of selected) {
        const dataUrl = await prepareEventPhoto(file);
        if (!next.some(photo => 'dataUrl' in photo && photo.dataUrl === dataUrl)) next.push({ dataUrl, alt: '' });
      }
      onChange(next);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The photos could not be prepared.'); }
    finally { setBusy(false); onBusyChange(false); }
  };
  const move = (from: number, to: number) => {
    const next = [...gallery]; [next[from], next[to]] = [next[to], next[from]]; onChange(next);
  };
  return <div className="mt-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={`${id}-photos`}>Gallery photos (optional)</label>
      <span className="text-xs text-gray-500">{gallery.length} / {MAX_EVENT_PHOTOS}</span>
    </div>
    {gallery.length > 0 && <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {gallery.map((photo, index) => <li className="min-w-0 space-y-2 border-b border-gray-200 pb-3" key={'fileKey' in photo ? photo.fileKey : index}>
        <EventCoverImage src={'dataUrl' in photo ? photo.dataUrl : photo.url} alt={photo.alt || `Gallery photo ${index + 1}`} />
        <label>Photo {index + 1} description (optional)<input maxLength={200} value={photo.alt} onChange={event => onChange(gallery.map((item, i) => i === index ? { ...item, alt: event.target.value } : item))} /></label>
        <div className="flex gap-2">
          <button type="button" title="Move photo earlier" aria-label={`Move photo ${index + 1} earlier`} disabled={index === 0} onClick={() => move(index, index - 1)}><FontAwesomeIcon icon={faChevronLeft} /></button>
          <button type="button" title="Move photo later" aria-label={`Move photo ${index + 1} later`} disabled={index === gallery.length - 1} onClick={() => move(index, index + 1)}><FontAwesomeIcon icon={faChevronRight} /></button>
          <button type="button" title="Remove photo" aria-label={`Remove gallery photo ${index + 1}`} onClick={() => { setError(''); onChange(gallery.filter((_, i) => i !== index)); }}><FontAwesomeIcon icon={faTrash} /></button>
        </div>
      </li>)}
    </ul>}
    <input ref={fileInput} id={`${id}-photos`} type="file" multiple accept="image/jpeg,image/png,image/webp" className="hidden" onChange={event => void change(event.target.files)} />
    <button type="button" disabled={busy || gallery.length >= MAX_EVENT_PHOTOS} onClick={() => fileInput.current?.click()}><FontAwesomeIcon icon={faImage} />{busy ? 'Preparing photos...' : 'Add photos'}</button>
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    <label>YouTube video link (optional)<input type="url" value={videoUrl} maxLength={500} placeholder="https://www.youtube.com/watch?v=..." onChange={event => onVideoChange(event.target.value)} /></label>
  </div>;
}
