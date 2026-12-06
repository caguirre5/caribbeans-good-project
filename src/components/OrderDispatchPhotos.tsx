import { useEffect, useRef, useState } from "react";
import { getAuth } from "firebase/auth";
import { doc, getFirestore, onSnapshot } from "firebase/firestore";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCamera, faUpload, faXmark, faSpinner, faRotateRight, faExpand } from "@fortawesome/free-solid-svg-icons";
import { createDispatchPhotoApi, isDispatchPhoto, prepareDispatchPhoto, type DispatchPhoto } from "../utils/orderDispatchPhotos";

export const orderPhotosEnabled = import.meta.env.VITE_ORDER_PHOTOS_ENABLED === "true";
export const orderPhotoApi = createDispatchPhotoApi({
  endpoint: import.meta.env.VITE_FULL_ENDPOINT || "",
  getToken: async () => {
    const user = getAuth().currentUser;
    if (!user) throw new Error("Please sign in again.");
    return user.getIdToken();
  },
});
export type PhotoDraft = { id: string; cycleId: string; file: File };
const Spinner = () => <FontAwesomeIcon icon={faSpinner} spin aria-hidden="true" />;

export function OrderPhotoPicker({ value, onChange, disabled, cycleId, onBusy }: {
  value: PhotoDraft | null; onChange: (value: PhotoDraft | null) => void; disabled: boolean;
  cycleId?: string | null; onBusy: (busy: boolean) => void;
}) {
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!value) { setPreview(""); return; }
    const url = URL.createObjectURL(value.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);
  const choose = async (file?: File) => {
    if (!file || busy || disabled) return;
    setBusy(true); onBusy(true); setError(""); onChange(null);
    try {
      const prepared = await prepareDispatchPhoto(file);
      if (mounted.current) onChange({ id: crypto.randomUUID(), cycleId: cycleId || crypto.randomUUID(), file: prepared });
    } catch (error) { if (mounted.current) setError(error instanceof Error ? error.message : "This photo could not be opened."); }
    finally { if (mounted.current) { setBusy(false); onBusy(false); } }
  };
  return <section className="mb-4 border-t border-gray-200 pt-3" aria-label="Order photo">
    <div className="mb-2 flex items-center justify-between gap-2 text-sm">
      <span className="font-semibold text-gray-800">Order photo</span><span className="text-xs text-gray-500">Optional</span>
    </div>
    {preview && <div className="relative mb-2">
      <img src={preview} alt="Order photo preview" className="h-36 w-full rounded-md border border-gray-200 bg-gray-50 object-contain" />
      <button type="button" aria-label="Remove photo" title="Remove photo" disabled={disabled || busy} onClick={() => onChange(null)} className="absolute right-2 top-2 h-8 w-8 rounded-md border bg-white text-gray-600 disabled:opacity-50"><FontAwesomeIcon icon={faXmark} /></button>
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      {[{ camera: false, label: value ? "Replace photo" : "Choose photo", icon: faUpload }, { camera: true, label: "Take photo", icon: faCamera }].map(option =>
        <label key={option.label} className={`inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm text-[#174B3D] focus-within:ring-2 focus-within:ring-[#174B3D] ${disabled || busy ? "cursor-wait opacity-50" : "cursor-pointer hover:bg-gray-50"}`}>
          <FontAwesomeIcon icon={option.icon} />{option.label}
          <input className="sr-only" type="file" aria-label={option.label} accept="image/jpeg,image/png,image/webp" capture={option.camera ? "environment" : undefined} disabled={disabled || busy} onChange={event => { void choose(event.target.files?.[0]); event.target.value = ""; }} />
        </label>)}
      {busy && <span role="status" className="text-xs text-gray-600"><Spinner /> Preparing photo...</span>}
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </section>;
}

function PhotoPreviewModal({ photo, onClose }: { photo: DispatchPhoto; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = "hidden";
    element?.showModal();
    return () => {
      element?.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return <dialog ref={dialog} aria-label="Order photo preview"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    className="m-auto w-[calc(100%-2rem)] max-w-5xl rounded-lg border-0 bg-white p-3 shadow-xl backdrop:bg-black/75">
    <div className="mb-2 flex items-center justify-between gap-3">
      <span className="text-sm font-semibold text-[#174B3D]">Order photo</span>
      <button type="button" onClick={onClose} title="Close photo" aria-label="Close photo" className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:bg-gray-50">
        <FontAwesomeIcon icon={faXmark} />
      </button>
    </div>
    <img src={photo.url} alt="Order photo enlarged" className="max-h-[80dvh] min-h-40 w-full rounded-md bg-gray-50 object-contain" />
  </dialog>;
}

function PhotoThumbnail({ photo }: { photo: DispatchPhoto }) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (error) return <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-gray-500">
    <span>Photo unavailable</span>
    <button type="button" title="Retry photo" aria-label="Retry photo" onClick={() => { setError(false); setAttempt(value => value + 1); }} className="h-9 w-9 rounded-md border"><FontAwesomeIcon icon={faRotateRight} /></button>
  </div>;
  return <>
    <button type="button" onClick={() => setExpanded(true)} title="Enlarge order photo" aria-label="Enlarge order photo"
      className="relative block h-40 w-full overflow-hidden rounded-md border border-gray-200 bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#174B3D]">
      <img key={attempt} src={photo.url} alt="Order preparation" onError={() => setError(true)} className="h-full w-full object-contain" />
      <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-[#174B3D]"><FontAwesomeIcon icon={faExpand} /></span>
    </button>
    {expanded && <PhotoPreviewModal photo={photo} onClose={() => setExpanded(false)} />}
  </>;
}

function useOrderPhotos(orderId: string) {
  const [order, setOrder] = useState<{ status: string; activeId?: string; cycleId?: string; photos: DispatchPhoto[] } | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => onSnapshot(doc(getFirestore(), "orders", orderId), snapshot => {
    const data = snapshot.exists() ? snapshot.data() : null;
    setOrder(data ? { status: data.status, activeId: data.activeDispatchPhotoId, cycleId: data.dispatchCycleId,
      photos: Array.isArray(data.preparationPhotos) ? data.preparationPhotos.filter(isDispatchPhoto) : [] } : null);
    setLoading(false); setError(false);
  }, () => { setOrder(null); setLoading(false); setError(true); }), [orderId]);
  return { order, loading, error };
}

export function OrderCurrentPhoto({ orderId }: { orderId: string }) {
  const { order, error } = useOrderPhotos(orderId);
  const photo = order?.status === "handoff" ? order.photos.find(value => value.id === order.activeId && value.cycleId === order.cycleId) : null;
  if (error) return <p role="alert" className="mb-4 text-sm text-red-700">The order photo could not be loaded.</p>;
  if (!photo) return null;
  return <section className="mb-6 border-t border-gray-200 pt-4" aria-label="Current order photo">
    <h3 className="mb-3 text-sm font-semibold text-gray-800">Order photo</h3>
    <div className="max-w-md"><PhotoThumbnail key={photo.id} photo={photo} /></div>
  </section>;
}

export function OrderPhotoHistory({ orderId, activePhotoId }: { orderId: string; activePhotoId?: string | null }) {
  const { order, loading, error } = useOrderPhotos(orderId);
  const photos = [...(order?.photos || [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return <section className="mb-6 border-t border-gray-200 pt-4" aria-label="Order photo history">
    <h3 className="mb-3 text-sm font-semibold text-gray-800">Preparation photos</h3>
    {loading ? <p role="status" className="text-sm text-gray-500"><Spinner /> Loading photos...</p> : <>
      {!photos.length && !error && <p className="text-sm text-gray-500">No photos attached.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{photos.map(photo => <article key={photo.id} className="min-w-0 rounded-md border border-gray-200 p-2">
        <PhotoThumbnail photo={photo} />
        <div className="mt-2 flex items-center justify-between gap-2 text-xs">
          <span className={photo.id === activePhotoId ? "font-semibold text-emerald-800" : "text-gray-500"}>{photo.id === activePhotoId ? "Current dispatch" : "History"}</span>
          <time className="text-gray-500">{new Date(photo.createdAt).toLocaleDateString("en-GB")}</time>
        </div>
      </article>)}</div>
    </>}
    {error && <p role="alert" className="mt-2 text-sm text-red-700">The order photos could not be loaded.</p>}
  </section>;
}
