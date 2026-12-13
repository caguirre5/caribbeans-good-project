import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  type Firestore,
} from "firebase/firestore";

export type SampleStatus = "pending" | "dispatched";
export type SampleType = "Green" | "Roasted";
export const MAX_SAMPLES = 6;

export type SampleItem = {
  inventoryItemId: string;
  varietyName: string;
  farm: string;
  region: string;
  variety: string;
  harvestYear: string;
  process: string;
  tastingNotes: string;
  quantity: number;
};

export type SampleAddress = {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postcode: string;
  country: string;
};

export type SampleRequest = {
  id: string;
  requestNo: string;
  createdBy: string;
  createdByEmail?: string;
  source?: 'admin';
  customerUid?: string | null;
  company?: string;
  notifyCustomer?: boolean;
  customerName: string;
  customerEmail: string;
  phone: string;
  address: SampleAddress;
  notes: string;
  sampleType: SampleType;
  items: SampleItem[];
  totalSamples: number;
  status: SampleStatus;
  createdAt: any;
  updatedAt: any;
  dispatchedAt: any;
  dispatchedBy: string | null;
  notifications?: { status: "pending" | "sent" | "partial" | "failed" | "unconfirmed"; failedRecipients?: string[] };
};

type CreateSampleInput = {
  requestId: string;
  createdBy: string;
  customerName: string;
  customerEmail: string;
  phone: string;
  address: SampleAddress;
  notes: string;
  sampleType: SampleType;
  items: { inventoryItemId: string; quantity: number }[];
};

const text = (value: unknown) => String(value ?? "").trim();

export const snapshotSampleItem = (id: string, inventory: Record<string, unknown>, quantity: number): SampleItem => {
  const variety = text(inventory.variety);
  const harvestYear = text(inventory.harvestYear);
  const farm = text(inventory.farm);
  const yearVariety = harvestYear ? `${harvestYear} - ${variety}` : variety;
  return {
    inventoryItemId: id,
    varietyName: farm ? `${yearVariety} (${farm})` : yearVariety,
    farm,
    region: text(inventory.region),
    variety,
    harvestYear,
    process: text(inventory.process),
    tastingNotes: text(inventory.tastingNotes),
    quantity,
  };
};

export const createSampleRequest = async (db: Firestore, input: CreateSampleInput) => {
  if (!input.createdBy || !input.customerEmail.trim()) throw new Error("Please sign in before requesting samples.");
  if (!input.customerName.trim() || !input.address.line1.trim() || !input.address.city.trim() ||
    !input.address.postcode.trim() || !input.address.country.trim()) {
    throw new Error("Please complete your name and shipping address.");
  }
  if (input.sampleType !== "Green" && input.sampleType !== "Roasted") throw new Error("Select a valid sample type.");
  const totalSamples = input.items.reduce((sum, item) => sum + item.quantity, 0);
  if (!input.items.length || input.items.length > MAX_SAMPLES || totalSamples > MAX_SAMPLES ||
    input.items.some((item) => !item.inventoryItemId || !Number.isInteger(item.quantity) || item.quantity < 1) ||
    new Set(input.items.map((item) => item.inventoryItemId)).size !== input.items.length) {
    throw new Error(`Select up to ${MAX_SAMPLES} samples, using whole quantities and no duplicate coffees.`);
  }

  const requestRef = doc(db, "sampleRequests", input.requestId);
  return runTransaction(db, async (transaction) => {
    const existing = await transaction.get(requestRef);
    if (existing.exists()) {
      if (existing.data().createdBy !== input.createdBy) throw new Error("This sample request belongs to another account.");
      return { id: requestRef.id, created: false, items: existing.data().items as SampleItem[] };
    }

    const items: SampleItem[] = [];
    for (const item of input.items) {
      const snap = await transaction.get(doc(db, "inventoryItems", item.inventoryItemId));
      if (!snap.exists()) throw new Error("A selected coffee is no longer available. Please select it again.");
      const inventory = snap.data();
      if (inventory.availableForSamples !== true) {
        throw new Error(`${text(inventory.variety) || "A selected coffee"} is no longer available for samples.`);
      }
      items.push(snapshotSampleItem(snap.id, inventory, item.quantity));
    }

    transaction.set(requestRef, {
      requestNo: `S-${requestRef.id.slice(0, 8).toUpperCase()}`,
      createdBy: input.createdBy,
      customerName: input.customerName.trim(),
      customerEmail: input.customerEmail.trim(),
      phone: input.phone.trim(),
      address: Object.fromEntries(Object.entries(input.address).map(([key, value]) => [key, value.trim()])),
      notes: input.notes.trim(),
      sampleType: input.sampleType,
      items,
      totalSamples,
      status: "pending",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      dispatchedAt: null,
      dispatchedBy: null,
      notifications: { status: "pending" },
    });
    return { id: requestRef.id, created: true, items };
  });
};

export const recordSampleNotifications = async (db: Firestore, id: string, failedRecipients: string[], recipientCount: number) => {
  await updateDoc(doc(db, "sampleRequests", id), {
    notifications: {
      status: failedRecipients.length === 0 ? "sent" : failedRecipients.length === recipientCount ? "failed" : "partial",
      failedRecipients,
      attemptedAt: serverTimestamp(),
    },
    updatedAt: serverTimestamp(),
  });
};

export const changeSampleStatus = async (
  db: Firestore,
  id: string,
  expectedStatus: SampleStatus,
  status: SampleStatus,
  actor: { uid: string; email: string | null },
) => {
  if (!actor.uid || !["pending", "dispatched"].includes(status)) throw new Error("Invalid sample status change.");
  const requestRef = doc(db, "sampleRequests", id);
  const logRef = doc(collection(db, "systemLogs"));
  return runTransaction(db, async (transaction) => {
    const user = await transaction.get(doc(db, "users", actor.uid));
    const roles = user.data()?.roles;
    if (!Array.isArray(roles) || !roles.some((role) => role === "admin" || role === "developer")) {
      throw new Error("Only administrators can update sample requests.");
    }
    const snap = await transaction.get(requestRef);
    if (!snap.exists()) throw new Error("This sample request no longer exists.");
    const request = snap.data();
    if (request.status === status) return false;
    if (request.status !== expectedStatus) throw new Error("This request changed in another session. Review its current status and try again.");
    transaction.update(requestRef, {
      status,
      dispatchedAt: status === "dispatched" ? serverTimestamp() : null,
      dispatchedBy: status === "dispatched" ? actor.uid : null,
      updatedAt: serverTimestamp(),
      statusHistory: [...(Array.isArray(request.statusHistory) ? request.statusHistory : []), {
        from: request.status, to: status, changedBy: actor.uid, changedByEmail: actor.email || "", at: Timestamp.now(),
      }],
    });
    transaction.set(logRef, {
      action: "sample.status.change", level: "info", status: "success",
      actorUid: actor.uid, actorEmail: actor.email,
      targetType: "sampleRequest", targetId: id, targetLabel: request.requestNo || id,
      before: { status: request.status }, after: { status }, createdAt: serverTimestamp(),
    });
    return true;
  });
};
