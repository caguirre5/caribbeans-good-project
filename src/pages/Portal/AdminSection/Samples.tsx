import React, { useEffect, useMemo, useState } from "react";
import { collection, getFirestore, onSnapshot, orderBy, query } from "firebase/firestore";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRotateLeft, faBox, faCheck, faChevronLeft, faChevronRight, faEye, faMagnifyingGlass, faRotate, faSpinner, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useAuth } from "../../../contexts/AuthContext";
import { auditErrorMessage, writeAuditLog } from "../../../utils/auditLog";
import { changeSampleStatus, type SampleRequest, type SampleStatus } from "../../../utils/sampleRequests";

const dateLabel = (value: any, includeTime = false) => {
  const date = value?.toDate?.() ?? (value ? new Date(value) : null);
  if (!date || !Number.isFinite(date.getTime())) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit", month: "short", year: "numeric", ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(date);
};

const StatusBadge = ({ status }: { status: SampleStatus }) => (
  <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-semibold ${status === "dispatched"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
    <FontAwesomeIcon icon={status === "dispatched" ? faCheck : faBox} />
    {status === "dispatched" ? "Dispatched" : "Pending"}
  </span>
);

const Samples: React.FC = () => {
  const { currentUser } = useAuth();
  const [requests, setRequests] = useState<SampleRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | SampleStatus>("pending");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ id: string; before: SampleStatus; status: SampleStatus } | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [changeError, setChangeError] = useState("");

  useEffect(() => {
    setLoading(true);
    setError("");
    return onSnapshot(query(collection(getFirestore(), "sampleRequests"), orderBy("createdAt", "desc")), (snapshot) => {
      setRequests(snapshot.docs.map((item) => ({ ...item.data(), id: item.id } as SampleRequest)));
      setLoading(false);
    }, (failure) => {
      console.error("Error loading sample requests:", failure);
      void writeAuditLog({
        action: "sample.list.load", level: "error", status: "failed",
        actor: { uid: currentUser?.uid, email: currentUser?.email }, targetType: "sampleRequest", error: failure,
      });
      setRequests([]);
      setLoading(false);
      setError(failure.code === "permission-denied"
        ? "Sample requests could not be loaded. Publish the sampleRequests Firestore rules and verify your admin access."
        : "Sample requests could not be loaded. Please try again.");
    });
  }, [refresh, currentUser?.uid]);

  useEffect(() => { setPage(1); }, [search, filter]);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || saving) return;
      if (confirmation) setConfirmation(null); else setSelectedId(null);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [saving, confirmation]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return requests.filter((request) => (filter === "all" || request.status === filter) && (!term || [
      request.requestNo, request.customerName, request.customerEmail, request.address?.postcode,
      ...(request.items || []).flatMap((item) => [item.farm, item.region, item.variety, item.process]),
    ].join(" ").toLowerCase().includes(term)));
  }, [requests, filter, search]);
  const pages = Math.max(1, Math.ceil(filtered.length / 10));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * 10, currentPage * 10);
  const selected = requests.find((request) => request.id === selectedId);
  const confirmRequest = requests.find((request) => request.id === confirmation?.id);
  const pendingCount = requests.filter((request) => request.status === "pending").length;

  const requestStatusChange = (request: SampleRequest) => {
    setChangeError("");
    setMessage("");
    setConfirmation({ id: request.id, before: request.status, status: request.status === "pending" ? "dispatched" : "pending" });
  };

  const confirmStatusChange = async () => {
    if (!confirmation || !currentUser || saving) return;
    setSaving(true);
    setChangeError("");
    try {
      await changeSampleStatus(getFirestore(), confirmation.id, confirmation.before, confirmation.status, {
        uid: currentUser.uid, email: currentUser.email,
      });
      setMessage(confirmation.status === "dispatched" ? "Samples marked as dispatched." : "Sample request returned to pending.");
      setConfirmation(null);
    } catch (failure) {
      setChangeError((failure as { code?: string })?.code === "permission-denied"
        ? "The status was not changed. Check your admin access and the Firestore permissions for sampleRequests and systemLogs."
        : auditErrorMessage(failure, "The status could not be saved. Please try again."));
      await writeAuditLog({
        action: "sample.status.change", level: "error", status: "failed", actor: { uid: currentUser.uid, email: currentUser.email },
        targetType: "sampleRequest", targetId: confirmation.id, before: { status: confirmation.before },
        after: { status: confirmation.status }, error: failure,
      });
    } finally { setSaving(false); }
  };

  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-sm text-gray-500">
          <span><strong className="text-gray-900">{pendingCount}</strong> pending</span>
          <span className="h-4 border-l border-gray-200" />
          <span><strong className="text-gray-900">{requests.length - pendingCount}</strong> dispatched</span>
        </div>
        <button type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading}
          aria-label="Refresh samples" title="Refresh samples" className="h-9 w-9 rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 disabled:opacity-50">
          <FontAwesomeIcon icon={loading ? faSpinner : faRotate} spin={loading} />
        </button>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative min-w-0 flex-1 sm:max-w-md">
          <FontAwesomeIcon icon={faMagnifyingGlass} className="pointer-events-none absolute left-3 top-3 text-gray-400" />
          <input aria-label="Search sample requests" value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="Customer, coffee or request ID..." className="h-10 w-full rounded-md border border-gray-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-[#174B3D] focus:ring-2 focus:ring-[#174B3D]/10" />
        </div>
        <div role="group" aria-label="Sample status" className="inline-flex shrink-0 rounded-md border border-gray-200 bg-white p-1">
          {(["all", "pending", "dispatched"] as const).map((status) => (
            <button key={status} type="button" aria-pressed={filter === status} onClick={() => setFilter(status)}
              className={`h-8 flex-1 rounded px-3 text-xs font-semibold sm:flex-none ${filter === status ? "bg-[#174B3D] text-white" : "text-gray-500 hover:bg-gray-50"}`}>
              {status === "all" ? "All" : status === "pending" ? "Pending" : "Dispatched"}
            </button>
          ))}
        </div>
      </div>
      {message && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-700">{error}</p>}
      {loading ? <div role="status" className="py-12 text-center text-sm text-gray-500"><FontAwesomeIcon icon={faSpinner} spin className="mr-2" />Loading samples...</div> : !error && (
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs text-gray-500">
                <tr>{["Request", "Customer", "Coffees", "Samples", "Status", ""].map((label) => <th key={label} className="px-4 py-3 font-semibold">{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visible.map((request) => (
                  <tr key={request.id} className="align-top hover:bg-gray-50/70">
                    <td className="px-4 py-3"><div className="whitespace-nowrap font-semibold text-gray-900">{request.requestNo}</div><div className="mt-1 whitespace-nowrap text-xs text-gray-500">{dateLabel(request.createdAt)}</div></td>
                    <td className="px-4 py-3"><div className="font-semibold text-gray-900">{request.customerName}</div><div className="mt-1 break-all text-xs text-gray-500">{request.customerEmail}</div></td>
                    <td className="px-4 py-3"><div className="space-y-1">{(request.items || []).slice(0, 2).map((item) => <div key={item.inventoryItemId} className="max-w-xs break-words text-xs text-gray-700">{item.quantity} × {item.varietyName}</div>)}</div>
                      {request.items?.length > 2 && <button type="button" onClick={() => setSelectedId(request.id)} className="mt-1 text-xs font-semibold text-[#174B3D]">+{request.items.length - 2} more</button>}
                    </td>
                    <td className="px-4 py-3"><div className="font-semibold tabular-nums text-gray-900">{request.totalSamples}</div><div className="mt-1 text-xs text-gray-500">{request.sampleType}</div></td>
                    <td className="px-4 py-3"><StatusBadge status={request.status} />{request.status === "dispatched" && <div className="mt-1 text-xs text-gray-500">{dateLabel(request.dispatchedAt)}</div>}</td>
                    <td className="px-4 py-3"><div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setSelectedId(request.id)} title="View sample request" aria-label={`View ${request.requestNo}`} className="h-8 w-8 shrink-0 rounded-md border border-gray-200 text-gray-600 hover:bg-gray-100"><FontAwesomeIcon icon={faEye} /></button>
                      <button type="button" onClick={() => requestStatusChange(request)} title={request.status === "pending" ? "Mark as dispatched" : "Return to pending"} aria-label={`${request.status === "pending" ? "Dispatch" : "Reopen"} ${request.requestNo}`}
                        className="h-8 w-8 shrink-0 rounded-md border border-[#174B3D]/20 text-[#174B3D] hover:bg-[#174B3D]/5"><FontAwesomeIcon icon={request.status === "pending" ? faCheck : faArrowRotateLeft} /></button>
                    </div></td>
                  </tr>
                ))}
                {!visible.length && <tr><td colSpan={6} className="px-4 py-12 text-center text-sm text-gray-500">{requests.length ? "No samples match these filters." : "No sample requests yet."}</td></tr>}
              </tbody>
            </table>
          </div>
          {filtered.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 px-4 py-3 text-xs text-gray-500">
            <span>{(currentPage - 1) * 10 + 1}-{Math.min(currentPage * 10, filtered.length)} of {filtered.length} requests</span>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1} title="Previous page" aria-label="Previous page" className="h-8 w-8 rounded-md border border-gray-200 disabled:opacity-40"><FontAwesomeIcon icon={faChevronLeft} /></button>
              <span className="min-w-16 text-center">{currentPage} / {pages}</span>
              <button type="button" onClick={() => setPage(currentPage + 1)} disabled={currentPage === pages} title="Next page" aria-label="Next page" className="h-8 w-8 rounded-md border border-gray-200 disabled:opacity-40"><FontAwesomeIcon icon={faChevronRight} /></button>
            </div>
          </div>}
        </div>
      )}

      {selected && !confirmation && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setSelectedId(null)}>
        <div role="dialog" aria-modal="true" aria-labelledby="sample-details-title" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg bg-white shadow-xl" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-start justify-between gap-4 border-b px-5 py-4">
            <div><h3 id="sample-details-title" className="text-lg font-bold text-gray-900">{selected.requestNo}</h3><div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500"><StatusBadge status={selected.status} />{dateLabel(selected.createdAt, true)}</div></div>
            <button type="button" onClick={() => setSelectedId(null)} aria-label="Close details" title="Close details" className="h-8 w-8 shrink-0 rounded-md border border-gray-200 text-gray-500"><FontAwesomeIcon icon={faXmark} /></button>
          </div>
          <div className="space-y-5 p-5">
            <div className="grid gap-4 text-sm sm:grid-cols-2">
              <div><h4 className="mb-2 text-xs font-semibold uppercase text-gray-500">Customer</h4><p className="font-semibold">{selected.customerName}</p><p className="break-all text-gray-600">{selected.customerEmail}</p>{selected.phone && <p className="text-gray-600">{selected.phone}</p>}</div>
              <div><h4 className="mb-2 text-xs font-semibold uppercase text-gray-500">Shipping address</h4><p className="whitespace-pre-line text-gray-700">{[selected.address?.line1, selected.address?.line2, [selected.address?.city, selected.address?.region].filter(Boolean).join(", "), selected.address?.postcode, selected.address?.country].filter(Boolean).join("\n")}</p></div>
            </div>
            <div><div className="mb-2 flex items-center justify-between text-sm"><h4 className="font-semibold">Requested coffees</h4><span className="text-gray-500">{selected.totalSamples} samples · {selected.sampleType}</span></div>
              <div className="overflow-x-auto rounded-md border border-gray-200"><table className="w-full min-w-[580px] text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr>{["Farm", "Region", "Variety", "Process", "Samples"].map((label) => <th key={label} className="px-3 py-2 font-semibold">{label}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-100">{selected.items.map((item) => <tr key={item.inventoryItemId}><td className="px-3 py-3">{item.farm || "-"}</td><td className="px-3 py-3">{item.region || "-"}</td><td className="px-3 py-3">{[item.harvestYear, item.variety].filter(Boolean).join(" - ")}</td><td className="px-3 py-3">{item.process || "-"}</td><td className="px-3 py-3 font-semibold tabular-nums">{item.quantity}</td></tr>)}</tbody>
              </table></div>
            </div>
            {selected.notes && <div><h4 className="mb-1 text-xs font-semibold uppercase text-gray-500">Notes</h4><p className="whitespace-pre-wrap break-words text-sm text-gray-700">{selected.notes}</p></div>}
            <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-xs text-gray-500">
              <span>Emails: {selected.notifications?.status === "sent" ? "Sent" : selected.notifications?.status === "partial" ? "Some failed" : selected.notifications?.status === "failed" ? "Failed" : "Not confirmed"}</span>
              {selected.dispatchedAt && <span>Dispatched {dateLabel(selected.dispatchedAt, true)}</span>}
            </div>
          </div>
          <div className="flex justify-end border-t px-5 py-4"><button type="button" onClick={() => requestStatusChange(selected)} className="inline-flex h-10 items-center gap-2 rounded-md bg-[#174B3D] px-4 text-sm font-semibold text-white hover:bg-[#103b30]"><FontAwesomeIcon icon={selected.status === "pending" ? faCheck : faArrowRotateLeft} />{selected.status === "pending" ? "Mark as dispatched" : "Return to pending"}</button></div>
        </div>
      </div>}

      {confirmation && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="sample-confirm-title" className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
          <h3 id="sample-confirm-title" className="text-lg font-bold text-gray-900">{confirmation.status === "dispatched" ? "Confirm dispatch" : "Return to pending?"}</h3>
          <p className="mt-2 text-sm text-gray-600">{confirmRequest?.requestNo || confirmation.id} · {confirmRequest?.customerName}</p>
          <p className="mt-2 text-sm text-gray-600">{confirmation.status === "dispatched" ? "Mark these samples as dispatched?" : "Mark this request as pending again?"}</p>
          {changeError && <p role="alert" className="mt-3 text-sm text-red-700">{changeError}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" disabled={saving} onClick={() => setConfirmation(null)} className="h-10 rounded-md border border-gray-200 px-4 text-sm text-gray-600 disabled:opacity-50">Cancel</button>
            <button type="button" disabled={saving} onClick={confirmStatusChange} className="inline-flex h-10 items-center gap-2 rounded-md bg-[#174B3D] px-4 text-sm font-semibold text-white disabled:opacity-50"><FontAwesomeIcon icon={saving ? faSpinner : faCheck} spin={saving} />{saving ? "Saving..." : "Confirm"}</button>
          </div>
        </div>
      </div>}
    </section>
  );
};

export default Samples;
