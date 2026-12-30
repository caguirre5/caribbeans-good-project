import Loader from '../../../components/Loader';
import { BulkEmailResult } from '../../../components/BulkEmailHistory';
import { startBulkEmail, runBulkEmailJob, bulkEmailSucceeded, bulkEmailProblem, type BulkEmailJob } from '../../../utils/bulkEmail';
import { finishEventPublication } from '../../../utils/eventPublication';
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  getFirestore,
  collection,
  getDocs,
  doc,
  query,
  orderBy,
} from "firebase/firestore";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faPlus,
  faTrash,
  faPen,
  faXmark,
  faCalendarDays,
  faLocationDot,
  faBullhorn,
  faStar,
  faClock,
  faTag,
  faPaperPlane,
  faBell,
  faPause,
  faUsers,
  faPlane,
} from "@fortawesome/free-solid-svg-icons";
import useEventMutation from '../../../hooks/useEventMutation';
import EventParticipationFields from '../../../components/EventParticipationFields';
import EventParticipants from '../../../components/EventParticipants';
import EventModal from '../../../components/EventModal';
import EventMutationFeedback from '../../../components/EventMutationFeedback';
import AdminFieldLabel from '../../../components/AdminFieldLabel';
import EventCoverInput, { EventCoverImage } from '../../../components/EventCoverInput';
import EventGalleryInput from '../../../components/EventGalleryInput';
import EventAudienceFields from '../../../components/EventAudienceFields';
import { defaultParticipation, defaultTripParticipation, newOriginTrip, eventEmailNotice, type ParticipationConfig, type EventOperation, type EventCover, type EventCoverDraft, type OriginTrip, type EventAudience } from '../../../utils/eventParticipation';
import '../../../styles/admin-forms.css';

type EventStatus = "draft" | "published" | "cancelled";

type CompanyEventDoc = {
  id: string;
  title: string;
  description?: string | null;
  location?: string | null;

  // Timed events
  startAt?: any; // Timestamp
  endAt?: any | null; // Timestamp

  // All-day events
  isAllDay?: boolean | null;
  startDate?: string | null; // "YYYY-MM-DD"
  endDate?: string | null; // "YYYY-MM-DD" (optional)

  // UI tag badge
  tag?: string | null; // e.g. "Seasonal"

  status: EventStatus;
  isPinned?: boolean | null;
  createdAt?: any;
  updatedAt?: any;
  participation?: ParticipationConfig;
  participationRevision?: number;
  participantCount?: number;
  cover?: EventCover | null;
  gallery?: EventCover[];
  videoId?: string | null;
  trip?: OriginTrip | null;
  audience?: EventAudience | null;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

const safeStr = (v: any) => (v == null ? "" : String(v));

const tsToDate = (t: any): Date | null => {
  try {
    if (!t) return null;
    const s = t.seconds ?? t._seconds;
    if (typeof s !== "number") return null;
    return new Date(s * 1000);
  } catch {
    return null;
  }
};

const toLocalDateTimeInput = (d: Date) => {
  const yyyy = d.getFullYear();
  const mm = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mi = pad2(d.getMinutes());
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
};

const fromLocalDateTimeInput = (v: string): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

const todayDateInput = () => {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  return `${yyyy}-${mm}-${dd}`;
};

const parseISODate = (iso: string): Date | null => {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map((x) => Number(x));
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d);
  return isNaN(dt.getTime()) ? null : dt;
};

const formatDateOnly = (d: Date) =>
  d.toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "2-digit",
  });

const formatDateTime = (d: Date) =>
  d.toLocaleString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const clampText = (s: string, max = 120) =>
  s.length > max ? s.slice(0, max).trimEnd() + "…" : s;

const statusBadge: Record<EventStatus, string> = {
  draft: "bg-gray-100 text-gray-700 border-gray-200",
  published: "bg-green-100 text-green-700 border-green-200",
  cancelled: "bg-red-100 text-red-700 border-red-200",
};

const statusLabel: Record<EventStatus, string> = {
  draft: "Draft",
  published: "Published",
  cancelled: "Cancelled",
};

const monthChip = (d: Date) =>
  d.toLocaleDateString(undefined, { month: "short" }).toUpperCase();

const getEventDates = (ev: CompanyEventDoc) => {
  const isAllDay = !!ev.isAllDay;
  if (isAllDay) {
    const sd = ev.startDate ? parseISODate(ev.startDate) : null;
    const ed = ev.endDate ? parseISODate(ev.endDate) : null;
    return { isAllDay: true, start: sd, end: ed };
  }
  const s = tsToDate(ev.startAt);
  const e = tsToDate(ev.endAt);
  return { isAllDay: false, start: s, end: e };
};

const formatEventRange = (ev: CompanyEventDoc) => {
  const { isAllDay, start, end } = getEventDates(ev);
  if (!start) return "—";

  if (isAllDay) {
    if (end) return `${formatDateOnly(start)} → ${formatDateOnly(end)}`;
    return `${formatDateOnly(start)} (all day)`;
  }

  if (end) return `${formatDateTime(start)} → ${formatDateTime(end)}`;
  return formatDateTime(start);
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const diffDaysFromToday = (target: Date) => {
  const t0 = startOfDay(new Date()).getTime();
  const t1 = startOfDay(target).getTime();
  return Math.round((t1 - t0) / 86400000);
};

const getReminderLabel = (ev: CompanyEventDoc) => {
  const { start } = getEventDates(ev);
  if (!start) return "soon";
  const dd = diffDaysFromToday(start);

  if (dd === 0) return "today";
  if (dd === 1) return "tomorrow";
  if (dd > 1) return `in ${dd} days`;
  if (dd === -1) return "started yesterday";
  return "already started";
};

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const toParagraphHtml = (s: string) => {
  const trimmed = safeStr(s).trim();
  if (!trimmed) return "";
  // preserve line breaks from admins
  return escapeHtml(trimmed).replace(/\n/g, "<br/>");
};

// ──────────────────────────────────────────────────────────────
// Email builders (admins edit subject + short message; HTML stays internal)
// ──────────────────────────────────────────────────────────────
const buildEmailShellHTML = (opts: {
  title: string;
  subtitle?: string;
  bodyHTML: string;
  footerNote?: string;
}) => {
  const subtitleRow = opts.subtitle
    ? `<p style="margin:8px 0 0;font-size:14px;line-height:1.6;color:#444;">${escapeHtml(
        opts.subtitle
      )}</p>`
    : "";

  const footerNote = opts.footerNote
    ? `<p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:#8a8f98;font-family:Arial,Helvetica,sans-serif;">${escapeHtml(
        opts.footerNote
      )}</p>`
    : "";

  return `
<html>
  <body style="margin:0;padding:0;background:#f6f8fa;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f6f8fa;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:620px;background:#ffffff;border:1px solid #eaecef;border-radius:12px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#111;">
            <tr>
              <td style="padding:20px 24px 12px;">
                <h1 style="margin:0;font-size:18px;line-height:1.3;color:#111;">${escapeHtml(
                  opts.title
                )}</h1>
                ${subtitleRow}
              </td>
            </tr>

            <tr>
              <td style="padding:12px 24px;">
                <div style="height:1px;background:#eaecef;"></div>
              </td>
            </tr>

            <tr>
              <td style="padding:0 24px 6px;">
                ${opts.bodyHTML}
              </td>
            </tr>

            <tr>
              <td style="padding:12px 24px 20px;">
                <p style="margin:0;font-size:13px;line-height:1.6;color:#666;">— Caribbean Goods Team</p>
              </td>
            </tr>
          </table>

          ${footerNote}
        </td>
      </tr>
    </table>
  </body>
</html>
`.trim();
};

const buildEventBlocksHTML = (ev: CompanyEventDoc, extraMessage?: string) => {
  const when = formatEventRange(ev);
  const location = safeStr(ev.location).trim();
  const desc = safeStr(ev.description).trim();
  const tag = safeStr(ev.tag).trim();
  const extra = toParagraphHtml(extraMessage || "");

  const extraRow = extra
    ? `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#444;">${extra}</p>`
    : "";

  const locationRow = location
    ? `<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;"><b>Location:</b> ${escapeHtml(
        location
      )}</p>`
    : "";

  const tagRow = tag
    ? `<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;"><b>Tag:</b> ${escapeHtml(
        tag
      )}</p>`
    : "";

  const descRow = desc
    ? `<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;">${escapeHtml(
        desc
      )}</p>`
    : "";

  return `
${extraRow}

<p style="margin:0 0 10px;font-size:16px;line-height:1.5;color:#111;">
  <b>${escapeHtml(safeStr(ev.title))}</b>
</p>

<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;">
  <b>When:</b> ${escapeHtml(when)}
</p>

${locationRow}
${tagRow}
${descRow}
`.trim();
};

const buildPublishedEmailHTML = (ev: CompanyEventDoc, adminMessage?: string) => {
  const bodyHTML = buildEventBlocksHTML(ev, adminMessage);
  return buildEmailShellHTML({
    title: "New event published",
    subtitle: "A new event has been published in the dashboard:",
    bodyHTML,
    footerNote: `This message was sent because "${safeStr(ev.title)}" was published.`,
  });
};

const buildReminderEmailHTML = (ev: CompanyEventDoc, adminMessage?: string) => {
  const label = getReminderLabel(ev); // today / tomorrow / in X days
  const bodyHTML = buildEventBlocksHTML(ev, adminMessage);

  const title =
    label === "today"
      ? "Event reminder (today)"
      : label === "tomorrow"
      ? "Event reminder (tomorrow)"
      : label.startsWith("in ")
      ? `Event reminder (${label})`
      : "Event reminder";

  const subtitle =
    label === "today"
      ? "Quick reminder — this event is happening today:"
      : label === "tomorrow"
      ? "Quick reminder — this event is happening tomorrow:"
      : label.startsWith("in ")
      ? `Quick reminder — this event is happening ${label}:`
      : "Quick reminder — this event is coming up:";

  return buildEmailShellHTML({
    title,
    subtitle,
    bodyHTML,
    footerNote: `This message was sent as a reminder for "${safeStr(ev.title)}".`,
  });
};

const EventsManager: React.FC<{ tripEditor?: boolean }> = ({ tripEditor = false }) => {
  const db = getFirestore();
  const mutation = useEventMutation();
  const newEventId = useRef<string | null>(null);
  const [participation, setParticipation] = useState<ParticipationConfig>(tripEditor ? defaultTripParticipation : defaultParticipation);
  const [trip, setTrip] = useState<OriginTrip | null>(() => tripEditor ? newOriginTrip(false) : null);
  const [audience, setAudience] = useState<EventAudience>({ mode: 'all' });
  const [gallery, setGallery] = useState<EventCoverDraft[]>([]);
  const [videoUrl, setVideoUrl] = useState('');
  const [participantsFor, setParticipantsFor] = useState<string | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [notice, setNotice] = useState('');
  const [listFilter, setListFilter] = useState('all');
  const [listError, setListError] = useState('');
  const [cover, setCover] = useState<EventCoverDraft | null>(null);
  const [coverPreparing, setCoverPreparing] = useState(false);

  const [events, setEvents] = useState<CompanyEventDoc[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // create / edit
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [tag, setTag] = useState("");

  // status (only editable in edit mode)
  const [status, setStatus] = useState<EventStatus>("draft");
  const [isPinned, setIsPinned] = useState(false);

  // all day toggle + inputs
  const [isAllDay, setIsAllDay] = useState(false);

  // timed inputs
  const [startAt, setStartAt] = useState(() => toLocalDateTimeInput(new Date()));
  const [endAt, setEndAt] = useState("");

  // all-day inputs
  const [startDate, setStartDate] = useState(() => todayDateInput());
  const [endDate, setEndDate] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // edit mode
  const [editing, setEditing] = useState<CompanyEventDoc | null>(null);

  // delete confirm modal
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toDelete, setToDelete] = useState<CompanyEventDoc | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkEmailJob | null>(null);
  const [bulkRunningId, setBulkRunningId] = useState<string | null>(null);
  const bulkController = useRef<AbortController | null>(null);
  useEffect(() => () => bulkController.current?.abort(), []);

  // ──────────────────────────────────────────────────────────────
  // PUBLISH MODAL (no HTML shown)
  // ──────────────────────────────────────────────────────────────
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishFor, setPublishFor] = useState<CompanyEventDoc | null>(null);
  const [publishSubject, setPublishSubject] = useState("");
  const [publishMessage, setPublishMessage] = useState(""); // editable plain text
  const [publishSending, setPublishSending] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  const publishHTML = useMemo(() => {
    if (!publishFor) return "";
    return buildPublishedEmailHTML(publishFor, publishMessage);
  }, [publishFor, publishMessage]);

  // ──────────────────────────────────────────────────────────────
  // REMINDER MODAL (published events)
  // ──────────────────────────────────────────────────────────────
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderFor, setReminderFor] = useState<CompanyEventDoc | null>(null);
  const [reminderSubject, setReminderSubject] = useState("");
  const [reminderMessage, setReminderMessage] = useState("");
  const [reminderSending, setReminderSending] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderJobId, setReminderJobId] = useState<string | null>(null);

  const reminderHTML = useMemo(() => {
    if (!reminderFor) return "";
    return buildReminderEmailHTML(reminderFor, reminderMessage);
  }, [reminderFor, reminderMessage]);

  const resetForm = () => {
    setAudience({ mode: 'all' });
    setCover(null);
    setGallery([]); setVideoUrl(''); setTrip(tripEditor ? newOriginTrip(false) : null);
    setParticipation(tripEditor ? defaultTripParticipation() : defaultParticipation());
    newEventId.current = null;
    setTitle("");
    setDescription("");
    setLocation("");
    setTag("");

    // create default: draft
    setStatus("draft");
    setIsPinned(false);

    setIsAllDay(false);
    setStartAt(toLocalDateTimeInput(new Date()));
    setEndAt("");
    setStartDate(todayDateInput());
    setEndDate("");

    setFormError(null);
    setEditing(null);
  };

  const fetchEvents = async () => {
    try {
      setListError('');
      setLoadingList(true);
      const q = query(collection(db, "companyEvents"), orderBy("startAt", "desc"));
      const snap = await getDocs(q);
      const list: CompanyEventDoc[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as any),
      }));
      setEvents(tripEditor ? list.filter(event => event.trip) : list);
    } catch (e) {
      console.error("Error loading events:", e);
      setListError('Could not load events. Refresh the list and try again.');
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    fetchEvents();
  }, []);

  useEffect(() => {
    if (confirmOpen || publishOpen || reminderOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [confirmOpen, publishOpen, reminderOpen]);

  const computed = useMemo(() => {
    const now = new Date();

    const withDates = events.map((e) => {
      const { start } = getEventDates(e);
      const isPast = start ? start.getTime() < now.getTime() : false;
      return { ...e, _isPast: isPast };
    });

    const pinned = withDates
      .filter((e) => !!e.isPinned && e.status !== "cancelled")
      .sort((a, b) => {
        const sa = getEventDates(a).start?.getTime() ?? 0;
        const sb = getEventDates(b).start?.getTime() ?? 0;
        return sb - sa;
      });

    const upcoming = withDates
      .filter((e) => listFilter === 'all' || e.status === listFilter)
      .sort((a, b) => {
        const sa = getEventDates(a).start?.getTime() ?? 0;
        const sb = getEventDates(b).start?.getTime() ?? 0;
        return sa - sb;
      });

    const publishedCount = events.filter((e) => e.status === "published").length;
    const draftCount = events.filter((e) => e.status === "draft").length;
    const cancelledCount = events.filter((e) => e.status === "cancelled").length;

    return { pinned, upcoming, publishedCount, draftCount, cancelledCount };
  }, [events, listFilter]);

  const startDateObjTimed = useMemo(() => fromLocalDateTimeInput(startAt), [startAt]);
  const endDateObjTimed = useMemo(() => fromLocalDateTimeInput(endAt), [endAt]);
  const startDateObjAllDay = useMemo(() => (startDate ? parseISODate(startDate) : null), [startDate]);
  const endDateObjAllDay = useMemo(() => (endDate ? parseISODate(endDate) : null), [endDate]);

  const canSubmit = useMemo(() => {
    if (!title.trim()) return false;
    if (audience.mode === 'invited' && !audience.userIds.length) return false;

    if (isAllDay) {
      if (!startDate) return false;
      if (
        endDateObjAllDay &&
        startDateObjAllDay &&
        endDateObjAllDay.getTime() < startDateObjAllDay.getTime()
      )
        return false;
      return true;
    }

    if (!startDateObjTimed) return false;
    if (endDateObjTimed && startDateObjTimed && endDateObjTimed.getTime() < startDateObjTimed.getTime())
      return false;
    return true;
  }, [
    title,
    audience,
    isAllDay,
    startDate,
    startDateObjAllDay,
    endDateObjAllDay,
    startDateObjTimed,
    endDateObjTimed,
  ]);

  const loadEventIntoForm = (ev: CompanyEventDoc) => {
    setAudience(ev.audience ?? { mode: 'all' });
    setCover(ev.cover || null);
    setGallery(ev.gallery || []);
    setVideoUrl(ev.videoId ? `https://www.youtube.com/watch?v=${ev.videoId}` : '');
    setTrip(ev.trip || null);
    setParticipation(ev.participation || defaultParticipation());
    setEditing(ev);
    setTitle(ev.title ?? "");
    setDescription((ev.description as any) ?? "");
    setLocation((ev.location as any) ?? "");
    setTag((ev.tag as any) ?? "");
    setStatus((ev.status as EventStatus) ?? "draft");
    setIsPinned(!!ev.isPinned);

    const allDay = !!ev.isAllDay;
    setIsAllDay(allDay);

    if (allDay) {
      setStartDate(ev.startDate ? String(ev.startDate) : todayDateInput());
      setEndDate(ev.endDate ? String(ev.endDate) : "");
      setStartAt(toLocalDateTimeInput(new Date()));
      setEndAt("");
    } else {
      const s = tsToDate(ev.startAt) ?? new Date();
      setStartAt(toLocalDateTimeInput(s));
      const en = tsToDate(ev.endAt);
      setEndAt(en ? toLocalDateTimeInput(en) : "");
      setStartDate(todayDateInput());
      setEndDate("");
    }

    setFormError(null);
    window?.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const handleSubmit = async (confirmed = false) => {
    if (submitting || mutation.busy || mutation.uncertain || coverPreparing) return;
    setFormError(null);

    const t = title.trim();
    if (!t) return setFormError("Title is required.");
    if (audience.mode === 'invited' && !audience.userIds.length) return setFormError('Select at least one invited account.');

    // If not editing: always draft
    const effectiveStatus: EventStatus = editing ? status : "draft";

    let payload: any = {
      title: t,
      description: description.trim() || null,
      location: location.trim() || null,
      tag: tag.trim() || null,
      status: effectiveStatus,
      isPinned: !!isPinned,
      isAllDay: !!isAllDay,
      participation,
      audience,
      cover,
      gallery,
      videoUrl,
      trip,
    };

    if (isAllDay) {
      if (!startDate) return setFormError("Start date is required.");
      const sd = parseISODate(startDate);
      const ed = endDate ? parseISODate(endDate) : null;
      if (!sd) return setFormError("Start date is invalid.");
      if (ed && ed.getTime() < sd.getTime())
        return setFormError("End date cannot be earlier than start date.");

      payload = {
        ...payload,
        startDate,
        endDate: endDate || null,
        startAtMs: sd.getTime(),
        endAtMs: null,
      };
    } else {
      const s = fromLocalDateTimeInput(startAt);
      const en = fromLocalDateTimeInput(endAt);
      if (!s) return setFormError("Start date/time is required.");
      if (en && en.getTime() < s.getTime())
        return setFormError("End date/time cannot be earlier than start date/time.");

      payload = {
        ...payload,
        startDate: null,
        endDate: null,
        startAtMs: s.getTime(),
        endAtMs: en ? en.getTime() : null,
      };
    }

    if (participation.mode === 'registration' && participation.capacity != null && (!Number.isSafeInteger(participation.capacity) || participation.capacity < 1)) return setFormError('Places must be a positive whole number, or left blank.');
    if (editing?.participantCount && !confirmed) { setConfirmSave(true); return; }
    try {
      setSubmitting(true);
      newEventId.current ??= doc(collection(db, 'companyEvents')).id;
      const result = await mutation.perform('save', { eventId: editing?.id || newEventId.current,
        expectedRevision: editing?.participationRevision || 0, event: payload });
      if (result) resolved(result);
    } catch (e) {
      console.error("Error saving event:", e);
      setFormError('Failed to save event.');
    } finally {
      setSubmitting(false);
    }
  };

  const resolved = (result: EventOperation) => {
    setConfirmSave(false); setConfirmOpen(false); setToDelete(null);
    setNotice(eventEmailNotice(result)); resetForm(); void fetchEvents();
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      setDeleting(true);
      const result = await mutation.perform('delete', { eventId: toDelete.id, expectedRevision: toDelete.participationRevision || 0 });
      if (result) resolved(result);
    } catch (e) {
      console.error("Error deleting event:", e);
    } finally {
      setDeleting(false);
    }
  };

  const executeBulkSend = async (jobId: string, retryFailed = false,
    payload?: Parameters<typeof startBulkEmail>[0]) => {
    if (bulkController.current) throw new Error('Another email send is already running in this panel.');
    const controller = new AbortController();
    bulkController.current = controller;
    setBulkRunningId(jobId);
    try {
      if (payload) setBulkResult(await startBulkEmail(payload, controller.signal));
      const result = await runBulkEmailJob(jobId, retryFailed, controller.signal, setBulkResult);
      if (await finishEventPublication(result)) void fetchEvents();
      return result;
    } finally {
      bulkController.current = null;
      setBulkRunningId(null);
    }
  };

  // ──────────────────────────────────────────────────────────────
  // Publish from list
  // ──────────────────────────────────────────────────────────────
  const openPublish = (ev: CompanyEventDoc) => {
    setPublishFor(ev);
    setPublishSubject(`New event published: ${safeStr(ev.title)}`);
    setPublishMessage("");
    setPublishError(null);
    setPublishOpen(true);
  };

  const confirmPublishAndSend = async () => {
    if (!publishFor) return;

    setPublishSending(true);
    setPublishError(null);

    try {
      const result = await executeBulkSend(`publish_${publishFor.id}`, false, {
        jobId: `publish_${publishFor.id}`, purpose: 'event_publish', eventId: publishFor.id,
        subject: publishSubject || `New event published: ${safeStr(publishFor.title)}`,
        html: publishHTML,
      });
      if (!bulkEmailSucceeded(result)) { setPublishError(bulkEmailProblem(result)); return; }

      setPublishOpen(false);
      setPublishFor(null);
      fetchEvents();
    } catch (e: any) {
      console.error(e);
      setPublishError(e?.message || "Failed to publish / send email.");
    } finally {
      setPublishSending(false);
    }
  };

  // ──────────────────────────────────────────────────────────────
  // Reminder for published
  // ──────────────────────────────────────────────────────────────
  const openReminder = (ev: CompanyEventDoc) => {
    const label = getReminderLabel(ev);
    const subject =
      label === "today"
        ? `Reminder: ${safeStr(ev.title)} is today`
        : label === "tomorrow"
        ? `Reminder: ${safeStr(ev.title)} is tomorrow`
        : label.startsWith("in ")
        ? `Reminder: ${safeStr(ev.title)} happens ${label}`
        : `Reminder: ${safeStr(ev.title)}`;

    setReminderFor(ev);
    setReminderJobId(crypto.randomUUID());
    setReminderSubject(subject);
    setReminderMessage("");
    setReminderError(null);
    setReminderOpen(true);
  };

  const confirmReminderSend = async () => {
    if (!reminderFor || !reminderJobId) return;

    setReminderSending(true);
    setReminderError(null);

    try {
      const result = await executeBulkSend(reminderJobId, false, {
        jobId: reminderJobId, purpose: 'event_reminder', eventId: reminderFor.id,
        subject: reminderSubject || `Reminder: ${safeStr(reminderFor.title)}`,
        html: reminderHTML,
      });
      if (!bulkEmailSucceeded(result)) { setReminderError(bulkEmailProblem(result)); return; }

      setReminderOpen(false);
      setReminderFor(null);
    } catch (e: any) {
      console.error(e);
      setReminderError(e?.message || "Failed to send reminder.");
    } finally {
      setReminderSending(false);
    }
  };

  const EventCard = ({ ev }: { ev: CompanyEventDoc & { _isPast?: boolean } }) => {
    const { start, isAllDay: evAllDay } = getEventDates(ev);
    const chip = start ? monthChip(start) : "—";
    const image = ev.cover || ev.gallery?.[0];
    const reviewPublication = !!ev.trip || ev.audience?.mode === 'invited';

    return (
      <div
        className="bg-white rounded-xl border border-gray-200 shadow-sm
                   px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3
                   hover:border-gray-300 transition"
      >
        <div className="flex items-start gap-3 min-w-0">
          {image ? <EventCoverImage src={image.url} alt={image.alt || ev.title} className="aspect-video w-20 shrink-0 sm:w-24" /> : <div className="w-12 flex-shrink-0">
            <div className="text-[11px] font-semibold text-gray-500 tracking-wide">{chip}</div>
          </div>}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <p className="text-sm font-semibold text-gray-900 truncate">{ev.title}</p>
              {ev.trip && <span className="text-xs text-gray-600"><FontAwesomeIcon icon={faPlane} className="mr-1" />{ev.trip.showInEvents ? 'Origin trip / Events' : 'Origin trip'}</span>}
              {ev.audience?.mode === 'invited' && <span className="text-xs text-gray-600">Invited only</span>}

              {ev.isPinned ? (
                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-[2px] rounded-full border bg-yellow-50 border-yellow-200 text-yellow-700 uppercase tracking-wide">
                  <FontAwesomeIcon icon={faStar} />
                  pinned
                </span>
              ) : null}

              {ev._isPast ? (
                <span className="inline text-[10px] px-2 py-[2px] rounded-full border bg-gray-50 border-gray-200 text-gray-600 uppercase tracking-wide">
                  past
                </span>
              ) : null}

              <span
                className={[
                  "text-[10px] px-2 py-[2px] rounded-full border uppercase tracking-wide",
                  statusBadge[ev.status],
                ].join(" ")}
              >
                {statusLabel[ev.status]}
              </span>

              {safeStr(ev.tag).trim() ? (
                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-[2px] rounded-full border bg-green-50 border-green-200 text-green-700 uppercase tracking-wide">
                  <FontAwesomeIcon icon={faTag} />
                  {safeStr(ev.tag)}
                </span>
              ) : null}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-600">
              <span className="inline-flex items-center gap-1">
                <FontAwesomeIcon icon={evAllDay ? faCalendarDays : faClock} className="text-gray-400" />
                {formatEventRange(ev)}
              </span>

              {ev.location ? (
                <span className="inline-flex items-center gap-1">
                  <FontAwesomeIcon icon={faLocationDot} className="text-gray-400" />
                  {safeStr(ev.location)}
                </span>
              ) : null}
            </div>

            {ev.description ? (
              <p className="mt-1 text-xs text-gray-700">{clampText(safeStr(ev.description), 90)}</p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {(ev.participation?.mode && ev.participation.mode !== 'none' || !!ev.participantCount) && <button type="button" title="Manage participants and email updates" aria-label={`Participants for ${ev.title}`}
            disabled={mutation.busy || mutation.uncertain || coverPreparing} onClick={() => setParticipantsFor(ev.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white hover:bg-gray-50"><FontAwesomeIcon icon={faUsers} /></button>}
          {/* Publish button only when DRAFT */}
          {ev.status === "draft" ? (
            <button
              type="button"
              onClick={() => { if (reviewPublication) { loadEventIntoForm(ev); setStatus('published'); } else openPublish(ev); }}
              disabled={mutation.busy || mutation.uncertain || coverPreparing}
              className="h-9 w-9 rounded-lg border border-gray-200 bg-white hover:bg-green-50 hover:border-green-200
                         inline-flex items-center justify-center"
              title={ev.trip ? 'Review trip publication' : reviewPublication ? 'Review invited publication' : 'Publish & notify users'}
            >
              <FontAwesomeIcon icon={faPaperPlane} className="text-green-700" />
            </button>
          ) : null}

          {/* Reminder button only when PUBLISHED */}
          {ev.status === "published" && (!ev.trip || ev.trip.showInEvents) ? (
            <button
              type="button"
              onClick={() => openReminder(ev)}
              disabled={mutation.busy || mutation.uncertain || coverPreparing}
              className="h-9 w-9 rounded-lg border border-gray-200 bg-white hover:bg-blue-50 hover:border-blue-200
                         inline-flex items-center justify-center"
              title="Send reminder email"
            >
              <FontAwesomeIcon icon={faBell} className="text-blue-700" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => loadEventIntoForm(ev)}
            disabled={mutation.busy || mutation.uncertain || coverPreparing}
            className="h-9 w-9 rounded-lg border border-gray-200 bg-white hover:bg-gray-50
                       inline-flex items-center justify-center"
            title="Edit event"
          >
            <FontAwesomeIcon icon={faPen} className="text-gray-700" />
          </button>

          <button
            type="button"
            onClick={() => {
              setToDelete(ev);
              setConfirmOpen(true);
            }}
            className="h-9 w-9 rounded-lg border border-gray-200
                       bg-white hover:bg-red-50 hover:border-red-200
                       inline-flex items-center justify-center"
            title="Delete event"
            disabled={!!ev.participantCount || mutation.busy || mutation.uncertain || coverPreparing}
          >
            <FontAwesomeIcon icon={faTrash} className="text-red-600" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="w-full">
      {notice && <p role="status" className="mb-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {/* CREATE / EDIT CARD */}
      <div className="admin-form admin-form-surface">
        <fieldset disabled={submitting || mutation.busy || mutation.uncertain || coverPreparing} className="min-w-0" aria-labelledby="event-editor-heading">
          <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <h2 id="event-editor-heading" className="flex items-center gap-2 text-base font-semibold">
              <FontAwesomeIcon icon={faBullhorn} className="text-gray-500" />
              {tripEditor ? (editing ? 'Edit origin trip' : 'Create origin trip') : (editing ? 'Edit event' : 'Create event')}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="hidden flex-wrap items-center gap-2 text-xs sm:flex">
                <span className="rounded-full border border-green-200 bg-green-50 px-2 py-1 text-green-700">{computed.publishedCount} published</span>
                <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-1 text-gray-700">{computed.draftCount} draft</span>
                <span className="rounded-full border border-red-200 bg-red-50 px-2 py-1 text-red-700">{computed.cancelledCount} cancelled</span>
              </div>
              {editing && <button type="button" aria-label="Cancel editing" title="Cancel editing" onClick={resetForm} disabled={submitting}>
                <FontAwesomeIcon icon={faXmark} />
              </button>}
            </div>
          </header>

          <section aria-labelledby="event-details-heading">
            <h3 id="event-details-heading" className="mb-3 text-sm font-semibold">Event details</h3>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2 space-y-1"><AdminFieldLabel htmlFor="event-title" label="Title" />
                <input id="event-title" value={title} onChange={event => setTitle(event.target.value)} placeholder="e.g. Producer cupping" aria-required="true" />
              </div>
              <div className="space-y-1"><AdminFieldLabel htmlFor="event-tag" label="Tag" optional />
                <input id="event-tag" value={tag} onChange={event => setTag(event.target.value)} placeholder="e.g. Cupping" />
              </div>
              <div className="sm:col-span-3 space-y-1"><AdminFieldLabel htmlFor="event-description" label="Description" optional />
                <textarea id="event-description" rows={4} value={description} onChange={event => setDescription(event.target.value)} placeholder="Event details for your customers" />
              </div>
            </div>
            <EventCoverInput value={cover} onChange={setCover} onBusyChange={setCoverPreparing} disabled={submitting || mutation.busy || mutation.uncertain} />
            <EventGalleryInput gallery={gallery} onChange={setGallery} videoUrl={videoUrl} onVideoChange={setVideoUrl} onBusyChange={setCoverPreparing} />
          </section>

          <section aria-labelledby="event-schedule-heading" className="mt-5 border-t border-gray-200 pt-4">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 id="event-schedule-heading" className="text-sm font-semibold">Date &amp; location</h3>
              <p className="text-xs text-gray-500">{isAllDay ? "All-day dates / Europe/London" : `Time zone / ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}</p>
            </div>
            <div className="mb-3 grid max-w-sm grid-cols-2 gap-2" role="group" aria-label="Event schedule">
              <button type="button" aria-pressed={isAllDay} onClick={() => setIsAllDay(true)}><FontAwesomeIcon icon={faCalendarDays} />All-day</button>
              <button type="button" aria-pressed={!isAllDay} onClick={() => setIsAllDay(false)}><FontAwesomeIcon icon={faClock} />Timed</button>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              {isAllDay ? <>
                <div className="space-y-1"><AdminFieldLabel htmlFor="event-start-date" label="Start date" />
                  <input id="event-start-date" type="date" value={startDate} onChange={event => setStartDate(event.target.value)} title="Start date" aria-required="true" />
                </div>
                <div className="space-y-1"><AdminFieldLabel htmlFor="event-end-date" label="End date" optional />
                  <input id="event-end-date" type="date" value={endDate} onChange={event => setEndDate(event.target.value)} title="End date (optional)"
                    aria-invalid={!!(endDateObjAllDay && startDateObjAllDay && endDateObjAllDay.getTime() < startDateObjAllDay.getTime())}
                    aria-describedby={endDateObjAllDay && startDateObjAllDay && endDateObjAllDay.getTime() < startDateObjAllDay.getTime() ? "event-date-error" : undefined} />
                </div>
              </> : <>
                <div className="space-y-1"><AdminFieldLabel htmlFor="event-start-time" label="Start date & time" />
                  <input id="event-start-time" type="datetime-local" value={startAt} onChange={event => setStartAt(event.target.value)} title="Start" aria-required="true" />
                </div>
                <div className="space-y-1"><AdminFieldLabel htmlFor="event-end-time" label="End date & time" optional />
                  <input id="event-end-time" type="datetime-local" value={endAt} onChange={event => setEndAt(event.target.value)} title="End (optional)"
                    aria-invalid={!!(endDateObjTimed && startDateObjTimed && endDateObjTimed.getTime() < startDateObjTimed.getTime())}
                    aria-describedby={endDateObjTimed && startDateObjTimed && endDateObjTimed.getTime() < startDateObjTimed.getTime() ? "event-date-error" : undefined} />
                </div>
              </>}
            </div>
            {isAllDay ? endDateObjAllDay && startDateObjAllDay && endDateObjAllDay.getTime() < startDateObjAllDay.getTime() ?
              <p id="event-date-error" role="alert" className="mt-2 text-xs text-red-700">End date cannot be earlier than start date.</p> : null :
              endDateObjTimed && startDateObjTimed && endDateObjTimed.getTime() < startDateObjTimed.getTime() ?
                <p id="event-date-error" role="alert" className="mt-2 text-xs text-red-700">End cannot be earlier than start.</p> : null}
            <div className="mt-3 space-y-1"><AdminFieldLabel htmlFor="event-location" label="Location" optional />
              <input id="event-location" value={location} onChange={event => setLocation(event.target.value)} placeholder="Venue, address or link" />
            </div>
          </section>

          {!tripEditor && <div className="mt-5 border-t border-gray-200 pt-4">
            <label className="!flex items-center gap-2">
              <input type="checkbox" checked={!!trip} disabled={!!editing?.participantCount && (!!editing.trip || participation.mode !== 'registration')} onChange={change => {
                setTrip(change.target.checked ? editing?.trip || newOriginTrip(true) : null);
                if (change.target.checked && participation.mode !== 'registration') setParticipation(defaultTripParticipation());
              }} />
              Origin trip
            </label>
          </div>}
          {trip && <section aria-labelledby="event-trip-heading" className="mt-4 space-y-3 border-t border-gray-200 pt-4">
            <h3 id="event-trip-heading" className="text-sm font-semibold">Origin trip details</h3>
            <label>Itinerary (optional)<textarea value={trip.itinerary} maxLength={10000} onChange={change => setTrip({ ...trip, itinerary: change.target.value })} /></label>
            <label>Retrospective (optional)<textarea value={trip.recap} maxLength={10000} onChange={change => setTrip({ ...trip, recap: change.target.value })} /></label>
            <label className="!flex items-center gap-2"><input type="checkbox" checked={trip.recapPublished} onChange={change => setTrip({ ...trip, recapPublished: change.target.checked })} />Publish in Past trips</label>
          </section>}

          <EventParticipationFields value={participation} onChange={setParticipation} registrationOnly={!!trip} modeLocked={!!editing?.participantCount} disabled={submitting || mutation.busy || mutation.uncertain} />

          <section aria-labelledby="event-publication-heading" className="mt-5 border-t border-gray-200 pt-4">
            <h3 id="event-publication-heading" className="mb-3 text-sm font-semibold">Publication</h3>
            {trip && <label className="mb-3 !flex items-center gap-2"><input type="checkbox" checked={trip.showInEvents} onChange={change => setTrip({ ...trip, showInEvents: change.target.checked })} />Also show in Events</label>}
            <div className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2">
              <div>
                <AdminFieldLabel htmlFor="event-status" label="Status" />
                {editing ? <div className="space-y-1">
                  <select id="event-status" value={status} onChange={event => setStatus(event.target.value as EventStatus)}>
                    <option value="published">Published</option><option value="draft">Draft</option><option value="cancelled">Cancelled</option>
                  </select>
                </div> : <output id="event-status" className="flex min-h-10 flex-wrap items-center gap-2 text-xs text-gray-500">
                  <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-1 font-medium text-gray-700">Draft</span>
                  <span>Not published</span>
                </output>}
              </div>
              <div className="flex min-h-10 items-center gap-2">
                <input id="event-pinned" type="checkbox" checked={isPinned} onChange={event => setIsPinned(event.target.checked)} />
                <AdminFieldLabel htmlFor="event-pinned" label="Pin to top" />
              </div>
            </div>
            <EventAudienceFields audience={audience} onChange={setAudience} />
          </section>

          {formError && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}
          <footer className="mt-5 flex flex-col gap-3 border-t border-gray-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 break-words text-xs text-gray-500">{editing ? editing.title : "New event"}</p>
            <div className="flex flex-wrap justify-end gap-2">
              {editing && <button type="button" onClick={resetForm} disabled={submitting}>Cancel</button>}
              <button type="button" onClick={() => void handleSubmit()} disabled={!canSubmit || submitting} className="admin-primary-button w-full sm:w-auto">
                <FontAwesomeIcon icon={editing ? faPen : faPlus} />
                {submitting ? <Loader variant="inline" label="Saving..." /> : editing ? "Save changes" : "Create draft"}
              </button>
            </div>
          </footer>
        </fieldset>
        <EventMutationFeedback mutation={mutation} onResolved={resolved} />
      </div>

      {/* LIST SECTION */}
      <div className="mt-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-gray-900">{tripEditor ? 'Origin trips' : 'Current events'}</h3>
          <div className="admin-form flex min-w-0 flex-wrap items-center gap-2"><label>Status filter<select value={listFilter} onChange={change => setListFilter(change.target.value)}><option value="all">All events</option><option value="published">Published</option><option value="draft">Drafts</option><option value="cancelled">Cancelled</option></select></label>
            <button type="button" disabled={loadingList} onClick={() => void fetchEvents()}>Refresh list</button><span className="text-xs text-gray-500">{loadingList ? 'Loading...' : `${events.length} total`}</span></div>
        </div>
        {listError && <p role="alert" className="mb-3 text-sm text-red-700">{listError}</p>}

        {events.length === 0 && !loadingList ? (
          <div className="text-sm text-gray-500 italic">{tripEditor ? 'No origin trips created yet.' : 'No events created yet.'}</div>
        ) : (
          <div className="space-y-2">
            {computed.pinned.length > 0 && (
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b bg-gray-50 flex items-center justify-between">
                  <div className="text-xs font-semibold text-gray-700 flex items-center gap-2">
                    <FontAwesomeIcon icon={faStar} className="text-gray-600" />
                    Pinned
                  </div>
                  <span className="text-xs text-gray-500">{computed.pinned.length}</span>
                </div>

                <div className="p-3 space-y-2">
                  {computed.pinned.slice(0, 6).map((ev) => (
                    <EventCard key={ev.id} ev={ev} />
                  ))}
                </div>
              </div>
            )}

            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b bg-gray-50 flex items-center justify-between">
                <div className="text-xs font-semibold text-gray-700">{tripEditor ? 'All trips' : 'All events'}</div>
                {!tripEditor && <div className="text-[11px] text-gray-500">
                  Drafts show <b>Publish</b>. Published shows a <b>Reminder</b> bell.
                </div>}
              </div>

              <div className="p-3 space-y-2">
                {computed.upcoming.map((ev) => (
                  <EventCard key={ev.id} ev={ev} />
                ))}

                {computed.upcoming.length === 0 && (
                  <div className="px-1 py-6 text-sm text-gray-500 italic">No events found.</div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* PUBLISH MODAL */}
      {publishOpen && publishFor && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          onClick={() => { if (!publishSending) setPublishOpen(false); }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white w-full max-w-4xl rounded-xl shadow-xl overflow-hidden border border-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-gray-900">Publish event</h3>
                <p className="text-xs text-gray-500 mt-1">
                  Sends an email notification and marks the event as <b>Published</b>.
                </p>
              </div>
              <button
                onClick={() => setPublishOpen(false)}
                disabled={publishSending}
                className="h-9 w-9 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 inline-flex items-center justify-center"
                aria-label="Close"
              >
                <FontAwesomeIcon icon={faXmark} className="text-gray-700" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left: inputs */}
              <div className="lg:col-span-5 space-y-3">
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800">
                  <div className="font-semibold">{publishFor.title}</div>
                  <div className="text-xs text-gray-600 mt-1">{formatEventRange(publishFor)}</div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-700">Subject</label>
                  <input
                    value={publishSubject}
                    disabled={publishSending || bulkResult?.id === `publish_${publishFor.id}`}
                    onChange={(e) => setPublishSubject(e.target.value)}
                    className="mt-1 w-full h-10 rounded-lg border border-gray-300 px-3 text-sm
                               focus:outline-none focus:ring-2 focus:ring-[#044421]/25 focus:border-[#044421]/40"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-700">Optional message (shown at top)</label>
                  <textarea
                    value={publishMessage}
                    disabled={publishSending || bulkResult?.id === `publish_${publishFor.id}`}
                    onChange={(e) => setPublishMessage(e.target.value)}
                    placeholder="Add a short note (optional)…"
                    className="mt-1 w-full min-h-[110px] rounded-lg border border-gray-300 px-3 py-2 text-sm
                               focus:outline-none focus:ring-2 focus:ring-[#044421]/25 focus:border-[#044421]/40"
                  />
                  <div className="mt-1 text-[11px] text-gray-500">
                    Tip: You can write normal text. Line breaks are preserved.
                  </div>
                </div>

                {bulkResult?.id === `publish_${publishFor.id}` && <BulkEmailResult job={bulkResult} />}
                {publishError && (
                  <div className="text-xs rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                    {publishError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    onClick={() => { if (publishSending) bulkController.current?.abort(); else setPublishOpen(false); }}
                    className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm font-medium hover:bg-gray-50 inline-flex items-center gap-2"
                  >
                    <FontAwesomeIcon icon={publishSending ? faPause : faXmark} />
                    {publishSending ? 'Pause' : 'Cancel'}
                  </button>

                  <button
                    onClick={confirmPublishAndSend}
                    disabled={publishSending || bulkRunningId !== null}
                    className={[
                      "h-10 px-4 rounded-lg text-sm font-medium text-white border border-[#044421] inline-flex items-center gap-2",
                      publishSending
                        ? "bg-[#044421] opacity-70 cursor-not-allowed"
                        : "bg-[#044421] hover:bg-[#06603a]",
                    ].join(" ")}
                  >
                    <FontAwesomeIcon icon={faPaperPlane} />
                    {publishSending ? <Loader variant="inline" label="Publishing…" /> : "Publish & send email"}
                  </button>
                </div>
              </div>

              {/* Right: preview */}
              <div className="lg:col-span-7">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-gray-700">Preview</div>
                  <div className="text-[11px] text-gray-500">Admins don’t see HTML — this is the email view.</div>
                </div>

                <div className="mt-2 rounded-xl border border-gray-200 bg-gray-50 p-3">
                  <div className="bg-white rounded-lg overflow-hidden border border-gray-200">
                    <div
                      className="p-0"
                      // HTML is generated by our template builder, not pasted by admins
                      dangerouslySetInnerHTML={{ __html: publishHTML }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* REMINDER MODAL */}
      {reminderOpen && reminderFor && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          onClick={() => { if (!reminderSending) setReminderOpen(false); }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white w-full max-w-4xl rounded-xl shadow-xl overflow-hidden border border-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-gray-900">Send reminder</h3>
                <p className="text-xs text-gray-500 mt-1">
                  {reminderFor.audience?.mode === 'invited'
                    ? 'Only eligible invited accounts will receive this reminder.'
                    : 'Eligible portal accounts will receive this reminder.'}
                </p>
              </div>
              <button
                onClick={() => setReminderOpen(false)}
                disabled={reminderSending}
                className="h-9 w-9 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 inline-flex items-center justify-center"
                aria-label="Close"
              >
                <FontAwesomeIcon icon={faXmark} className="text-gray-700" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left */}
              <div className="lg:col-span-5 space-y-3">
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800">
                  <div className="font-semibold">
                    {reminderFor.title}{" "}
                    <span className="ml-2 text-[11px] font-semibold px-2 py-[2px] rounded-full border bg-white text-gray-700">
                      {getReminderLabel(reminderFor)}
                    </span>
                  </div>
                  <div className="text-xs text-gray-600 mt-1">{formatEventRange(reminderFor)}</div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-700">Subject</label>
                  <input
                    value={reminderSubject}
                    disabled={reminderSending || bulkResult?.id === reminderJobId}
                    onChange={(e) => setReminderSubject(e.target.value)}
                    className="mt-1 w-full h-10 rounded-lg border border-gray-300 px-3 text-sm
                               focus:outline-none focus:ring-2 focus:ring-[#044421]/25 focus:border-[#044421]/40"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-700">Optional message (shown at top)</label>
                  <textarea
                    value={reminderMessage}
                    disabled={reminderSending || bulkResult?.id === reminderJobId}
                    onChange={(e) => setReminderMessage(e.target.value)}
                    placeholder="Add a short note (optional)…"
                    className="mt-1 w-full min-h-[110px] rounded-lg border border-gray-300 px-3 py-2 text-sm
                               focus:outline-none focus:ring-2 focus:ring-[#044421]/25 focus:border-[#044421]/40"
                  />
                </div>

                {bulkResult && bulkResult.id === reminderJobId && <BulkEmailResult job={bulkResult} />}
                {reminderError && (
                  <div className="text-xs rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                    {reminderError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    onClick={() => { if (reminderSending) bulkController.current?.abort(); else setReminderOpen(false); }}
                    className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm font-medium hover:bg-gray-50 inline-flex items-center gap-2"
                  >
                    <FontAwesomeIcon icon={reminderSending ? faPause : faXmark} />
                    {reminderSending ? 'Pause' : 'Cancel'}
                  </button>

                  <button
                    onClick={confirmReminderSend}
                    disabled={reminderSending || bulkRunningId !== null}
                    className={[
                      "h-10 px-4 rounded-lg text-sm font-medium text-white border border-[#044421] inline-flex items-center gap-2",
                      reminderSending
                        ? "bg-[#044421] opacity-70 cursor-not-allowed"
                        : "bg-[#044421] hover:bg-[#06603a]",
                    ].join(" ")}
                  >
                    <FontAwesomeIcon icon={faBell} />
                    {reminderSending ? <Loader variant="inline" label="Sending…" /> : "Send reminder"}
                  </button>
                </div>
              </div>

              {/* Right: preview */}
              <div className="lg:col-span-7">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-gray-700">Preview</div>
                  <div className="text-[11px] text-gray-500">
                    “Today / Tomorrow / In X days” is auto-generated.
                  </div>
                </div>

                <div className="mt-2 rounded-xl border border-gray-200 bg-gray-50 p-3">
                  <div className="bg-white rounded-lg overflow-hidden border border-gray-200">
                    <div dangerouslySetInnerHTML={{ __html: reminderHTML }} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DELETE MODAL */}
      {confirmOpen && (
        <div
          className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onClick={() => { if (!deleting && !mutation.busy && !mutation.uncertain) setConfirmOpen(false); }}
        >
          <div
            className="bg-white rounded-xl shadow-2xl w-full max-w-md border border-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b">
              <h3 className="text-base font-semibold text-gray-900">Delete event</h3>
              <p className="text-sm text-gray-600 mt-1">This will permanently remove the event from Firestore.</p>
            </div>

            <div className="p-5">
              <p className="text-sm text-gray-800">
                Are you sure you want to delete <span className="font-semibold">{toDelete?.title}</span>?
              </p>
              <EventMutationFeedback mutation={mutation} onResolved={resolved} />

              <div className="mt-5 flex justify-end gap-2">
                <button
                  onClick={() => setConfirmOpen(false)}
                  className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm hover:bg-gray-50"
                  disabled={deleting || mutation.busy || mutation.uncertain}
                >
                  Cancel
                </button>

                <button
                  onClick={confirmDelete}
                  disabled={deleting || mutation.busy || mutation.uncertain}
                  className="h-10 px-4 rounded-lg bg-red-600 text-white text-sm font-medium
                             hover:bg-red-700 disabled:bg-red-300"
                >
                  {deleting ? <Loader variant="inline" label="Deleting…" /> : "Delete"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {confirmSave && <EventModal title="Confirm event changes" busy={mutation.busy} onClose={() => setConfirmSave(false)}>
        <p className="font-semibold">{title}</p><p>This event has participation history. Changes to its title, date or location notify active participants. Cancelling the event invalidates all place confirmations and notifies active participants.</p>
        <EventMutationFeedback mutation={mutation} onResolved={resolved} />
        <footer className="flex flex-wrap justify-end gap-2"><button type="button" disabled={mutation.busy || mutation.uncertain} onClick={() => setConfirmSave(false)}>Back</button><button type="button" className="admin-primary-button" disabled={mutation.busy || mutation.uncertain} onClick={() => void handleSubmit(true)}>Confirm changes</button></footer>
      </EventModal>}
      {participantsFor && <EventParticipants eventId={participantsFor} onClose={() => setParticipantsFor(null)} onChanged={() => void fetchEvents()} />}
    </div>
  );
};

export default EventsManager;
