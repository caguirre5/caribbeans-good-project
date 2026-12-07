import Loader from '../../../components/Loader';
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  getFirestore,
  collection,
  deleteDoc,
  doc,
  getDocs,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
} from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEnvelope, faClipboard, faTrash } from '@fortawesome/free-solid-svg-icons';
import {
  applyInventoryOutForSource,
  reverseInventoryOutForSource,
  type InventoryStockLine,
} from "../../../utils/inventoryStock";
import {
  auditErrorMessage,
  writeAuditLog,
} from "../../../utils/auditLog";
import { OrderPhotoHistory, OrderPhotoPicker, orderPhotoApi, orderPhotosEnabled, type PhotoDraft } from "../../../components/OrderDispatchPhotos";
import { addOrderPhotoToEmail, dispatchPhotoPatch, isDispatchPhoto, isDispatchStatus, performOrderStatusChange, type DispatchPhoto } from "../../../utils/orderDispatchPhotos";

interface OrderItem {
  bagKg?: number;
  bags?: number;
  lineKg?: number;
  unitPricePerKg?: number;
  lineSubtotal?: number;
  varietyName?: string;
  sourceType?: string;
  contractId?: string;
  contractNo?: string;
  contractSelectionIndex?: number;
  [k: string]: any;
}

interface Order {
  id: string;
  orderNoShort?: string | null;
  customerName: string | null;
  customerEmail: string | null;
  createdAt: Date | null;
  status: string;
  totals: { total: number; currency: string; deliveryFee: number; };
  items: OrderItem[];
  deliveryMethod?: 'economy' | 'express' | 'saturday' | string | null;
  address?: string | null;
  notes?: string | null;
  preferredDeliveryDate?: Date | null;
  phone?: string | null;    
  trackingNumber?: string | null;
  activeDispatchPhotoId?: string | null;
  dispatchCycleId?: string | null;
  preparationPhotos?: DispatchPhoto[];
}


const currencyFmt = (value: number, currency: string) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);

function friendlyStatus(o: Order) {
  if (o.status !== "handoff") return o.status;
  const isPickup = o.deliveryMethod === "pickup";
  return isPickup ? "Ready for pickup" : "On the way";
}

function prettyStatus(status?: string | null, deliveryMethod?: string | null): string {
  const st = (status ?? "").toLowerCase().trim();
  if (st !== "handoff") return status ?? "";

  const mode = (deliveryMethod ?? "").toLowerCase().trim();
  return mode === "pickup" ? "Ready for pickup" : "On the way";
}

function isOrderStockAffectingStatus(status?: string | null): boolean {
  const st = (status ?? "").toLowerCase().trim();
  return st === "handoff" || st === "completed";
}


const labelForEmail = (o: Order, st: string) => {
  if (st !== "handoff") return st;
  return (o.deliveryMethod === "pickup") ? "Ready for pickup" : "On the way";
};

const statusColors: Record<string, string> = {
  pending: "bg-orange-100 text-orange-700 border-orange-300",
  processing: "bg-green-100 text-green-700 border-green-300",
  handoff: "bg-indigo-100 text-indigo-700 border-indigo-300",
  completed: "bg-gray-100 text-gray-700 border-gray-300",
  cancelled: "bg-red-100 text-red-700 border-red-300",
};

const toMaybeDate = (v: any): Date | null =>
  v?.toDate?.() ?? (v ? new Date(v) : null);

const isContractReservedItem = (item: OrderItem) =>
  item.sourceType === "contract_reserved" && !!item.contractId;

const inventoryLinesFromOrder = (
  order: Order,
  filter?: (item: OrderItem) => boolean
): InventoryStockLine[] =>
  (order.items || []).filter((item) => (filter ? filter(item) : true)).map((item) => ({
    inventoryItemId: item.inventoryItemId || null,
    label: item.varietyName || "(Unknown variety)",
    bags: Number(item.bags) || 0,
    bagKg: Number(item.bagKg) || 24,
    unitPricePerKg: Number(item.unitPricePerKg) || 0,
  }));

// pequeño hook para debounce de búsqueda
const normalizeInventoryLabel = (value: any) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const inventoryItemLabels = (item: any) => {
  const farm = String(item.farm ?? "").trim();
  const variety = String(item.variety ?? "").trim();
  const harvestYear = String(item.harvestYear ?? "").trim();
  const yearVariety = harvestYear ? `${harvestYear} - ${variety}` : variety;

  return [
    farm ? `${yearVariety} (${farm})` : yearVariety,
    yearVariety,
    farm ? `${variety} (${farm})` : variety,
    variety,
  ].filter(Boolean);
};

const resolveInventoryLinesFromOrder = async (
  order: Order,
  filter?: (item: OrderItem) => boolean
): Promise<InventoryStockLine[]> => {
  const lines = inventoryLinesFromOrder(order, filter);
  if (lines.every((line) => line.inventoryItemId)) return lines;

  const db = getFirestore();
  const snap = await getDocs(collection(db, "inventoryItems"));
  const index = new Map<string, { id: string; bagKg: number; pricePerKg: number }[]>();

  snap.docs.forEach((docSnap) => {
    const item = docSnap.data() as any;
    const entry = {
      id: docSnap.id,
      bagKg: Number(item.bagSizeKg) || 24,
      pricePerKg: Number(item.pricePerKg) || 0,
    };

    inventoryItemLabels(item).forEach((label) => {
      const key = normalizeInventoryLabel(label);
      if (!key) return;
      index.set(key, [...(index.get(key) || []), entry]);
    });
  });

  return lines.map((line) => {
    if (line.inventoryItemId) return line;

    const matches = index.get(normalizeInventoryLabel(line.label)) || [];
    const uniqueMatches = Array.from(new Map(matches.map((match) => [match.id, match])).values());

    if (uniqueMatches.length !== 1) {
      throw new Error(
        `Inventory item id is missing for ${line.label}. ${
          uniqueMatches.length > 1
            ? "More than one inventory item matches this name."
            : "No inventory item matches this name."
        }`
      );
    }

    const match = uniqueMatches[0];
    return {
      ...line,
      inventoryItemId: match.id,
      bagKg: line.bagKg || match.bagKg,
      unitPricePerKg: line.unitPricePerKg || match.pricePerKg,
    };
  });
};

const adjustContractRemainingForOrder = async (order: Order, direction: -1 | 1) => {
  const reservedItems = (order.items || []).filter(isContractReservedItem);
  if (!reservedItems.length) return;

  const byContract = new Map<string, OrderItem[]>();
  reservedItems.forEach((item) => {
    if (!item.contractId) return;
    byContract.set(item.contractId, [...(byContract.get(item.contractId) || []), item]);
  });

  const db = getFirestore();

  for (const [contractId, items] of byContract.entries()) {
    const contractRef = doc(db, "contracts", contractId);

    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(contractRef);
      if (!snap.exists()) throw new Error("Contract not found: " + contractId);

      const contract = snap.data() as any;
      const details = contract.details || {};
      const selections = Array.isArray(details.selections) ? [...details.selections] : [];
      const existingHistory = Array.isArray(contract.dispatchHistory)
        ? [...contract.dispatchHistory]
        : Array.isArray(details.dispatchHistory)
          ? [...details.dispatchHistory]
          : [];
      const historyWithoutOrder = existingHistory.filter((entry: any) => entry?.orderId !== order.id && entry?.sourceId !== order.id);
      const dispatchLines: any[] = [];

      items.forEach((item) => {
        const index = Number(item.contractSelectionIndex);
        if (!Number.isInteger(index) || index < 0 || index >= selections.length) {
          throw new Error("Contract selection is missing for " + (item.varietyName || "reserved coffee") + ".");
        }

        const selection = { ...selections[index] };
        const bags = Number(item.bags) || 0;
        const bagKg = Number(item.bagKg) || 24;
        const kg = bags * bagKg;
        const currentRemainingBags = Number(selection.remainingBags ?? selection.bags ?? 0) || 0;
        const currentRemainingKg = Number(selection.remainingKg ?? currentRemainingBags * bagKg) || 0;
        const nextRemainingBags = currentRemainingBags + direction * bags;
        const nextRemainingKg = currentRemainingKg + direction * kg;

        if (nextRemainingBags < 0 || nextRemainingKg < 0) {
          throw new Error("Not enough contract reserved coffee remaining for " + (item.varietyName || "reserved coffee") + ".");
        }

        selections[index] = {
          ...selection,
          remainingBags: nextRemainingBags,
          remainingKg: nextRemainingKg,
        };

        if (direction === -1 && bags > 0) {
          dispatchLines.push({
            selectionIndex: index,
            variety: selection.variety || item.varietyName || "reserved coffee",
            bags,
            kg,
            remainingBags: nextRemainingBags,
            remainingKg: nextRemainingKg,
            orderId: order.id,
            orderNo: order.orderNoShort || null,
          });
        }
      });

      const nextDispatchHistory = direction === -1 && dispatchLines.length
        ? [
            ...historyWithoutOrder,
            {
              sourceType: "order",
              sourceId: order.id,
              orderId: order.id,
              orderNo: order.orderNoShort || null,
              dispatchId: order.orderNoShort || order.id.slice(-5).toUpperCase(),
              deliveryMethod: order.deliveryMethod || null,
              createdAt: Timestamp.now(),
              lines: dispatchLines,
            },
          ]
        : historyWithoutOrder;

      transaction.update(contractRef, {
        dispatchHistory: nextDispatchHistory,
        details: {
          ...details,
          selections,
          dispatchHistory: nextDispatchHistory,
        },
        updatedAt: serverTimestamp(),
      });
    });
  }
};

function useDebounced<T>(value: T, delay = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

const OrdersList: React.FC = () => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [updating, setUpdating] = useState(false);

  // ── estados de filtros / orden / búsqueda ───────────────────────────────
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "pending" | "processing" | "handoff" | "completed" | "cancelled">("");
  const [sortBy, setSortBy] = useState<"date_desc" | "date_asc" | "total_desc" | "total_asc">("date_desc");
  
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailBody, setEmailBody] = useState("");
  const [copied, setCopied] = useState(false);

  // Modal de cambio de status
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusToApply, setStatusToApply] = useState<"" | "pending" | "processing" | "handoff" | "completed" | "cancelled">("");
  const [statusConfirm, setStatusConfirm] = useState(false);
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [sendStatusEmail, setSendStatusEmail] = useState(true);
  const [dispatchPhoto, setDispatchPhoto] = useState<PhotoDraft | null>(null);
  const [photoPreparing, setPhotoPreparing] = useState(false);
  const [statusPhase, setStatusPhase] = useState("");
  const [statusFeedback, setStatusFeedback] = useState<{ orderId: string; message: string; warning: boolean } | null>(null);
  const statusLock = useRef(false);
  const statusDialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!statusModalOpen) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    statusDialogRef.current?.focus();
    return () => { document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, [statusModalOpen]);

  const closeStatusModal = () => {
    if (statusLock.current || photoPreparing) return;
    setStatusModalOpen(false); setStatusToApply(""); setStatusConfirm(false);
    setSendStatusEmail(true); setStatusError(""); setDispatchPhoto(null);
  };

  const handleStatusDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); closeStatusModal(); }
    if (event.key !== "Tab") return;
    const controls = Array.from(statusDialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex="0"]'
    ) || []).filter(element => element.getClientRects().length > 0);
    const first = controls[0], last = controls[controls.length - 1];
    if (!first) { event.preventDefault(); statusDialogRef.current?.focus(); }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === statusDialogRef.current)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  // Delete confirmation
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Order | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const searchDebounced = useDebounced(search, 250);

  const [trackingNumber, setTrackingNumber] = useState("");

  const isOnTheWayChange =
  statusToApply === "handoff" &&
  (selectedOrder?.deliveryMethod ?? "").toLowerCase().trim() !== "pickup";


  const buildOrderStatusEmailHTML = (
    orderLabel: string,
    newStatus: string,
    tracking?: string,
    includeFeedback?: boolean
  ) => `
  <html>
    <body style="margin:0;padding:0;background:#f6f8fa;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f6f8fa;">
        <tr>
          <td align="center" style="padding:24px 12px;">
            <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:620px;background:#ffffff;border:1px solid #eaecef;border-radius:8px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#111;">
              
              <!-- HEADER -->
              <tr>
                <td style="padding:20px 24px 12px;">
                  <h1 style="margin:0;font-size:18px;line-height:1.3;color:#111;">
                    Your order status has changed
                  </h1>
                  <p style="margin:8px 0 0;font-size:14px;line-height:1.6;color:#444;">
                    We wanted to let you know your order <b>#${orderLabel}</b> has been updated.
                  </p>
                </td>
              </tr>

              <!-- DIVIDER -->
              <tr>
                <td style="padding:12px 24px;">
                  <div style="height:1px;background:#eaecef;"></div>
                </td>
              </tr>

              <!-- STATUS -->
              <tr>
                <td style="padding:0 24px 4px;">
                  <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;">
                    <b>New status:</b>
                    <span style="
                      display:inline-block;
                      margin-left:6px;
                      padding:2px 8px;
                      font-size:12px;
                      line-height:1.6;
                      border:1px solid #dfe2e6;
                      border-radius:999px;
                      text-transform:capitalize;
                      background:#f3f4f6;
                      color:#111;
                    ">
                      ${newStatus}
                    </span>
                  </p>

                  ${
                    tracking
                      ? `<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;">
                          <b>Tracking number:</b> 
                          <span style="font-family:monospace;">${tracking}</span>
                        </p>`
                      : ``
                  }
                </td>
              </tr>

              <!-- INFO -->
              <tr>
                <td style="padding:0 24px 16px;">
                  <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#444;">
                    You can review your order any time in <b>My Orders</b>.
                  </p>
                  <p style="margin:0;font-size:14px;line-height:1.6;color:#444;">
                    If you have any questions, simply reply to this email and our team will get back to you.
                  </p>
                </td>
              </tr>

              <!-- FEEDBACK (SOLO COMPLETED) -->
              ${
                includeFeedback
                  ? `
                <tr>
                  <td style="padding:16px 24px;">
                    <div style="height:1px;background:#eaecef;margin-bottom:16px;"></div>

                    <h3 style="margin:0 0 12px;font-size:16px;color:#111;">
                      Before you go, we’d love your feedback
                    </h3>

                    <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;">
                      <b>1. How did you hear about us?</b><br/>
                      You can simply reply to this email.
                    </p>

                    <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#444;">
                      <b>2. Would you review us on Google?</b><br/>
                      If you enjoyed your experience, we’d really appreciate it.
                    </p>

                    <p style="margin:0 0 12px;">
                      <a 
                        href="https://www.google.com/maps/place/Caribbean+Goods/@55.8731176,-4.2693048,17z/data=!3m1!4b1!4m6!3m5!1s0x488847957f8ff411:0x8eabe6bcb3f0edb1!8m2!3d55.8731176!4d-4.2693048!16s/g/11fm6fjqfl?entry=ttu&g_ep=EgoyMDI2MDQwOC4wIKXMDSoASAFQAw==" 
                        style="
                          display:inline-block;
                          background:#2563eb;
                          color:#ffffff;
                          text-decoration:none;
                          padding:8px 14px;
                          border-radius:6px;
                          font-size:13px;
                          font-weight:600;
                        "
                      >
                        Leave a review
                      </a>
                    </p>

                    <p style="margin:0;font-size:14px;line-height:1.6;color:#444;">
                      <b>3. Is there something we can do better?</b><br/>
                      Any feedback helps us improve.
                    </p>
                  </td>
                </tr>
              `
                  : ""
              }

              <!-- FOOTER -->
              <tr>
                <td style="padding:16px 24px 20px;">
                  <p style="margin:0;font-size:13px;line-height:1.6;color:#666;">
                    — Caribbean Goods Team
                  </p>
                </td>
              </tr>

            </table>

            <!-- SMALL FOOTER -->
            <p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:#8a8f98;font-family:Arial,Helvetica,sans-serif;">
              This message was sent regarding order #${orderLabel}.
            </p>
          </td>
        </tr>
      </table>
    </body>
  </html>
  `;

  

  useEffect(() => {
    const fetchOrders = async () => {
      const db = getFirestore();
      const ordersRef = collection(db, "orders");
      const snap = await getDocs(ordersRef);
      const loaded: Order[] = [];
      snap.forEach((docSnap) => {
        if (!docSnap.exists()) return;
        const data: any = docSnap.data();
        loaded.push({
          id: docSnap.id,
          orderNoShort: data.orderNoShort ?? null, // ← LEEMOS EL NUEVO CAMPO
          customerName: data.customerName ?? null,
          customerEmail: data.customerEmail ?? null,
          createdAt: data.createdAt?.toDate?.() ?? null,
          status: data.status ?? "pending",
          totals: {
            total: data.totals?.total ?? 0,
            currency: data.totals?.currency ?? "GBP",
            deliveryFee: data.totals?.deliveryFee ?? 0, 
          },
          items: data.items ?? [],
          deliveryMethod: data.deliveryMethod ?? null,
          address: data.address ?? null,
          notes: data.notes ?? null,
          preferredDeliveryDate: toMaybeDate(data.preferredDeliveryDate),
          phone: data.phone ?? null, 
          trackingNumber: data.trackingNumber ?? null,
          activeDispatchPhotoId: data.activeDispatchPhotoId ?? null,
          dispatchCycleId: data.dispatchCycleId ?? null,
          preparationPhotos: Array.isArray(data.preparationPhotos) ? data.preparationPhotos.filter(isDispatchPhoto) : [],
        });
      });
      setOrders(loaded);
    };
    fetchOrders();
  }, []);

  useEffect(() => {
    if (showEmailModal) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [showEmailModal]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(emailBody);
      setCopied(true);
      setTimeout(() => setCopied(false), 5000);
    } catch {
      console.error("Could not copy. Select manually.");
    }
  };

  const formatFullDate = (d: Date) =>
    d.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });

  // calcula peso total
  const computeTotalKg = (o: Order) =>
    (o.items || []).reduce((acc, it) => {
      if (typeof it.lineKg === "number") return acc + it.lineKg;
      if (typeof it.bags === "number") {
        const bagKg = typeof it.bagKg === "number" ? it.bagKg : 24;
        return acc + it.bags * bagKg;
      }
      return acc;
    }, 0);

  // crea cuerpo de email
  const buildCarrierEmail = (o: Order) => {
    const totalKg = Math.max(0, Math.round(computeTotalKg(o)));
    const service = (o.deliveryMethod?.toString().toUpperCase() || "ECONOMY") + " SERVICE";
    const deliveryText = o.preferredDeliveryDate ? formatFullDate(o.preferredDeliveryDate) : "";
    const timingLine = deliveryText
      ? `Can it be picked up — and delivered (${deliveryText})?\n`
      : `Can it be picked up — and delivered — ?\n`;
    const toAddress = o.address ?? "";
    const fromAddress = "";
    const contact = o.customerName
      ? `${o.customerName}${o.customerEmail ? ` (${o.customerEmail})` : ""}`
      : (o.customerEmail || "");
    const phone = o.phone || "";


    return (
      `Dear WArmstrong,
      
      I would like to coordinate a new pallet delivery.
      ${timingLine}${service}
      Weight ${totalKg} kg
      
      From: ${fromAddress}
      To: ${toAddress}
      Contact: ${contact}${phone ? ` — Phone: ${phone}` : ""}
      
      Thank you,`
      ).trim();
      
  };

  // abrir modal y preparar texto
  const openEmailModal = (o: Order) => {
    setEmailBody(buildCarrierEmail(o));
    setShowEmailModal(true);
  };

  const confirmStatusChange = async () => {
    if (!selectedOrder || !statusToApply || statusLock.current || photoPreparing || !statusConfirm || (isOnTheWayChange && !trackingNumber.trim())) return;
    statusLock.current = true;
    const orderId = selectedOrder.id;
    const orderLabel = selectedOrder.orderNoShort || selectedOrder.id;
    const recipientEmail = selectedOrder.customerEmail || "";
    const auth = getAuth();
    const actor = {
      uid: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
    };

  
    try {
      setStatusSubmitting(true);
      setStatusError("");
      setStatusFeedback(null);
      const photo = orderPhotosEnabled && statusToApply === "handoff" ? dispatchPhoto : null;
      const photoPatch = dispatchPhotoPatch(selectedOrder, statusToApply, photo || undefined);
      let uploadedPhoto: DispatchPhoto | null = null;

      await writeAuditLog({
        action: "order_status_change",
        status: "started",
        actor,
        targetType: "order",
        targetId: orderId,
        targetLabel: orderLabel,
        before: { status: selectedOrder.status },
        after: { status: statusToApply },
        context: {
          customerEmail: recipientEmail,
          sendStatusEmail,
          deliveryMethod: selectedOrder.deliveryMethod || null,
          trackingNumberProvided: isOnTheWayChange ? !!trackingNumber.trim() : null,
        },
      });
  
      const { emailError } = await performOrderStatusChange({
        upload: photo ? async () => {
          setStatusPhase("Uploading photo...");
          uploadedPhoto = await orderPhotoApi.upload(photo.id, photo.cycleId, photo.file, actor.uid || "");
        } : undefined,
        update: async () => {
          setStatusPhase("Updating order...");
          await updateStatus(orderId, statusToApply, {
            ...(isOnTheWayChange ? { trackingNumber: trackingNumber.trim() } : {}), ...photoPatch,
            ...(uploadedPhoto ? { preparationPhotos: [...(selectedOrder.preparationPhotos || []).filter(previous => previous.id !== uploadedPhoto!.id), uploadedPhoto] } : {}),
          });
        },
        notify: sendStatusEmail && recipientEmail ? async () => {
          setStatusPhase("Sending notification...");
          const token = await auth.currentUser?.getIdToken();
          const newStatusLabel = labelForEmail(selectedOrder, statusToApply);
          const trackingToSend = isOnTheWayChange ? trackingNumber.trim() : "";
          const subject = `Your order status is now ${newStatusLabel}`;
          let html = buildOrderStatusEmailHTML(
            orderLabel,
            newStatusLabel,
            trackingToSend || undefined,
            statusToApply === "completed"
          );


          if (uploadedPhoto) {
            html = addOrderPhotoToEmail(html, uploadedPhoto.url, new URL("/Portal?tab=my-orders", window.location.origin).href);
          }
          const res = await fetch(
            `${import.meta.env.VITE_FULL_ENDPOINT}/email/sendCustomEmail`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                recipientEmail,
                subject,
                html,
              }),
            }
          );
  
          if (!res.ok) {
            const t = await res.text().catch(() => "");
            throw new Error(t || "Email send failed.");
          }

          await writeAuditLog({
            action: "order_status_email",
            status: "success",
            actor,
            targetType: "order",
            targetId: orderId,
            targetLabel: orderLabel,
            context: {
              recipientEmail,
              status: statusToApply,
              statusLabel: newStatusLabel,
              sendStatusEmail,
            },
          });
        } : undefined,
      });
      if (emailError) {
          await writeAuditLog({
            action: "order_status_email",
            level: "warning",
            status: "failed",
            actor,
            targetType: "order",
            targetId: orderId,
            targetLabel: orderLabel,
            context: {
              recipientEmail,
              status: statusToApply,
              sendStatusEmail,
            },
            error: emailError,
          });
      }
      setStatusFeedback({ orderId, warning: !!emailError, message: emailError
        ? `Order updated${photo ? " and photo saved" : ""}, but the notification was not confirmed. Check the email logs before resending.`
        : `Order updated${photo ? " and photo saved" : ""}.${sendStatusEmail && recipientEmail ? " Notification sent." : ""}` });

      await writeAuditLog({
        action: "order_status_change",
        status: "success",
        actor,
        targetType: "order",
        targetId: orderId,
        targetLabel: orderLabel,
        before: { status: selectedOrder.status },
        after: { status: statusToApply },
        context: {
          customerEmail: recipientEmail,
          sendStatusEmail,
          deliveryMethod: selectedOrder.deliveryMethod || null,
        },
      });

      setStatusModalOpen(false);
      setStatusToApply("");
      setStatusConfirm(false);
      setSendStatusEmail(true);
      setTrackingNumber("");
      setDispatchPhoto(null);
    } catch (e) {
      console.error(e);
      const message = auditErrorMessage(e, "There was a problem updating the status.");
      setStatusError(`Status was not updated. ${message}`);
      await writeAuditLog({
        action: "order_status_change",
        level: "error",
        status: "failed",
        actor,
        targetType: "order",
        targetId: orderId,
        targetLabel: orderLabel,
        before: { status: selectedOrder.status },
        after: { status: statusToApply },
        context: {
          customerEmail: recipientEmail,
          sendStatusEmail,
          deliveryMethod: selectedOrder.deliveryMethod || null,
          trackingNumberProvided: isOnTheWayChange ? !!trackingNumber.trim() : null,
        },
        error: e,
      });
    } finally {
      setStatusSubmitting(false);
      setStatusPhase("");
      statusLock.current = false;
    }
  };
  
  const openDeleteModal = (order: Order) => {
    setDeleteTarget(order);
    setDeleteConfirmText("");
    setDeleteError("");
    setDeleteModalOpen(true);
  };

  const closeDeleteModal = () => {
    if (deleting) return;
    setDeleteModalOpen(false);
    setDeleteTarget(null);
    setDeleteConfirmText("");
    setDeleteError("");
  };

  const handleDeleteOrder = async () => {
    if (!deleteTarget) return;

    if (deleteConfirmText !== "delete permanently") return;

    if (isOrderStockAffectingStatus(deleteTarget.status)) {
      alert(
        "This order has already affected inventory. Move it to pending, processing, or cancelled first so stock is restored, then delete it."
      );
      return;
    }

    try {
      setDeleting(true);
      setDeleteError("");
      const auth = getAuth();
      const actor = {
        uid: auth.currentUser?.uid || null,
        email: auth.currentUser?.email || null,
      };

      await writeAuditLog({
        action: "order_delete",
        status: "started",
        actor,
        targetType: "order",
        targetId: deleteTarget.id,
        targetLabel: deleteTarget.orderNoShort || deleteTarget.id,
        before: {
          status: deleteTarget.status,
          customerEmail: deleteTarget.customerEmail,
        },
      });

      await deleteDoc(doc(getFirestore(), "orders", deleteTarget.id));

      await writeAuditLog({
        action: "order_delete",
        status: "success",
        actor,
        targetType: "order",
        targetId: deleteTarget.id,
        targetLabel: deleteTarget.orderNoShort || deleteTarget.id,
        before: {
          status: deleteTarget.status,
          customerEmail: deleteTarget.customerEmail,
        },
      });

      setOrders((prev) => prev.filter((order) => order.id !== deleteTarget.id));

      if (selectedOrder?.id === deleteTarget.id) {
        setSelectedOrder(null);
      }

      setDeleteModalOpen(false);
      setDeleteTarget(null);
      setDeleteConfirmText("");
    } catch (err) {
      console.error(err);
      const message = auditErrorMessage(err, "Failed to delete order.");
      setDeleteError(message);
      const auth = getAuth();
      await writeAuditLog({
        action: "order_delete",
        level: "error",
        status: "failed",
        actor: {
          uid: auth.currentUser?.uid || null,
          email: auth.currentUser?.email || null,
        },
        targetType: "order",
        targetId: deleteTarget.id,
        targetLabel: deleteTarget.orderNoShort || deleteTarget.id,
        before: {
          status: deleteTarget.status,
          customerEmail: deleteTarget.customerEmail,
        },
        error: err,
      });
    } finally {
      setDeleting(false);
    }
  };


  const updateStatus = async (orderId: string, newStatus: string, extra?: { trackingNumber?: string; activeDispatchPhotoId?: string | null; dispatchCycleId?: string | null; preparationPhotos?: DispatchPhoto[] }) => {
    try {
      setUpdating(true);
      const auth = getAuth();
      const actor = {
        uid: auth.currentUser?.uid || null,
        email: auth.currentUser?.email || null,
      };
      const orderBeforeUpdate = orders.find((o) => o.id === orderId) || selectedOrder || null;
      const previousStatus = orderBeforeUpdate?.status;
      const appliedStatus = newStatus;

      if (orderBeforeUpdate && previousStatus !== appliedStatus) {
        const previouslyAffectedStock = isOrderStockAffectingStatus(previousStatus);
        const willAffectStock = isOrderStockAffectingStatus(appliedStatus);

        if (willAffectStock && !previouslyAffectedStock) {
          const normalLines = await resolveInventoryLinesFromOrder(
            orderBeforeUpdate,
            (item) => !isContractReservedItem(item)
          );
          const reservedLines = await resolveInventoryLinesFromOrder(
            orderBeforeUpdate,
            isContractReservedItem
          );

          await applyInventoryOutForSource({
            sourceType: "order",
            sourceId: orderId,
            lines: normalLines,
            movementType: "order_out",
            createdBy: auth.currentUser?.uid || null,
            createdByEmail: auth.currentUser?.email || null,
          });

          await applyInventoryOutForSource({
            sourceType: "order",
            sourceId: orderId,
            lines: reservedLines,
            movementType: "reservation_fulfillment",
            releaseReserved: true,
            createdBy: auth.currentUser?.uid || null,
            createdByEmail: auth.currentUser?.email || null,
          });

          await adjustContractRemainingForOrder(orderBeforeUpdate, -1);

          await writeAuditLog({
            action: "order_inventory_apply",
            status: "success",
            actor,
            targetType: "order",
            targetId: orderId,
            targetLabel: orderBeforeUpdate.orderNoShort || orderId,
            before: { status: previousStatus },
            after: { status: appliedStatus },
            context: {
              movement: "out",
              normalLines,
              reservedLines,
            },
          });
        }

        if (previouslyAffectedStock && !willAffectStock) {
          const normalLines = await resolveInventoryLinesFromOrder(
            orderBeforeUpdate,
            (item) => !isContractReservedItem(item)
          );
          const reservedLines = await resolveInventoryLinesFromOrder(
            orderBeforeUpdate,
            isContractReservedItem
          );

          await reverseInventoryOutForSource({
            sourceType: "order",
            sourceId: orderId,
            lines: normalLines,
            createdBy: auth.currentUser?.uid || null,
            createdByEmail: auth.currentUser?.email || null,
          });

          await reverseInventoryOutForSource({
            sourceType: "order",
            sourceId: orderId,
            lines: reservedLines,
            restoreReserved: true,
            createdBy: auth.currentUser?.uid || null,
            createdByEmail: auth.currentUser?.email || null,
          });

          await adjustContractRemainingForOrder(orderBeforeUpdate, 1);

          await writeAuditLog({
            action: "order_inventory_reverse",
            status: "success",
            actor,
            targetType: "order",
            targetId: orderId,
            targetLabel: orderBeforeUpdate.orderNoShort || orderId,
            before: { status: previousStatus },
            after: { status: appliedStatus },
            context: {
              movement: "reversal",
              normalLines,
              reservedLines,
            },
          });
        }
      }

      await updateDoc(doc(getFirestore(), "orders", orderId), {
        status: appliedStatus,
        updatedAt: serverTimestamp(),
        ...extra,
      });

      await writeAuditLog({
        action: "order_firestore_update",
        status: "success",
        actor,
        targetType: "order",
        targetId: orderId,
        targetLabel: orderBeforeUpdate?.orderNoShort || orderId,
        before: { status: previousStatus },
        after: {
          status: appliedStatus,
          trackingNumberUpdated: !!extra?.trackingNumber,
        },
      });

      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? { ...o, status: appliedStatus, ...extra }
            : o
        )

      );
      if (selectedOrder?.id === orderId) {
        setSelectedOrder({ ...selectedOrder, status: appliedStatus, ...extra });
      }
    } catch (err) {
      console.error(err);
      const auth = getAuth();
      await writeAuditLog({
        action: "order_status_internal_step",
        level: "error",
        status: "failed",
        actor: {
          uid: auth.currentUser?.uid || null,
          email: auth.currentUser?.email || null,
        },
        targetType: "order",
        targetId: orderId,
        targetLabel: selectedOrder?.orderNoShort || orderId,
        context: {
          attemptedStatus: newStatus,
          trackingNumberUpdated: !!extra?.trackingNumber,
        },
        error: err,
      });
      throw err;
    } finally {
      setUpdating(false);
    }
  };

  // ── lista filtrada + ordenada ───────────────────────────────────────────
  const filteredAndSorted = useMemo(() => {
    const term = searchDebounced.trim().toLowerCase();
    let list = orders;

    if (term) {
      list = list.filter((o) => {
        const name = (o.customerName || "").toLowerCase();
        const email = (o.customerEmail || "").toLowerCase();
        const id = o.id.toLowerCase();
        const shortNo = (o.orderNoShort || "").toLowerCase(); // ← incluir en búsqueda
        return (
          name.includes(term) ||
          email.includes(term) ||
          id.includes(term) ||
          shortNo.includes(term)
        );
      });
    }

    if (statusFilter) {
      list = list.filter((o) => o.status === statusFilter);
    }

    const byDate = (o: Order) => (o.createdAt ? o.createdAt.getTime() : 0);
    const byTotal = (o: Order) => o.totals.total ?? 0;

    const sorted = [...list].sort((a, b) => {
      switch (sortBy) {
        case "date_asc":
          return byDate(a) - byDate(b);
        case "total_desc":
          return byTotal(b) - byTotal(a);
        case "total_asc":
          return byTotal(a) - byTotal(b);
        case "date_desc":
        default:
          return byDate(b) - byDate(a);
      }
    });

    return sorted;
  }, [orders, searchDebounced, statusFilter, sortBy]);

  // ───────────────────────────────────────────────────────────────────────────────

// ==========================
// RETURN: DETAIL (selectedOrder)
// ==========================
if (selectedOrder) {
  const o = selectedOrder;
  const orderLabel = o.orderNoShort || o.id;

  return (
    <div className="bg-white p-4 rounded-lg shadow-md">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-4 border-b pb-3">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Order #{orderLabel}</h2>
          <p className="text-sm text-gray-500">
            Review items, fulfilment details and update status.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setSelectedOrder(null)}
            className="h-9 px-3 rounded-md text-sm font-medium inline-flex items-center gap-2 border border-gray-200 bg-white hover:bg-gray-100"
            title="Back to orders"
          >
            ← Back
          </button>

          <button
            onClick={() => openEmailModal(o)}
            className="h-9 px-3 rounded-md text-sm font-medium inline-flex items-center gap-2 border bg-[#174B3D] text-white border-[#174B3D] hover:bg-[#0f3a2d]"
            title="Generate email template"
          >
            <FontAwesomeIcon icon={faEnvelope} />
            Generate
          </button>

          <button
            onClick={() => openDeleteModal(o)}
            className="h-9 px-3 rounded-md text-sm font-medium inline-flex items-center gap-2 border border-red-200 bg-white text-red-700 hover:bg-red-50"
            title="Delete order"
          >
            <FontAwesomeIcon icon={faTrash} />
            Delete
          </button>
        </div>
      </div>

      {/* Top row: Status + Update */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <span
            className={`text-xs px-2 py-1 rounded-full border uppercase tracking-wide ${
              statusColors[o.status] || "bg-gray-100 text-gray-700 border-gray-300"
            }`}
          >
            {friendlyStatus(o)}
          </span>
          {o.deliveryMethod && (
            <span className="text-xs text-gray-500">
              · <span className="capitalize">{o.deliveryMethod}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-700">Update status</span>
          <select
            value={o.status}
            disabled={updating}
            onChange={(e) => {
              setStatusToApply(e.target.value as any);
              setStatusConfirm(false);
              setStatusError("");
              setSendStatusEmail(true);
              setTrackingNumber("");
              setDispatchPhoto(null);
              setPhotoPreparing(false);
              setStatusModalOpen(true);
            }}
            className="border border-gray-300 px-2 py-1 rounded-md text-sm bg-white"
            title="Update status"
          >
            <option value="pending">pending</option>
            <option value="processing">processing</option>
            <option value="handoff">{prettyStatus("handoff", o.deliveryMethod)}</option>
            <option value="completed">completed</option>
            <option value="cancelled">cancelled</option>
          </select>
        </div>
      </div>

      {/* Meta blocks */}
      {statusFeedback?.orderId === o.id && <p role="status" className={`mb-4 rounded-md border p-3 text-sm ${statusFeedback.warning ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>{statusFeedback.message}</p>}
      <div className="grid md:grid-cols-2 gap-6 mb-6">
        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1">Customer</p>
          <p className="text-sm text-gray-900 font-semibold">
            {o.customerName || "(No name)"}
          </p>
          {o.customerEmail ? (
            <a className="text-sm text-blue-600 underline" href={`mailto:${o.customerEmail}`}>
              {o.customerEmail}
            </a>
          ) : (
            <p className="text-sm text-gray-500">—</p>
          )}
          {o.phone && (
            <p className="text-sm text-gray-700 mt-1">
              Phone: <span className="font-medium">{o.phone}</span>
            </p>
          )}
        </div>

        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1">Meta</p>
          <p className="text-sm text-gray-700">
            Created: {o.createdAt ? o.createdAt.toLocaleString() : "—"}
          </p>
          <p className="text-sm text-gray-700 break-all">
            ID: <span className="font-mono">{o.id}</span>
          </p>
        </div>
      </div>

      {/* Fulfilment / Address */}
      <div className="grid md:grid-cols-2 gap-6 mb-6">
        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1">Fulfilment</p>
          <p className="text-sm text-gray-800">
            Method:{" "}
            <span className="font-medium capitalize">
              {o.deliveryMethod ? o.deliveryMethod : "—"}
            </span>
          </p>
          <p className="text-sm text-gray-800">
            Preferred date:{" "}
            <span className="font-medium">
              {o.preferredDeliveryDate ? o.preferredDeliveryDate.toLocaleString() : "—"}
            </span>
          </p>
          {o.trackingNumber && (
            <p className="text-sm text-gray-800">
              Tracking: <span className="font-mono">{o.trackingNumber}</span>
            </p>
          )}
        </div>

        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1">Address & Notes</p>

          <div className="rounded-md border border-gray-200 bg-gray-50 p-3">
            <p className={`text-sm ${o.address ? "text-gray-800" : "text-gray-500"}`}>
              <span className="font-medium">Address:</span>{" "}
              {o.address ? <span className="break-words">{o.address}</span> : "—"}
            </p>

            <p className={`text-sm mt-2 ${o.notes ? "text-gray-800" : "text-gray-500"}`}>
              <span className="font-medium">Notes:</span>{" "}
              {o.notes ? (
                <span className="whitespace-pre-wrap break-words">{o.notes}</span>
              ) : (
                "—"
              )}
            </p>
          </div>
        </div>
      </div>

      {orderPhotosEnabled && <OrderPhotoHistory key={o.id} orderId={o.id} activePhotoId={isDispatchStatus(o.status) ? o.activeDispatchPhotoId : null} />}

      {/* Items */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-gray-700">Items</span>
          <span className="text-xs text-gray-500">
            {o.items?.length ? `${o.items.length} item(s)` : "0 items"}
          </span>
        </div>

        {o.items?.length ? (
          <div className="overflow-x-auto rounded-md border border-gray-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr className="text-left">
                  <th className="px-3 py-2 text-xs font-semibold text-gray-600 uppercase tracking-wide border-b">
                    Variety
                  </th>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-600 uppercase tracking-wide border-b text-right">
                    Bags
                  </th>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-600 uppercase tracking-wide border-b text-right">
                    Bag (kg)
                  </th>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-600 uppercase tracking-wide border-b text-right">
                    Line kg
                  </th>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-600 uppercase tracking-wide border-b text-right">
                    Unit / kg
                  </th>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-600 uppercase tracking-wide border-b text-right">
                    Subtotal
                  </th>
                </tr>
              </thead>
              <tbody>
                {o.items.map((it, i) => (
                  <tr key={i} className="hover:bg-gray-50">
                    <td className="px-3 py-2 border-b">{it.varietyName ?? "—"}</td>
                    <td className="px-3 py-2 border-b text-right">
                      {typeof it.bags === "number" ? it.bags : "—"}
                    </td>
                    <td className="px-3 py-2 border-b text-right">
                      {typeof it.bagKg === "number" ? it.bagKg : "—"}
                    </td>
                    <td className="px-3 py-2 border-b text-right">
                      {typeof it.lineKg === "number" ? it.lineKg : "—"}
                    </td>
                    <td className="px-3 py-2 border-b text-right">
                      {typeof it.unitPricePerKg === "number"
                        ? currencyFmt(it.unitPricePerKg, o.totals.currency)
                        : "—"}
                    </td>
                    <td className="px-3 py-2 border-b text-right">
                      {typeof it.lineSubtotal === "number"
                        ? currencyFmt(it.lineSubtotal, o.totals.currency)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-gray-500 italic">No items.</p>
        )}

        {/* Totals (same vibe as CompanyManager blocks) */}
        <div className="mt-4 flex justify-end">
          <div className="w-full md:w-auto md:min-w-[280px] rounded-md border border-gray-200 bg-gray-50 p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-600">Delivery fee</span>
              <span className="font-medium">
                {currencyFmt(o.totals?.deliveryFee ?? 0, o.totals?.currency ?? "GBP")}
              </span>
            </div>
            <div className="border-t my-3" />
            <div className="flex items-center justify-between text-base">
              <span className="font-semibold text-gray-900">Total</span>
              <span className="font-bold text-gray-900">
                {currencyFmt(o.totals?.total ?? 0, o.totals?.currency ?? "GBP")}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* MODAL: Email Template (CompanyManager style) */}
      {showEmailModal && (
        <div className="fixed inset-0 flex items-center justify-center z-50 bg-black bg-opacity-50">
          <div className="bg-white p-6 rounded-lg shadow-lg max-w-2xl w-full">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-lg font-bold">Email Template</h2>
              <button
                onClick={() => setShowEmailModal(false)}
                className="h-9 w-9 rounded-md border border-gray-200 bg-white hover:bg-gray-100 inline-flex items-center justify-center"
                aria-label="Close"
                title="Close"
              >
                ×
              </button>
            </div>

            <p className="text-sm text-gray-600 mb-4">
              Generated message to send to your carrier. Edit as needed, then copy.
            </p>

            <textarea
              className="w-full border border-gray-300 px-3 py-2 rounded-md text-sm bg-white leading-6 min-h-[260px]"
              value={emailBody}
              onChange={(e) => setEmailBody(e.target.value)}
            />

            <div className="flex items-center justify-between mt-4">
              <div className="text-xs text-gray-500">
                Tip: If pickup only, the timing line can be blank.
              </div>

              <button
                onClick={handleCopy}
                disabled={copied}
                className={[
                  "h-9 px-3 rounded-md text-sm font-medium inline-flex items-center gap-2 border",
                  copied
                    ? "bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed"
                    : "bg-[#174B3D] text-white border-[#174B3D] hover:bg-[#0f3a2d]",
                ].join(" ")}
              >
                {copied ? (
                  "Copied"
                ) : (
                  <>
                    <FontAwesomeIcon icon={faClipboard} />
                    Copy
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Confirm delete */}
      {deleteModalOpen && deleteTarget && (
        <div className="fixed inset-0 flex items-center justify-center z-50 bg-black bg-opacity-50">
          <div className="bg-white p-6 rounded-lg shadow-lg max-w-md w-full">
            <h2 className="text-lg font-bold mb-2">Confirm Delete</h2>

            <p className="text-sm text-gray-700 mb-2">
              You are about to permanently delete order{" "}
              <b>#{deleteTarget.orderNoShort || deleteTarget.id}</b>.
            </p>

            {isOrderStockAffectingStatus(deleteTarget.status) ? (
              <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3 mb-4">
                This order has already affected inventory. Move it to pending, processing, or cancelled first so stock is restored, then delete it.
              </p>
            ) : (
              <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-3 mb-4">
                This cannot be undone. Type <strong>delete permanently</strong> to confirm.
              </p>
            )}

            {deleteError && (
              <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3 mb-4">
                {deleteError}
              </p>
            )}

            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              className="border px-3 py-2 w-full rounded mb-4 text-sm"
              disabled={deleting || isOrderStockAffectingStatus(deleteTarget.status)}
              placeholder="delete permanently"
            />

            <div className="flex justify-end gap-2">
              <button
                onClick={closeDeleteModal}
                className="px-4 py-2 rounded bg-gray-200 hover:bg-gray-300 text-sm"
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteOrder}
                className="px-4 py-2 rounded bg-red-600 text-white hover:bg-red-700 text-sm disabled:opacity-50"
                disabled={
                  deleting ||
                  isOrderStockAffectingStatus(deleteTarget.status) ||
                  deleteConfirmText !== "delete permanently"
                }
              >
                {deleting ? <Loader variant="inline" label="Deleting..." /> : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Confirm status change (CompanyManager style) */}
      {statusModalOpen && selectedOrder && (
        <div className="fixed inset-0 flex items-center justify-center z-50 bg-black bg-opacity-50 p-4">
          <div ref={statusDialogRef} tabIndex={-1} onKeyDown={handleStatusDialogKeyDown} role="dialog" aria-modal="true" aria-labelledby="order-status-title" aria-busy={statusSubmitting || photoPreparing} className="max-h-[90dvh] overflow-y-auto bg-white p-5 rounded-lg shadow-lg max-w-md w-full outline-none">
            <h2 id="order-status-title" className="text-lg font-bold mb-2">Confirm status update</h2>

            <p className="text-sm text-gray-600 mb-4">
              You’re about to change the status of order{" "}
              <b>#{selectedOrder.orderNoShort || selectedOrder.id}</b>.
            </p>

            <div className="flex items-center gap-2 mb-3">
              <span className="capitalize px-2 py-1 rounded-full border text-xs">
                {friendlyStatus(selectedOrder)}
              </span>
              <span className="text-gray-400">→</span>
              <span className="capitalize px-2 py-1 rounded-full border text-xs">
                {prettyStatus(statusToApply, selectedOrder.deliveryMethod) || "—"}
              </span>
            </div>

            <label className="flex items-start gap-3 text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded p-3 mb-3">
              <input
                type="checkbox"
                checked={sendStatusEmail && !!selectedOrder.customerEmail}
                disabled={statusSubmitting || !selectedOrder.customerEmail}
                onChange={(e) => setSendStatusEmail(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span>
                Send status notification email to{" "}
                <b>{selectedOrder.customerEmail || "(no email on file)"}</b>.
                {!selectedOrder.customerEmail && (
                  <span className="block text-xs text-amber-700 mt-1">
                    This order does not have a customer email.
                  </span>
                )}
              </span>
            </label>

            <label className="flex items-start gap-2 text-sm mb-3">
              <input
                type="checkbox"
                checked={statusConfirm}
                disabled={statusSubmitting}
                onChange={(e) => setStatusConfirm(e.target.checked)}
                className="h-4 w-4"
              />
              <span>I understand and want to proceed.</span>
            </label>

            {isOnTheWayChange && (
              <div className="space-y-1 mb-3">
                <label className="text-xs font-semibold text-gray-700">
                  Tracking number (required for “On the way”)
                </label>
                <input
                  value={trackingNumber}
                  disabled={statusSubmitting}
                  onChange={(e) => {
                    setTrackingNumber(e.target.value);
                    setStatusError("");
                  }}
                  placeholder="e.g. WAX123456789GB"
                  className="w-full border border-gray-300 px-3 py-2 rounded-md text-sm bg-white"
                />
                <p className="text-xs text-gray-500">
                  This will be included if the notification email is sent to the customer.
                </p>
              </div>
            )}

            {orderPhotosEnabled && statusToApply === "handoff" && <OrderPhotoPicker value={dispatchPhoto} onChange={setDispatchPhoto} disabled={statusSubmitting} onBusy={setPhotoPreparing} cycleId={isDispatchStatus(selectedOrder.status) ? selectedOrder.dispatchCycleId : null} />}
            {selectedOrder.activeDispatchPhotoId && !isDispatchStatus(statusToApply) && <p className="mb-3 text-xs text-amber-800">The previous preparation photo will remain in history, but will no longer belong to the current dispatch.</p>}
            {statusSubmitting && <Loader variant="inline" className="mb-3 text-sm text-[#174B3D]" label={statusPhase || "Updating..."} />}

            {statusError && (
              <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3 mb-3">
                {statusError}
              </p>
            )}

            <div className="flex justify-end gap-2 mt-5">
              <button
                className="px-4 py-2 bg-gray-300 rounded hover:bg-gray-400 text-sm"
                disabled={statusSubmitting || photoPreparing}
                onClick={closeStatusModal}
              >
                Cancel
              </button>

              <button
                className={[
                  "px-4 py-2 rounded text-sm text-white",
                  statusSubmitting || photoPreparing ||
                  !statusConfirm ||
                  (isOnTheWayChange && !trackingNumber.trim())
                    ? "bg-[#174B3D] opacity-70 cursor-not-allowed"
                    : "bg-[#174B3D] hover:bg-[#0f3a2d]",
                ].join(" ")}
                disabled={
                  !statusConfirm ||
                  statusSubmitting || photoPreparing ||
                  (isOnTheWayChange && !trackingNumber.trim())
                }
                onClick={confirmStatusChange}
              >
                {statusSubmitting ? <Loader variant="inline" label="Updating…" /> : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================
// RETURN: LIST (no selectedOrder)
// ==========================
return (
  <div className="bg-white p-4 rounded-lg shadow-md">
    {/* Header */}
    <div className="flex items-center justify-between gap-3 mb-4 border-b pb-3">
      <div>
        <h2 className="text-lg font-bold text-gray-900">Orders</h2>
        <p className="text-sm text-gray-500">
          Search, filter and open an order to manage fulfilment.
        </p>
      </div>

      <button
        onClick={() => {
          setSearch("");
          setStatusFilter("");
          setSortBy("date_desc");
        }}
        className="text-gray-500 hover:text-gray-700"
        title="Reset filters"
      >
        <span className="text-sm font-semibold">Reset</span>
      </button>
    </div>

    {/* Controls */}
    <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3 mb-4">
      <div className="flex flex-col md:flex-row gap-2 w-full md:w-auto">
        {/* search */}
        <input
          type="text"
          placeholder="Search name, email or order no…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="border border-gray-300 px-2 py-1 rounded-md text-sm w-full md:w-80 bg-white"
        />

        {/* status */}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="border border-gray-300 px-2 py-1 rounded-md text-sm bg-white"
        >
          <option value="">All statuses</option>
          <option value="pending">pending</option>
          <option value="processing">processing</option>
          <option value="handoff">handoff</option>
          <option value="completed">completed</option>
          <option value="cancelled">cancelled</option>
        </select>

        {/* sort */}
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as any)}
          className="border border-gray-300 px-2 py-1 rounded-md text-sm bg-white"
        >
          <option value="date_desc">Newest first</option>
          <option value="date_asc">Oldest first</option>
          <option value="total_desc">Total: high → low</option>
          <option value="total_asc">Total: low → high</option>
        </select>
      </div>

      <div className="text-xs text-gray-500">
        {filteredAndSorted.length} order(s)
      </div>
    </div>

    {/* List */}
    {filteredAndSorted.length === 0 ? (
      <p className="text-sm text-gray-500 italic">No orders match your filters.</p>
    ) : (
      <div className="divide-y divide-gray-100">
        {filteredAndSorted.map((o) => {
          const orderLabel = o.orderNoShort || o.id;
          return (
            <button
              key={o.id}
              type="button"
              className="w-full text-left py-3"
              onClick={() => setSelectedOrder(o)}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-sm text-gray-900 truncate">
                      Order #{orderLabel}
                    </span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full border ${
                        statusColors[o.status] || "bg-gray-100 text-gray-700 border-gray-300"
                      }`}
                    >
                      {friendlyStatus(o)}
                    </span>
                  </div>

                  <div className="text-sm text-gray-600 truncate mt-0.5">
                    {o.customerName || "(No name)"} — {o.customerEmail || ""}
                  </div>

                  <div className="text-xs text-gray-500 mt-1">
                    {o.createdAt ? o.createdAt.toLocaleString() : "No date"}
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <div className="text-sm font-semibold text-gray-900">
                    {currencyFmt(o.totals.total, o.totals.currency)}
                  </div>
                  <div className="text-xs text-gray-500">
                    Fee: {currencyFmt(o.totals?.deliveryFee ?? 0, o.totals?.currency ?? "GBP")}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    )}
  </div>
);

};

export default OrdersList;
