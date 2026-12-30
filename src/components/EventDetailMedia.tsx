import { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight, faPlay } from '@fortawesome/free-solid-svg-icons';
import EventModal from './EventModal';
import { EventCoverImage } from './EventCoverInput';
import type { ParticipationEvent } from '../utils/eventParticipation';

export default function EventDetailMedia({ event, inline = false }: { event: ParticipationEvent; inline?: boolean }) {
  const [selected, setSelected] = useState<number | null>(inline ? 0 : null);
  const [playing, setPlaying] = useState(false);
  const cover = event.cover;
  const photos = [...(cover ? [cover] : []), ...(event.gallery || []).filter(photo => photo.fileKey !== cover?.fileKey)];
  const photo = selected === null ? null : photos[selected];
  const videoId = event.videoId && /^[A-Za-z0-9_-]{11}$/.test(event.videoId) ? event.videoId : null;
  return <>
    {inline && photo && (!cover || photos.length > 1) && <section aria-label="Trip gallery" className="space-y-3 border-t border-gray-200 pt-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-semibold text-[#19462b]">Trip gallery</h2>
        {photos.length > 1 && <span className="text-xs text-gray-600">{(selected ?? 0) + 1} / {photos.length}</span>}
      </div>
      <figure aria-live="polite">
        <EventCoverImage src={photo.url} alt={photo.alt || 'Trip photo'} contain className="aspect-video w-full" />
        {photo.alt && <figcaption className="mt-2 text-sm text-gray-600">{photo.alt}</figcaption>}
      </figure>
      {photos.length > 1 && <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
        {photos.map((item, index) => <button key={item.fileKey} type="button" aria-label={`View photo ${index + 1}`}
          title={item.alt || `View photo ${index + 1}`} aria-pressed={index === selected} onClick={() => setSelected(index)}
          className={`!h-auto !w-full !min-h-0 aspect-[4/3] overflow-hidden !p-0 ${index === selected ? 'ring-2 ring-[#044421] ring-offset-2' : ''}`}>
          <EventCoverImage src={item.url} alt="" className="h-full w-full" />
        </button>)}
      </div>}
    </section>}
    {!inline && photos.length > 1 && <section aria-label="Event gallery" className="space-y-2 border-t border-gray-200 pt-4">
      <h4 className="text-sm font-semibold">Photos</h4>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {photos.map((item, index) => <button key={item.fileKey} type="button" className="!w-full !h-auto aspect-video !min-h-0 overflow-hidden !p-0" title={`Enlarge photo ${index + 1}`} aria-label={`Enlarge photo ${index + 1}`} onClick={() => setSelected(index)}>
          <EventCoverImage src={item.url} alt={item.alt || ''} className="h-full w-full" />
        </button>)}
      </div>
    </section>}
    {videoId && <section aria-label="Event video" className="space-y-2">
      {inline ? <h2 className="text-xl font-semibold text-[#19462b]">Trip video</h2> : <h4 className="text-sm font-semibold">Video</h4>}
      {playing ? <iframe className="aspect-video w-full rounded-lg bg-black" src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`} title={`${event.title} video`}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /> :
        <div className="relative overflow-hidden rounded-lg bg-[#19462b]">
          <EventCoverImage src={cover?.url} alt="" fallbackTitle={event.title} className="aspect-video max-h-64 w-full" />
          <div className="absolute inset-0 flex items-center justify-center bg-black/30">
            <button type="button" className="admin-primary-button" onClick={() => setPlaying(true)}><FontAwesomeIcon icon={faPlay} />Play video</button>
          </div>
        </div>}
    </section>}
    {!inline && photo && selected !== null && <EventModal title={`Photo ${selected + 1} of ${photos.length}`} wide onClose={() => setSelected(null)}>
      <EventCoverImage src={photo.url} alt={photo.alt || `Event photo ${selected + 1}`} contain className="aspect-video max-h-[60dvh] w-full" />
      {photo.alt && <p className="break-words text-sm text-gray-600">{photo.alt}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" title="Previous photo" aria-label="Previous photo" disabled={selected === 0} onClick={() => setSelected(selected - 1)}><FontAwesomeIcon icon={faChevronLeft} /></button>
        <button type="button" title="Next photo" aria-label="Next photo" disabled={selected === photos.length - 1} onClick={() => setSelected(selected + 1)}><FontAwesomeIcon icon={faChevronRight} /></button>
      </div>
    </EventModal>}
  </>;
}
