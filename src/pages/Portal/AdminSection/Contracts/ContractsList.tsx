import Loader from '../../../../components/Loader';
import React, { useEffect, useMemo, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faDownload,
  faSearch,
  faTrash,
  faChevronLeft,
  faUpload,
  faPaperPlane,
} from "@fortawesome/free-solid-svg-icons";
import { useAuth } from "../../../../contexts/AuthContext";
import { AnimatePresence, motion } from "framer-motion";
import ContractLoader from "./Contracts"; // <-- ajusta la ruta si difiere
import {
  collection,
  doc,
  getDocs,
  getFirestore,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import {
  buildStatusEmailHTML,
  buildDispatchEmailHTML,
  DispatchEmailLine,
} from "../../../../components/utils/mailTemplates"; // ajusta la ruta
import {
  applyInventoryOutForSource,
  releaseInventoryReservation,
  reserveInventoryForSource,
  type InventoryStockLine,
} from "../../../../utils/inventoryStock";

interface DispatchHistoryLine {
  variety?: string;
  bags?: number;
  kg?: number;
  remainingBags?: number;
  remainingKg?: number;
}

interface DispatchHistoryEntry {
  createdAt?:
    | { seconds?: number; nanoseconds?: number }
    | { _seconds?: number; _nanoseconds?: number }
    | null;

  // ✅ NEW: dispatch metadata (optional, depends on backend persisting it)
  dispatchId?: string | null;
  deliveryPostcode?: string | null;
  consignmentNumber?: string | null;
  referenceNumber?: string | null;

  lines?: DispatchHistoryLine[];
}

type CompanyDoc = {
  id: string;
  name: string;
  slug?: string;
};

interface Contract {
  id: string;
  contractNo?: string | null;
  name?: string | null;
  email?: string | null;
  s3Url?: string | null;
  fileKey?: string | null;
  status: "pending" | "active" | "completed" | "cancelled" | string;
  createdAt:
    | { seconds: number; nanoseconds: number }
    | { _seconds: number; _nanoseconds: number }
    | null;
  details?: Record<string, any> | null;
  customer?: { fullName?: string; email?: string } | null;
  replacementsSnapshot?: Record<string, any> | null;
  reservation?:
    | {
        startMonth?: string;
        endMonth?: string;
        frequency?: string;
        months?: string | number;
        month1?: string;
        month2?: string;
        year1?: string;
        year2?: string;
        generatedAtUK?: string;
      }
    | null;
  selections?:
    | Array<{
        inventoryItemId?: string | null;
        variety?: string;
        bags?: number;
        bagKg?: number;
        lineKg?: number;
        unitPricePerKg?: number;
        lineSubtotal?: number;
        remainingBags?: number;
        remainingKg?: number;
      }>
    | null;
  totals?:
    | {
        pricePerBagKg?: number;
        totalAmountGBP?: number;
        totalKg?: number;
      }
    | null;
  dispatchHistory?: DispatchHistoryEntry[] | null;
  sharedWithCompany?: boolean;
  companyId?: string | null;
  companyName?: string | null;
  companyAccessIds?: string[];
}

const statusColors: Record<string, string> = {
  pending: "bg-orange-100 text-orange-700 border-orange-300",
  active: "bg-blue-100 text-blue-700 border-blue-300",
  completed: "bg-green-100 text-green-700 border-green-300",
  cancelled: "bg-red-100 text-red-700 border-red-300",
};

const fmtGBP = (n?: number) =>
  typeof n === "number" && !Number.isNaN(n) ? `£${n.toFixed(2)}` : "—";

const fmtNum = (n?: number) =>
  typeof n === "number" && !Number.isNaN(n) ? n.toLocaleString() : "—";

const parseMaybeNumber = (v: any): number | undefined => {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const f = parseFloat(v);
    return Number.isFinite(f) ? f : undefined;
  }
  return undefined;
};

const getSelectionBagKg = (selection: any): number => {
  const bags = parseMaybeNumber(selection?.bags) ?? 0;
  const lineKg = parseMaybeNumber(selection?.lineKg);
  return parseMaybeNumber(selection?.bagKg) ?? (bags > 0 && lineKg ? lineKg / bags : 24);
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const normalizeIds = (raw: any): string[] => {
  if (!Array.isArray(raw)) return [];
  return raw.map((value) => String(value || "").trim()).filter(Boolean);
};

const sameStringSet = (a: string[], b: string[]) => {
  const left = Array.from(new Set(a)).sort();
  const right = Array.from(new Set(b)).sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
};

const contractReportMetrics = (selections: any[]) => {
  const rows = selections.map((it: any) => {
    const totalBags = parseMaybeNumber(it.bags) ?? 0;
    const bagKg = getSelectionBagKg(it);
    const totalKg = parseMaybeNumber(it.lineKg) ?? totalBags * bagKg;
    const remainingBags = parseMaybeNumber(it.remainingBags) ?? totalBags;
    const remainingKg = parseMaybeNumber(it.remainingKg) ?? remainingBags * bagKg;
    const collectedBags = Math.max(0, totalBags - remainingBags);
    const collectedKg = Math.max(0, totalKg - remainingKg);

    return {
      variety: String(it.variety || "Coffee").trim(),
      totalBags,
      totalKg,
      collectedBags,
      collectedKg,
      remainingBags,
      remainingKg,
    };
  });

  const totals = rows.reduce(
    (acc, row) => ({
      totalBags: acc.totalBags + row.totalBags,
      totalKg: acc.totalKg + row.totalKg,
      collectedBags: acc.collectedBags + row.collectedBags,
      collectedKg: acc.collectedKg + row.collectedKg,
      remainingBags: acc.remainingBags + row.remainingBags,
      remainingKg: acc.remainingKg + row.remainingKg,
    }),
    {
      totalBags: 0,
      totalKg: 0,
      collectedBags: 0,
      collectedKg: 0,
      remainingBags: 0,
      remainingKg: 0,
    }
  );

  const completion =
    totals.totalKg > 0 ? Math.round((totals.collectedKg / totals.totalKg) * 100) : 0;

  return { rows, totals, completion };
};

const dispatchHistoryTime = (entry: DispatchHistoryEntry) =>
  (entry.createdAt as any)?.seconds ??
  (entry.createdAt as any)?._seconds ??
  0;

const formatDispatchReportDate = (entry: DispatchHistoryEntry) => {
  const seconds = dispatchHistoryTime(entry);
  if (!seconds) return "—";

  return new Date(seconds * 1000).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const getContractDispatchHistory = (contract: Contract) => {
  const direct = Array.isArray(contract.dispatchHistory) ? contract.dispatchHistory : [];
  if (direct.length > 0) return direct;

  const nested = Array.isArray(contract.details?.dispatchHistory)
    ? (contract.details?.dispatchHistory as DispatchHistoryEntry[])
    : [];
  return nested;
};

const buildContractStatusReportHTML = (opts: {
  roasterName: string;
  contractNo: string;
  monthYear: string;
  metrics: ReturnType<typeof contractReportMetrics>;
  dispatchHistory?: DispatchHistoryEntry[];
}) => {
  const { roasterName, contractNo, monthYear, metrics, dispatchHistory = [] } = opts;
  const { totals, rows, completion } = metrics;

  const lineRows = rows
    .map(
      (row) => `
        <tr>
          <td style="padding:8px 10px;border:1px solid #eaecef;">${row.variety}</td>
          <td style="padding:8px 10px;border:1px solid #eaecef;text-align:right;">${fmtNum(row.totalKg)} kg / ${fmtNum(row.totalBags)} bags</td>
          <td style="padding:8px 10px;border:1px solid #eaecef;text-align:right;">${fmtNum(row.collectedKg)} kg / ${fmtNum(row.collectedBags)} bags</td>
          <td style="padding:8px 10px;border:1px solid #eaecef;text-align:right;">${fmtNum(row.remainingKg)} kg / ${fmtNum(row.remainingBags)} bags</td>
        </tr>`
    )
    .join("");

  const sortedDispatchHistory = dispatchHistory
    .slice()
    .sort((a, b) => dispatchHistoryTime(b) - dispatchHistoryTime(a));

  const dispatchRows = sortedDispatchHistory
    .map((entry, index) => {
      const meta = [
        entry.dispatchId ? `ID: ${entry.dispatchId}` : "",
        entry.deliveryPostcode ? `Postcode: ${entry.deliveryPostcode}` : "",
        entry.consignmentNumber ? `Consignment: ${entry.consignmentNumber}` : "",
        entry.referenceNumber ? `Reference: ${entry.referenceNumber}` : "",
      ]
        .filter(Boolean)
        .join("<br />");

      const lines = (entry.lines || [])
        .map(
          (line) => `
            <div style="margin:0 0 6px;">
              <b>${line.variety || "Coffee"}:</b>
              ${fmtNum(line.kg)} kg / ${fmtNum(line.bags)} bags
            </div>`
        )
        .join("");

      const remaining = (entry.lines || [])
        .map(
          (line) => `
            <div style="margin:0 0 6px;">
              ${fmtNum(line.remainingKg)} kg / ${fmtNum(line.remainingBags)} bags
            </div>`
        )
        .join("");

      return `
        <tr>
          <td style="padding:8px 10px;border:1px solid #eaecef;vertical-align:top;">${formatDispatchReportDate(entry)}</td>
          <td style="padding:8px 10px;border:1px solid #eaecef;vertical-align:top;">${meta || `Dispatch ${sortedDispatchHistory.length - index}`}</td>
          <td style="padding:8px 10px;border:1px solid #eaecef;vertical-align:top;">${lines || "—"}</td>
          <td style="padding:8px 10px;border:1px solid #eaecef;vertical-align:top;">${remaining || "—"}</td>
        </tr>`;
    })
    .join("");

  const dispatchHistoryBlock = sortedDispatchHistory.length
    ? `
              <tr>
                <td style="padding:0 24px 16px;">
                  <h2 style="margin:0 0 10px;font-size:16px;line-height:1.4;color:#111;">Dispatch history</h2>
                  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;border:1px solid #eaecef;font-size:13px;">
                    <thead>
                      <tr style="background:#fafafa;text-align:left;">
                        <th style="padding:8px 10px;border:1px solid #eaecef;">Date</th>
                        <th style="padding:8px 10px;border:1px solid #eaecef;">Dispatch details</th>
                        <th style="padding:8px 10px;border:1px solid #eaecef;">Dispatched</th>
                        <th style="padding:8px 10px;border:1px solid #eaecef;">Remaining after dispatch</th>
                      </tr>
                    </thead>
                    <tbody>${dispatchRows}</tbody>
                  </table>
                </td>
              </tr>`
    : "";

  return `
  <html>
    <body style="margin:0;padding:0;background:#f6f8fa;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f6f8fa;">
        <tr>
          <td align="center" style="padding:24px 12px;">
            <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:660px;background:#ffffff;border:1px solid #eaecef;border-radius:8px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#111;">
              <tr>
                <td style="padding:22px 24px 12px;">
                  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#444;">Hi ${roasterName || "there"},</p>
                  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#444;">I hope you're doing well.</p>
                  <p style="margin:0;font-size:14px;line-height:1.6;color:#444;">
                    Please find below your current contract status with Caribbean Goods for the month of <b>${monthYear}</b>.
                  </p>
                </td>
              </tr>

              <tr><td style="padding:12px 24px;"><div style="height:1px;background:#eaecef;"></div></td></tr>

              <tr>
                <td style="padding:0 24px 16px;">
                  <h2 style="margin:0 0 10px;font-size:16px;line-height:1.4;color:#111;">Contract summary</h2>
                  <p style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#444;"><b>Contract:</b> #${contractNo}</p>
                  <p style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#444;"><b>Contracted volume:</b> ${fmtNum(totals.totalKg)} kg / ${fmtNum(totals.totalBags)} bags</p>
                  <p style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#444;"><b>Coffee collected to date:</b> ${fmtNum(totals.collectedKg)} kg / ${fmtNum(totals.collectedBags)} bags</p>
                  <p style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#444;"><b>Remaining volume to purchase:</b> ${fmtNum(totals.remainingKg)} kg / ${fmtNum(totals.remainingBags)} bags</p>
                  <p style="margin:0;font-size:14px;line-height:1.6;color:#444;"><b>Contract completion:</b> ${completion}%</p>
                </td>
              </tr>

              <tr>
                <td style="padding:0 24px 16px;">
                  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;border:1px solid #eaecef;font-size:13px;">
                    <thead>
                      <tr style="background:#fafafa;text-align:left;">
                        <th style="padding:8px 10px;border:1px solid #eaecef;">Coffee</th>
                        <th style="padding:8px 10px;border:1px solid #eaecef;text-align:right;">Contracted</th>
                        <th style="padding:8px 10px;border:1px solid #eaecef;text-align:right;">Collected</th>
                        <th style="padding:8px 10px;border:1px solid #eaecef;text-align:right;">Remaining</th>
                      </tr>
                    </thead>
                    <tbody>${lineRows}</tbody>
                  </table>
                </td>
              </tr>

              ${dispatchHistoryBlock}

              <tr>
                <td style="padding:0 24px 18px;">
                  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#444;">You can also review your contract status and place new orders anytime through the Roaster's Portal.</p>
                  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#444;">Thanks again for working with us and supporting the farmers behind these coffees in Guatemala. We truly appreciate your continued partnership with Caribbean Goods.</p>
                  <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#444;">Please feel free to reach out if you would like:</p>
                  <ul style="margin:0 0 14px 18px;padding:0;font-size:14px;line-height:1.6;color:#444;">
                    <li>Fresh crop arrival timelines</li>
                    <li>Samples</li>
                    <li>Assistance planning future purchases</li>
                  </ul>
                  <p style="margin:0;font-size:14px;line-height:1.6;color:#444;">Best regards,</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
  </html>`;
};

const getContractSelections = (contract: Contract | any) =>
  contract?.details?.selections || contract?.selections || [];

const inventoryLinesFromContract = (contract: Contract | any): InventoryStockLine[] =>
  getContractSelections(contract).map((item: any, index: number) => {
    const bags =
      parseMaybeNumber(item.remainingBags) ??
      parseMaybeNumber(item.bags) ??
      0;

    return {
      inventoryItemId: item.inventoryItemId || null,
      label: item.variety || "(Unknown variety)",
      bags,
      bagKg: getSelectionBagKg(item),
      unitPricePerKg: parseMaybeNumber(item.unitPricePerKg),
      selectionIndex: index,
    };
  });

const inventoryLinesFromDispatch = (
  contract: Contract | any,
  dispatches: { index: number; bags: number }[]
): InventoryStockLine[] => {
  const selections = getContractSelections(contract);
  return dispatches.map((item) => {
    const selection = selections[item.index] || {};
    return {
      inventoryItemId: selection.inventoryItemId || null,
      label: selection.variety || "(Unknown variety)",
      bags: item.bags,
      bagKg: getSelectionBagKg(selection),
      unitPricePerKg: parseMaybeNumber(selection.unitPricePerKg),
      selectionIndex: item.index,
    };
  });
};

type View = "list" | "detail" | "upload";

// ✅ NEW: simple, recognizable dispatch id (5 chars)
const generateDispatchId = (len = 5) => {
  // avoids ambiguous chars: 0 O I 1
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
};

const ContractsList: React.FC = () => {
  const [unitView, setUnitView] = useState<"bags" | "kg">("bags");
  const { currentUser } = useAuth();

  const [activeView, setActiveView] = useState<View>("list");

  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "" | "pending" | "active" | "completed" | "cancelled"
  >("");
  const [sortBy, setSortBy] = useState<"date_desc" | "date_asc">("date_desc");

  const [selected, setSelected] = useState<Contract | null>(null);
  const [updating, setUpdating] = useState(false);
  const [companies, setCompanies] = useState<CompanyDoc[]>([]);
  const [companiesLoading, setCompaniesLoading] = useState(false);
  const [companyAccessDraft, setCompanyAccessDraft] = useState<string[]>([]);
  const [companyAccessSaving, setCompanyAccessSaving] = useState(false);
  const [companyAccessMessage, setCompanyAccessMessage] = useState("");

  const [contractToDelete, setContractToDelete] = useState<Contract | null>(
    null
  );
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);

  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusToApply, setStatusToApply] = useState<
    "" | "active" | "completed" | "cancelled"
  >("");
  const [statusTarget, setStatusTarget] = useState<Contract | null>(null);
  const [statusConfirmChecked, setStatusConfirmChecked] = useState(false);
  const [statusSubmitting, setStatusSubmitting] = useState(false);

  const [dispatchInputs, setDispatchInputs] = useState<Record<string, string>>(
    {}
  );

  // batch
  const [dispatchModalOpen, setDispatchModalOpen] = useState(false);
  const [dispatchConfirmChecked, setDispatchConfirmChecked] = useState(false);
  const [pendingDispatches, setPendingDispatches] = useState<
    { index: number; bags: number; variety?: string; bagKg: number }[]
  >([]);
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false);

  // ✅ NEW: dispatch metadata fields
  const [dispatchId, setDispatchId] = useState("");
  const [deliveryPostcode, setDeliveryPostcode] = useState("");
  const [consignmentNumber, setConsignmentNumber] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [dispatchMetaError, setDispatchMetaError] = useState<string | null>(null);

  // ✅ NEW: toggles to enable/disable optional fields
  const [enableDeliveryPostcode, setEnableDeliveryPostcode] = useState(false);
  const [enableConsignmentNumber, setEnableConsignmentNumber] = useState(false);
  const [enableReferenceNumber, setEnableReferenceNumber] = useState(false);
  const [reportSendingId, setReportSendingId] = useState<string | null>(null);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    contract: Contract;
    selections: any[];
    metrics: ReturnType<typeof contractReportMetrics>;
    contractNo: string;
    roasterName: string;
    monthYear: string;
  } | null>(null);
  const [reportError, setReportError] = useState("");
  const [reportSent, setReportSent] = useState(false);

  useEffect(() => {
    const fetchContracts = async () => {
      try {
        const token = await currentUser?.getIdToken();
        const response = await fetch(
          `${import.meta.env.VITE_FULL_ENDPOINT}/api/getContracts`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (!response.ok) throw new Error("Failed to fetch contracts");
        const data = await response.json();
        console.log(data);
        setContracts(data);
      } catch (error) {
        console.error("Error fetching contracts:", error);
      } finally {
        setLoading(false);
      }
    };
    fetchContracts();
  }, [currentUser]);
  useEffect(() => {
    const fetchCompaniesForAccess = async () => {
      try {
        setCompaniesLoading(true);
        const snap = await getDocs(query(collection(getFirestore(), "companies"), orderBy("name")));
        setCompanies(
          snap.docs.map((companyDoc) => ({
            id: companyDoc.id,
            ...(companyDoc.data() as any),
          }))
        );
      } catch (error) {
        console.error("Error fetching companies for contract access:", error);
        setCompanies([]);
      } finally {
        setCompaniesLoading(false);
      }
    };

    fetchCompaniesForAccess();
  }, []);

  const companyAccessIdsFor = (contract: Contract | null) => {
    if (!contract) return [];
    const accessIds = normalizeIds(contract.companyAccessIds);
    if (accessIds.length > 0) return accessIds;
    return contract.companyId ? [contract.companyId] : [];
  };

  useEffect(() => {
    setCompanyAccessDraft(companyAccessIdsFor(selected));
    setCompanyAccessMessage("");
  }, [selected?.id]);

  const toggleCompanyAccess = (companyId: string, checked: boolean) => {
    setCompanyAccessDraft((prev) =>
      checked
        ? Array.from(new Set([...prev, companyId]))
        : prev.filter((id) => id !== companyId)
    );
    setCompanyAccessMessage("");
  };

  const saveCompanyAccess = async () => {
    if (!selected) return;

    try {
      setCompanyAccessSaving(true);
      setCompanyAccessMessage("");

      const selectedCompanies = companies.filter((company) =>
        companyAccessDraft.includes(company.id)
      );
      const accessIds = selectedCompanies.map((company) => company.id);
      const primaryCompany = selectedCompanies[0] || null;
      const localPatch = {
        sharedWithCompany: accessIds.length > 0,
        companyId: primaryCompany?.id || null,
        companyName: accessIds.length > 0
          ? selectedCompanies.map((company) => company.name).join(", ")
          : null,
        companyAccessIds: accessIds,
      };

      await updateDoc(doc(getFirestore(), "contracts", selected.id), {
        ...localPatch,
        "details.company": localPatch,
        updatedAt: serverTimestamp(),
      });

      setSelected((prev) => (prev ? { ...prev, ...localPatch } : prev));
      setContracts((prev) =>
        prev.map((contract) =>
          contract.id === selected.id ? { ...contract, ...localPatch } : contract
        )
      );
      setCompanyAccessDraft(accessIds);
      setCompanyAccessMessage(
        accessIds.length > 0
          ? "Company access updated."
          : "Contract is private now."
      );
    } catch (error) {
      console.error("Error saving company access:", error);
      setCompanyAccessMessage("Could not update company access. Check Firestore rules.");
    } finally {
      setCompanyAccessSaving(false);
    }
  };

  const formatDate = (timestamp: any) => {
    if (!timestamp) return "—";
    try {
      const seconds = timestamp.seconds ?? timestamp._seconds;
      if (!seconds) return "—";
      const date = new Date(seconds * 1000);
      return date.toLocaleString(undefined, {
        weekday: "short",
        year: "numeric",
        month: "long",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return "—";
    }
  };

  const filteredAndSorted = useMemo(() => {
    let list = contracts;

    const term = search.trim().toLowerCase();
    if (term) {
      const low = (v: any) => (v == null ? "" : String(v)).toLowerCase();

      list = list.filter((c) =>
        low(c.contractNo).includes(term) ||
        low(c.name).includes(term) ||
        low(c.email).includes(term) ||
        low(c.fileKey).includes(term) ||
        low(c.id).includes(term)
      );
    }


    if (statusFilter) {
      list = list.filter((c) => c.status === statusFilter);
    }

    const byDate = (c: Contract) => {
      const s =
        (c.createdAt as any)?.seconds ??
        (c.createdAt as any)?._seconds ??
        0;
      return s * 1000;
    };

    return [...list].sort((a, b) =>
      sortBy === "date_asc" ? byDate(a) - byDate(b) : byDate(b) - byDate(a)
    );
  }, [contracts, search, statusFilter, sortBy]);

  const handleDeleteContract = async () => {
    if (!contractToDelete) return;
    setDeleting(true);
    try {
      const token = await currentUser?.getIdToken();

      // 1) delete from S3
      if (contractToDelete.fileKey) {
        const s3Response = await fetch(
          `${import.meta.env.VITE_FULL_ENDPOINT}/s3/deleteContractFile`,
          {
            method: "DELETE",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ fileKey: contractToDelete.fileKey }),
          }
        );

        if (!s3Response.ok) {
          const txt = await s3Response.text().catch(() => "");
          throw new Error(txt || "Failed to delete from S3");
        }
      } else {
        console.log("No fileKey: skipping S3 deletion");
      }

      // 2) release any remaining reserved stock before deleting the contract record
      if (["active", "completed"].includes(String(contractToDelete.status))) {
        await releaseInventoryReservation({
          sourceType: "contract",
          sourceId: contractToDelete.id,
          lines: inventoryLinesFromContract(contractToDelete),
          createdBy: currentUser?.uid || null,
          createdByEmail: currentUser?.email || null,
        });
      }

      // 3) delete from Firestore
      const firestoreResponse = await fetch(
        `${import.meta.env.VITE_FULL_ENDPOINT}/api/contracts/${contractToDelete.id}/delete`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!firestoreResponse.ok)
        throw new Error("Failed to delete from Firestore");

      // 4) local
      setContracts((prev) => prev.filter((c) => c.id !== contractToDelete.id));
      if (selected?.id === contractToDelete.id) {
        setSelected(null);
        setActiveView("list");
      }

      setDeleteModalOpen(false);
      setConfirmText("");
      setContractToDelete(null);
    } catch (error) {
      console.error("Error deleting contract:", error);
      alert("An error occurred while deleting the contract.");
    } finally {
      setDeleting(false);
    }
  };

  const openStatusModal = (
    target: Contract,
    nextStatus: "active" | "completed" | "cancelled"
  ) => {
    setStatusTarget(target);
    setStatusToApply(nextStatus);
    setStatusConfirmChecked(false);
    setStatusModalOpen(true);
  };

  const confirmStatusChange = async () => {
    if (!statusTarget || !statusToApply) return;
    setStatusSubmitting(true);
    try {
      await updateStatus(statusTarget.id, statusToApply);

      try {
        const token = await currentUser?.getIdToken();
        const subject = `Your contract #${
          statusTarget.contractNo || statusTarget.id
        } status has changed`;
        const html = buildStatusEmailHTML(
          statusTarget.name ?? null,
          statusTarget.contractNo || statusTarget.id,
          statusToApply
        );

        await fetch(`${import.meta.env.VITE_FULL_ENDPOINT}/email/sendCustomEmail`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            recipientEmail: statusTarget.email,
            subject,
            html,
          }),
        });
      } catch (e) {
        console.error("Email send error:", e);
      }
    } finally {
      setStatusSubmitting(false);
      setStatusModalOpen(false);
      setStatusTarget(null);
      setStatusToApply("");
    }
  };

  const updateStatus = async (id: string, newStatus: string) => {
    try {
      setUpdating(true);
      const token = await currentUser?.getIdToken();
      const contractBeforeUpdate =
        contracts.find((contract) => contract.id === id) || selected || null;
      const previousStatus = contractBeforeUpdate?.status;

      const res = await fetch(
        `${import.meta.env.VITE_FULL_ENDPOINT}/orders/contracts/${id}/status`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status: newStatus }),
        }
      );
      if (!res.ok) {
        const message = await res.text().catch(() => "");
        throw new Error(message || "Failed to update contract status");
      }
      const data = await res.json();
      const appliedStatus = data.newStatus ?? newStatus;
      const responseContract = data.contract ?? {};
      const updatedContract = {
        ...(contractBeforeUpdate || {}),
        ...responseContract,
        status: appliedStatus,
        details: responseContract.details ?? contractBeforeUpdate?.details,
        selections: responseContract.selections ?? contractBeforeUpdate?.selections,
      };

      if (contractBeforeUpdate && previousStatus !== appliedStatus) {
        if (appliedStatus === "active" && previousStatus !== "active") {
          await reserveInventoryForSource({
            sourceType: "contract",
            sourceId: id,
            lines: inventoryLinesFromContract(updatedContract),
            createdBy: currentUser?.uid || null,
            createdByEmail: currentUser?.email || null,
          });
        }

        if (
          previousStatus === "active" &&
          ["pending", "cancelled"].includes(String(appliedStatus))
        ) {
          await releaseInventoryReservation({
            sourceType: "contract",
            sourceId: id,
            lines: inventoryLinesFromContract(contractBeforeUpdate),
            createdBy: currentUser?.uid || null,
            createdByEmail: currentUser?.email || null,
          });
        }
      }

      setContracts((prev) =>
        prev.map((c) => (c.id === id ? { ...c, ...updatedContract } : c))
      );
      if (selected?.id === id) {
        setSelected({ ...selected, ...updatedContract });
      }
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : "Error updating status");
    } finally {
      setUpdating(false);
    }
  };

  const sendDispatchEmail = async (contract: Contract, lines: DispatchEmailLine[]) => {
    try {
      const token = await currentUser?.getIdToken();
      if (!token) return;

      const dispatchDateUK = new Date().toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });

      const subject = `Dispatch confirmation for contract #${
        contract.contractNo || contract.id
      }`;

      // ✅ NEW: pass dispatchId + meta to template (cast to any to avoid TS mismatch)
      const html = buildDispatchEmailHTML({
        customerName: contract.name,
        contractNo: contract.contractNo || contract.id,
        dispatchDateUK,
        lines,
        dispatchId,
        deliveryPostcode: enableDeliveryPostcode ? deliveryPostcode.trim() : undefined,
        consignmentNumber: enableConsignmentNumber ? consignmentNumber.trim() : undefined,
        referenceNumber: enableReferenceNumber ? referenceNumber.trim() : undefined,
      } as any);

      await fetch(`${import.meta.env.VITE_FULL_ENDPOINT}/email/sendCustomEmail`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          recipientEmail: contract.email,
          subject,
          html,
        }),
      });
    } catch (err) {
      console.error("Error sending dispatch email:", err);
    }
  };

  const openContractStatusReportModal = (contract: Contract, selections: any[]) => {
    const metrics = contractReportMetrics(selections);
    const contractNo = contract.contractNo || contract.id;
    const roasterName =
      contract.name ||
      contract.customer?.fullName ||
      String(contract.details?.customer?.fullName || "").trim() ||
      "there";
    const monthYear = new Date().toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
    });

    setReportTarget({
      contract,
      selections,
      metrics,
      contractNo,
      roasterName,
      monthYear,
    });
    setReportError(
      !contract.email
        ? "This contract does not have a customer email."
        : metrics.totals.remainingBags <= 0 && metrics.totals.remainingKg <= 0
          ? "There is no reserved/remaining volume to report for this contract."
          : ""
    );
    setReportSent(false);
    setReportModalOpen(true);
  };

  const closeContractStatusReportModal = () => {
    if (reportSendingId) return;
    setReportModalOpen(false);
    setReportTarget(null);
    setReportError("");
    setReportSent(false);
  };

  const sendContractStatusReport = async () => {
    if (!reportTarget || reportError || !reportTarget.contract.email) return;

    try {
      const { contract, metrics, contractNo, roasterName, monthYear } = reportTarget;
      const dispatchHistory = getContractDispatchHistory(contract);
      setReportSendingId(contract.id);
      const token = await currentUser?.getIdToken();
      const html = buildContractStatusReportHTML({
        roasterName,
        contractNo,
        monthYear,
        metrics,
        dispatchHistory,
      });

      const res = await fetch(`${import.meta.env.VITE_FULL_ENDPOINT}/email/sendCustomEmail`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          recipientEmail: contract.email,
          subject: `Contract status report #${contractNo} - ${monthYear}`,
          html,
        }),
      });

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || "Failed to send contract status report");
      }

      setReportSent(true);
    } catch (err) {
      console.error("Error sending contract status report:", err);
      setReportError(err instanceof Error ? err.message : "Error sending contract status report.");
    } finally {
      setReportSendingId(null);
    }
  };

  const handleDispatchInputChange = (rowKey: string, value: string) => {
    setDispatchInputs((prev) => ({ ...prev, [rowKey]: value }));
  };

  const openDispatchModal = (detailsSelections: any[]) => {
    const planned: { index: number; bags: number; variety?: string; bagKg: number }[] = [];
    const errors: string[] = [];

    detailsSelections.forEach((it, idx) => {
      const rowKey = `sel-${idx}`;
      const raw = dispatchInputs[rowKey];
      const bags = Number(raw);

      if (!bags || bags <= 0) return;

      const remainingBags =
        parseMaybeNumber(it.remainingBags) ?? parseMaybeNumber(it.bags) ?? 0;

      if (bags > remainingBags) {
        errors.push(
          `${it.variety || `line ${idx + 1}`}: trying to dispatch ${bags} bags but only ${remainingBags} remaining`
        );
        return;
      }

      planned.push({ index: idx, bags, variety: it.variety, bagKg: getSelectionBagKg(it) });
    });

    if (errors.length) {
      alert(
        "Some dispatch quantities exceed the remaining bags:\n\n" + errors.join("\n")
      );
      return;
    }

    if (!planned.length) {
      alert("Please enter at least one valid dispatch quantity (bags) before continuing.");
      return;
    }

    // ✅ NEW: prepare meta fields each time you open modal
    setPendingDispatches(planned);
    setDispatchConfirmChecked(false);
    setDispatchSubmitting(false);

    setDispatchId(generateDispatchId(5));
    setDeliveryPostcode("");
    setConsignmentNumber("");
    setReferenceNumber("");
    setDispatchMetaError(null);

    setEnableDeliveryPostcode(false);
    setEnableConsignmentNumber(false);
    setEnableReferenceNumber(false);

    setDispatchModalOpen(true);
  };

  const confirmBatchDispatch = async () => {
    if (!selected) return;
    if (!pendingDispatches.length) return;

    // ✅ NEW: validate meta
    const dp = deliveryPostcode.trim();
    const cn = consignmentNumber.trim();
    const rn = referenceNumber.trim();

    const missing: string[] = [];
    if (enableDeliveryPostcode && !dp) missing.push("Delivery postcode");
    if (enableConsignmentNumber && !cn) missing.push("Consignment number");
    if (enableReferenceNumber && !rn) missing.push("Reference number");

    if (missing.length) {
      setDispatchMetaError(`Please fill in: ${missing.join(", ")}.`);
      return;
    }

    try {
      setDispatchSubmitting(true);
      setDispatchMetaError(null);

      const token = await currentUser?.getIdToken();
      let updatedContract: any = selected;

      const dispatchPayload: any = {
        dispatchId,
        lines: pendingDispatches.map((item) => ({
          selectionIndex: item.index,
          bagsToDispatch: item.bags,
        })),
        ...(enableDeliveryPostcode ? { deliveryPostcode: dp } : {}),
        ...(enableConsignmentNumber ? { consignmentNumber: cn } : {}),
        ...(enableReferenceNumber ? { referenceNumber: rn } : {}),
      };

      const res = await fetch(
        `${import.meta.env.VITE_FULL_ENDPOINT}/orders/contracts/${selected.id}/dispatch`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },


          body: JSON.stringify(dispatchPayload),
        }
      );

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt || "Failed to apply dispatch");
      }

      const payload = await res.json();
      updatedContract = payload.contract ?? payload;

      await applyInventoryOutForSource({
        sourceType: "contract",
        sourceId: selected.id,
        lines: inventoryLinesFromDispatch(selected, pendingDispatches),
        movementType: "reservation_fulfillment",
        releaseReserved: true,
        createdBy: currentUser?.uid || null,
        createdByEmail: currentUser?.email || null,
      });

      setContracts((prev) =>
        prev.map((c) => (c.id === updatedContract.id ? updatedContract : c))
      );
      setSelected(updatedContract);

      const selections = updatedContract?.details?.selections || [];

      const emailLines: DispatchEmailLine[] = pendingDispatches.map((item) => {
        const sel = selections[item.index] || {};
        const kgPerBag = getSelectionBagKg(sel);

        const dispatchedBags = item.bags;
        const totalKg = dispatchedBags * kgPerBag;

        const remainingBagsNum =
          parseMaybeNumber(sel.remainingBags) ??
          Math.max((parseMaybeNumber(sel.bags) ?? 0) - dispatchedBags, 0);

        const remainingKgNum =
          parseMaybeNumber(sel.remainingKg) ?? remainingBagsNum * kgPerBag;

        return {
          variety: sel.variety ?? "(Unknown variety)",
          bagsDispatched: dispatchedBags,
          kgPerBag,
          totalKg,
          remainingBags: remainingBagsNum,
          remainingKg: remainingKgNum,
        };
      });

      if (emailLines.length) {
        await sendDispatchEmail(updatedContract, emailLines);
      }

      // cleanup
      setDispatchInputs({});
      setPendingDispatches([]);
      setDispatchModalOpen(false);
    } catch (err) {
      console.error("Batch dispatch error:", err);
      alert("Error applying dispatch. Please check the quantities.");
    } finally {
      setDispatchSubmitting(false);
    }
  };

  if (loading) return <Loader label="Loading contracts..." />;

  // ─────────────────────────────
  // VISTA: UPLOAD
  // ─────────────────────────────
  if (activeView === "upload" && selected) {
    return (
      <div className="bg-white p-4 rounded shadow">
        <div className="flex items-center justify-between mb-4">
          <button
            onClick={() => setActiveView("detail")}
            className="text-sm px-3 py-1 rounded border hover:bg-gray-50 inline-flex items-center gap-2"
          >
            Back to contract
          </button>
          <div className="text-gray-600 text-sm">
            Upload file for {selected.contractNo || selected.id}
          </div>
        </div>

        <ContractLoader
          contractId={selected.id}
          contractNo={selected.contractNo || selected.id}
          recipientName={selected.name}
          recipientEmail={selected.email}
          key={selected.id}
          onBack={() => setActiveView("detail")}
          onUploaded={async (payload) => {
            const contractBeforeUpload = selected;
            const uploadedContract = { ...contractBeforeUpload, ...payload };

            if (
              payload.status === "active" &&
              contractBeforeUpload.status !== "active"
            ) {
              await reserveInventoryForSource({
                sourceType: "contract",
                sourceId: payload.id,
                lines: inventoryLinesFromContract(uploadedContract),
                createdBy: currentUser?.uid || null,
                createdByEmail: currentUser?.email || null,
              });
            }

            setContracts((prev) =>
              prev.map((c) => (c.id === payload.id ? { ...c, ...payload } : c))
            );
            setSelected((prev) =>
              prev && prev.id === payload.id ? { ...prev, ...payload } : prev
            );

            try {
              const token = await currentUser?.getIdToken();
              const res = await fetch(
                `${import.meta.env.VITE_FULL_ENDPOINT}/api/getContracts`,
                { headers: { Authorization: `Bearer ${token}` } }
              );
              if (res.ok) {
                const data = await res.json();
                setContracts(data);
                const refreshed = data.find((d: any) => d.id === payload.id);
                if (refreshed) setSelected(refreshed);
              }
            } catch (e) {
              console.warn("Refresh after upload failed (using local state).", e);
            }

            setActiveView("detail");
          }}
        />
      </div>
    );
  }

  // ─────────────────────────────
  // VISTA: DETALLE
  // ─────────────────────────────
  if (activeView === "detail" && selected) {
    const c = selected;
    const label = c.contractNo || c.id;
    const isPending = c.status === "pending";

    return (
      <div className="bg-white p-5 rounded-lg shadow text-[#111]">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <button
            onClick={() => {
              setSelected(null);
              setActiveView("list");
            }}
            className="text-sm px-3 py-1 rounded border hover:bg-gray-50 inline-flex items-center gap-2"
          >
            <FontAwesomeIcon icon={faChevronLeft} />
            Back to contracts
          </button>

          <div className="flex items-center gap-3">
            {isPending && (
              <button
                onClick={() => setActiveView("upload")}
                className="px-3 py-1.5 rounded border bg-blue-600 hover:bg-blue-700 text-sm text-white inline-flex items-center gap-2"
                title="Upload Contract"
              >
                <FontAwesomeIcon icon={faUpload} />
                Upload
              </button>
            )}

            {c.s3Url ? (
              <a
                href={c.s3Url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded border bg-white hover:bg-gray-50 text-sm inline-flex items-center gap-2"
                title="Download"
              >
                <FontAwesomeIcon icon={faDownload} />
                Download
              </a>
            ) : null}

            <button
              onClick={() => {
                setContractToDelete(c);
                setDeleteModalOpen(true);
              }}
              className="px-3 py-1.5 rounded border text-red-700 bg-white hover:bg-red-50 text-sm inline-flex items-center gap-2"
              title="Delete Contract"
            >
              <FontAwesomeIcon icon={faTrash} />
              Delete
            </button>
          </div>
        </div>

        {/* Title + Status */}
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-semibold">Contract #{label}</h2>
          <span
            className={`text-xs px-2 py-1 rounded-full border uppercase tracking-wide ${
              statusColors[c.status] || "bg-gray-100 text-gray-700 border-gray-300"
            }`}
          >
            {c.status}
          </span>
        </div>

        {/* Update status */}
        <div className="mb-5">
          {isPending ? (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 inline-block">
              Pending contracts cannot be edited until they are activated.
            </p>
          ) : (
            <>
              <label className="text-xs uppercase tracking-wide text-gray-600 mr-2">
                Update status
              </label>
              <select
                className="border rounded px-2 py-1 text-sm"
                value={c.status}
                disabled={updating}
                onChange={(e) => openStatusModal(c, e.target.value as any)}
              >
                <option value="active">Active</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </>
          )}
        </div>


        {/* Company access */}
        <div className="mb-5 rounded-xl border border-emerald-100 bg-emerald-50/40 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs uppercase tracking-[0.18em] text-emerald-900/70">
                Company access
              </p>
              <h3 className="mt-1 text-base font-semibold text-gray-950">
                {companyAccessDraft.length > 0 ? "Shared contract" : "Private contract"}
              </h3>
              <p className="mt-1 text-sm text-gray-600">
                Select exactly which companies can see this contract and order from its reserved coffee.
              </p>
            </div>

            <button
              type="button"
              onClick={saveCompanyAccess}
              disabled={companyAccessSaving || sameStringSet(companyAccessDraft, companyAccessIdsFor(c))}
              className={[
                "h-10 rounded-lg px-4 text-sm font-semibold transition",
                companyAccessSaving || sameStringSet(companyAccessDraft, companyAccessIdsFor(c))
                  ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                  : "bg-[#174B3D] text-white hover:bg-[#0f3a2d]",
              ].join(" ")}
            >
              {companyAccessSaving ? <Loader variant="inline" label="Saving..." /> : "Save access"}
            </button>
          </div>

          <div className="mt-4">
            {companiesLoading ? (
              <Loader label="Loading companies..." />
            ) : companies.length === 0 ? (
              <p className="text-sm text-gray-500">No companies created yet.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {companies.map((company) => {
                  const checked = companyAccessDraft.includes(company.id);
                  return (
                    <label
                      key={company.id}
                      className={[
                        "flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition",
                        checked
                          ? "border-emerald-300 bg-white text-emerald-950 shadow-sm"
                          : "border-gray-200 bg-white/70 text-gray-700 hover:border-emerald-200",
                      ].join(" ")}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => toggleCompanyAccess(company.id, e.target.checked)}
                        className="h-4 w-4 accent-[#174B3D]"
                      />
                      <span className="font-semibold truncate">{company.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {companyAccessMessage && (
            <p className="mt-3 text-sm font-semibold text-emerald-900">
              {companyAccessMessage}
            </p>
          )}
        </div>
        {/* Meta */}
        <div className="grid md:grid-cols-2 gap-6 mb-6">
          <div>
            <p className="text-xs uppercase tracking-wide text-gray-600 mb-1">
              Customer
            </p>
            <p className="text-base font-medium">{c.name || "(No name)"}</p>
            {c.email && (
              <a className="text-sm text-blue-600 underline" href={`mailto:${c.email}`}>
                {c.email}
              </a>
            )}
          </div>

          <div>
            <p className="text-xs uppercase tracking-wide text-gray-600 mb-1">
              Meta
            </p>
            <p className="text-sm text-gray-700">Created: {formatDate(c.createdAt)}</p>
            <p className="text-sm text-gray-700 break-all">
              File key: <span className="font-mono">{c.fileKey || "—"}</span>
            </p>
            <p className="text-sm text-gray-700">Number: {label}</p>
          </div>
        </div>

        {/* DETAILS */}
        {(() => {
          const details = selected?.details || null;

          const totals = details?.totals || null;
          const reservation = details?.reservation || null;
          const selections = Array.isArray(details?.selections) ? details!.selections! : [];
          const reportMetrics = contractReportMetrics(selections);
          const hasRemainingReservation =
            reportMetrics.totals.remainingBags > 0 || reportMetrics.totals.remainingKg > 0;
          const repl = details?.replacementsSnapshot || null;

          const dispatchHistory: DispatchHistoryEntry[] =
            (selected as any).dispatchHistory ??
            (details?.dispatchHistory as DispatchHistoryEntry[] | undefined) ??
            [];

          const totalKg =
            parseMaybeNumber(totals?.totalKg) ??
            (selections.length
              ? selections.reduce((acc: number, it: any) => acc + (parseMaybeNumber(it.lineKg) ?? 0), 0)
              : undefined);

          const totalAmount =
            parseMaybeNumber(totals?.totalAmountGBP) ??
            (selections.length
              ? selections.reduce((acc: number, it: any) => acc + (parseMaybeNumber(it.lineSubtotal) ?? 0), 0)
              : undefined);

          const bagSizesKg = selections.map(getSelectionBagKg).filter((n) => Number.isFinite(n));
          const uniqueBagSizesKg = Array.from(new Set(bagSizesKg));
          const pricePerBagKg =
            uniqueBagSizesKg.length === 1
              ? uniqueBagSizesKg[0]
              : parseMaybeNumber(totals?.pricePerBagKg);
          const bagSizeLabel =
            uniqueBagSizesKg.length > 1
              ? `Mixed (${uniqueBagSizesKg.map((n) => fmtNum(n)).join(", ")} kg)`
              : fmtNum(pricePerBagKg);

          if (!totals && !reservation && !selections.length && !repl) {
            return null;
          }

          return (
            <div className="space-y-6">
              {(totals || totalKg || totalAmount) && (
                <div>
                  <h3 className="text-lg font-semibold mb-2">Order summary</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="border rounded p-3">
                      <p className="text-xs uppercase text-gray-600">Total KG</p>
                      <p className="text-base font-medium">{fmtNum(totalKg)}</p>
                    </div>
                    <div className="border rounded p-3">
                      <p className="text-xs uppercase text-gray-600">Total amount (GBP)</p>
                      <p className="text-base font-medium">{fmtGBP(totalAmount)}</p>
                    </div>
                    <div className="border rounded p-3">
                      <p className="text-xs uppercase text-gray-600">KG per bag</p>
                      <p className="text-base font-medium">{bagSizeLabel}</p>
                    </div>
                  </div>
                </div>
              )}

              {reservation &&
                (reservation.startMonth || reservation.endMonth || reservation.frequency) && (
                  <div>
                    <h3 className="text-lg font-semibold mb-2">Schedule</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="border rounded p-3">
                        <p className="text-xs uppercase text-gray-600">Start month</p>
                        <p className="text-base font-medium">{reservation.startMonth || "—"}</p>
                      </div>
                      <div className="border rounded p-3">
                        <p className="text-xs uppercase text-gray-600">End month</p>
                        <p className="text-base font-medium">{reservation.endMonth || "—"}</p>
                      </div>
                      <div className="border rounded p-3">
                        <p className="text-xs uppercase text-gray-600">Frequency</p>
                        <p className="text-base font-medium">{reservation.frequency || "—"}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
                      <div className="border rounded p-3">
                        <p className="text-xs uppercase text-gray-600">Months</p>
                        <p className="text-base font-medium">{reservation.months ?? repl?.MONTHS ?? "—"}</p>
                      </div>
                      <div className="border rounded p-3">
                        <p className="text-xs uppercase text-gray-600">Period</p>
                        <p className="text-base font-medium">
                          {(reservation.year1 || repl?.YEAR1 || "—")} – {reservation.year2 || repl?.YEAR2 || "—"}
                        </p>
                      </div>
                      <div className="border rounded p-3">
                        <p className="text-xs uppercase text-gray-600">First/Last month</p>
                        <p className="text-base font-medium">
                          {reservation.month1 || repl?.MONTH1 || "—"} / {reservation.month2 || repl?.MONTH2 || "—"}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

              {selections.length > 0 && (
                <div>
                  <h3 className="text-lg font-semibold mb-2">Line items</h3>
                  <div className="overflow-x-auto border rounded">
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50">
                        <tr className="text-left">
                          <th className="px-3 py-2 font-semibold">Variety</th>
                          <th className="px-3 py-2 font-semibold">Bags</th>
                          <th className="px-3 py-2 font-semibold">KG</th>
                          <th className="px-3 py-2 font-semibold">£/KG</th>
                          <th className="px-3 py-2 font-semibold">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selections.map((it: any, idx: number) => (
                          <tr key={idx} className="border-t">
                            <td className="px-3 py-2">{it.variety || "—"}</td>
                            <td className="px-3 py-2">{fmtNum(parseMaybeNumber(it.bags))}</td>
                            <td className="px-3 py-2">{fmtNum(parseMaybeNumber(it.lineKg))}</td>
                            <td className="px-3 py-2">{fmtGBP(parseMaybeNumber(it.unitPricePerKg))}</td>
                            <td className="px-3 py-2">{fmtGBP(parseMaybeNumber(it.lineSubtotal))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Dispatch tracking */}
              {selections.length > 0 && (
                <div className="mt-6">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-lg font-semibold">Dispatch tracking</h3>
                    <div className="flex items-center gap-2">
                      {hasRemainingReservation && (
                        <button
                          type="button"
                          onClick={() => openContractStatusReportModal(selected, selections)}
                          disabled={reportSendingId === selected.id}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-[#044421] text-[#044421] text-sm font-medium bg-white hover:bg-[#044421] hover:text-white disabled:opacity-60 disabled:cursor-not-allowed"
                          title="Send contract status report"
                        >
                          <FontAwesomeIcon icon={faPaperPlane} />
                          {reportSendingId === selected.id ? <Loader variant="inline" label="Sending..." /> : "Send report"}
                        </button>
                      )}
                      <span className="text-xs uppercase tracking-wide text-gray-600">View as</span>
                      <div className="border rounded overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setUnitView("bags")}
                          className={`px-3 py-1 text-sm ${
                            unitView === "bags" ? "bg-[#044421] text-white" : "bg-white text-[#044421]"
                          }`}
                        >
                          Bags
                        </button>
                        <button
                          type="button"
                          onClick={() => setUnitView("kg")}
                          className={`px-3 py-1 text-sm border-l ${
                            unitView === "kg" ? "bg-[#044421] text-white" : "bg-white text-[#044421]"
                          }`}
                        >
                          KG
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
                    <div className="border rounded p-3">
                      <p className="text-xs uppercase text-gray-600">Total bags (all varieties)</p>
                      <p className="text-base font-medium">
                        {fmtNum(
                          selections.reduce((acc: number, it: any) => acc + (parseMaybeNumber(it.bags) ?? 0), 0)
                        )}
                      </p>
                    </div>
                    <div className="border rounded p-3">
                      <p className="text-xs uppercase text-gray-600">Total KG (all varieties)</p>
                      <p className="text-base font-medium">
                        {fmtNum(
                          selections.reduce((acc: number, it: any) => {
                            const kg = parseMaybeNumber(it.lineKg);
                            const bags = parseMaybeNumber(it.bags);
                            return acc + (kg ?? (bags ?? 0) * getSelectionBagKg(it));
                          }, 0)
                        )}
                      </p>
                    </div>
                    {totals?.totalAmountGBP != null && (
                      <div className="border rounded p-3">
                        <p className="text-xs uppercase text-gray-600">Total amount (GBP)</p>
                        <p className="text-base font-medium">£{Number(totals.totalAmountGBP).toFixed(2)}</p>
                      </div>
                    )}
                  </div>

                  <div className="overflow-x-auto border rounded">
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50">
                        <tr className="text-left">
                          <th className="px-3 py-2 font-semibold">Variety</th>
                          <th className="px-3 py-2 font-semibold">{unitView === "bags" ? "Total bags" : "Total KG"}</th>
                          <th className="px-3 py-2 font-semibold">
                            {unitView === "bags" ? "Remaining bags" : "Remaining KG"}
                          </th>
                          <th className="px-3 py-2 font-semibold">Completed %</th>
                          <th className="px-3 py-2 font-semibold w-64">Progress</th>
                          <th className="px-3 py-2 font-semibold">Dispatch</th>
                        </tr>
                      </thead>

                      <tbody>
                        {selections.map((it: any, idx: number) => {
                          const totalBags = parseMaybeNumber(it.bags) ?? 0;
                          const bagKg = getSelectionBagKg(it);
                          const totalKg = parseMaybeNumber(it.lineKg) ?? totalBags * bagKg;

                          const remBags = parseMaybeNumber(it.remainingBags) ?? totalBags;
                          const remKg = parseMaybeNumber(it.remainingKg) ?? totalKg;

                          const total = unitView === "bags" ? totalBags : totalKg;
                          const remaining = unitView === "bags" ? remBags : remKg;
                          const completed = Math.max(total - remaining, 0);

                          const pctCompleted = total > 0 ? clamp01(completed / total) : 0;
                          const pctCompletedLabel = Math.round(pctCompleted * 100);

                          const rowKey = `sel-${idx}`;

                          return (
                            <tr key={idx} className="border-t align-middle">
                              <td className="px-3 py-3 font-medium">{it.variety || "(Variety)"}</td>
                              <td className="px-3 py-3">{fmtNum(total)}</td>
                              <td className="px-3 py-3">{fmtNum(remaining)}</td>
                              <td className="px-3 py-3">{pctCompletedLabel}%</td>
                              <td className="px-3 py-3">
                                <div className="w-full bg-gray-200 rounded h-2.5">
                                  <div
                                    className="h-2.5 rounded"
                                    style={{
                                      width: `${pctCompleted * 100}%`,
                                      backgroundColor: "#16a34a",
                                      transition: "width 300ms ease",
                                    }}
                                    aria-label={`Completed ${pctCompletedLabel}%`}
                                  />
                                </div>
                                <p className="text-[11px] text-gray-500 mt-1">
                                  {unitView === "bags"
                                    ? `Completed: ${fmtNum(completed)} / ${fmtNum(total)} bags`
                                    : `Completed: ${fmtNum(completed)} / ${fmtNum(total)} kg`}
                                </p>
                              </td>

                              <td className="px-3 py-3">
                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    min={1}
                                    className="w-20 border rounded px-2 py-1 text-xs"
                                    placeholder="Bags"
                                    value={dispatchInputs[rowKey] ?? ""}
                                    onChange={(e) => handleDispatchInputChange(rowKey, e.target.value)}
                                  />
                                </div>
                                <p className="text-[10px] text-gray-500 mt-1">
                                  Dispatch is in {fmtNum(bagKg)}kg bags. Fill the bags for this batch.
                                </p>
                              </td>
                            </tr>
                          );
                        })}
                        {selections.length === 0 && (
                          <tr>
                            <td colSpan={6} className="px-3 py-4 text-center text-gray-500">
                              No line items found for this contract.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <button
                    type="button"
                    onClick={() => openDispatchModal(selections)}
                    className="mt-3 px-4 py-2 rounded bg-blue-600 text-white text-sm hover:bg-blue-700"
                  >
                    Make dispatch
                  </button>
                  <p className="text-[11px] text-gray-500 mt-1">
                    Enter the number of bags to dispatch for each variety, then click “Make dispatch”.
                  </p>

                  <p className="text-[11px] text-gray-500 mt-2">
                    The green bar shows how much is <b>remaining</b> to be dispatched per variety.
                  </p>
                </div>
              )}

              {/* Dispatch history */}
              {dispatchHistory && dispatchHistory.length > 0 && (
                <div className="mt-8">
                  <h3 className="text-lg font-semibold mb-2">Dispatch history</h3>
                  <p className="text-[11px] text-gray-500 mb-3">
                    List of all dispatches applied to this contract (newest first).
                  </p>

                  <div className="space-y-4">
                    {dispatchHistory
                      .slice()
                      .sort((a, b) => {
                        const sa = (a.createdAt as any)?.seconds ?? (a.createdAt as any)?._seconds ?? 0;
                        const sb = (b.createdAt as any)?.seconds ?? (b.createdAt as any)?._seconds ?? 0;
                        return sb - sa;
                      })
                      .map((entry, idx) => (
                        <div key={idx} className="border rounded p-3 bg-gray-50/50">
                          <div className="flex items-center justify-between mb-2 text-xs text-gray-600">
                            <span className="font-semibold">Dispatch #{dispatchHistory.length - idx}</span>
                            <span>{entry.createdAt ? formatDate(entry.createdAt) : "—"}</span>
                          </div>

                          {/* ✅ NEW: show dispatch meta if present */}
                          {(entry.dispatchId ||
                            entry.deliveryPostcode ||
                            entry.consignmentNumber ||
                            entry.referenceNumber) && (
                            <div className="mb-2 text-xs text-gray-700 bg-white border rounded px-3 py-2">
                              <div className="flex flex-wrap gap-x-4 gap-y-1">
                                <span>
                                  <span className="text-gray-500">Dispatch ID:</span>{" "}
                                  <b>{entry.dispatchId || "—"}</b>
                                </span>
                                <span>
                                  <span className="text-gray-500">Delivery postcode:</span>{" "}
                                  <b>{entry.deliveryPostcode || "—"}</b>
                                </span>
                                <span>
                                  <span className="text-gray-500">Consignment:</span>{" "}
                                  <b>{entry.consignmentNumber || "—"}</b>
                                </span>
                                <span>
                                  <span className="text-gray-500">Reference:</span>{" "}
                                  <b>{entry.referenceNumber || "—"}</b>
                                </span>
                              </div>
                            </div>
                          )}

                          <div className="overflow-x-auto">
                            <table className="min-w-full text-xs">
                              <thead className="bg-white">
                                <tr className="text-left">
                                  <th className="px-2 py-1 font-semibold">Variety</th>
                                  <th className="px-2 py-1 font-semibold">Bags</th>
                                  <th className="px-2 py-1 font-semibold">KG</th>
                                  <th className="px-2 py-1 font-semibold">Remaining bags</th>
                                  <th className="px-2 py-1 font-semibold">Remaining KG</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(entry.lines || []).map((line, j) => (
                                  <tr key={j} className="border-t bg-white">
                                    <td className="px-2 py-1">{line.variety || "—"}</td>
                                    <td className="px-2 py-1">{fmtNum(line.bags)}</td>
                                    <td className="px-2 py-1">{fmtNum(line.kg)}</td>
                                    <td className="px-2 py-1">{fmtNum(line.remainingBags)}</td>
                                    <td className="px-2 py-1">{fmtNum(line.remainingKg)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Contract status report modal */}
        <AnimatePresence>
          {reportModalOpen && reportTarget && (
            <motion.div
              className="fixed inset-0 bg-black/60 flex items-center justify-center z-50"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeContractStatusReportModal}
            >
              <motion.div
                className="bg-white p-6 rounded shadow-lg w-full max-w-lg"
                initial={{ scale: 0.9 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.9 }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start gap-3 mb-4">
                  <div className="h-10 w-10 rounded-full bg-[#044421]/10 text-[#044421] flex items-center justify-center shrink-0">
                    <FontAwesomeIcon icon={faPaperPlane} />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold">Send contract status report</h3>
                    <p className="text-sm text-gray-600 mt-1">
                      This will email the current contract summary to{" "}
                      <b>{reportTarget.contract.email || "(no email on file)"}</b>.
                    </p>
                  </div>
                </div>

                <div className="rounded border border-gray-200 bg-gray-50 p-4 text-sm space-y-2">
                  <div className="flex justify-between gap-4">
                    <span className="text-gray-600">Contract</span>
                    <span className="font-medium">#{reportTarget.contractNo}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-gray-600">Month</span>
                    <span className="font-medium">{reportTarget.monthYear}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-gray-600">Remaining</span>
                    <span className="font-medium text-right">
                      {fmtNum(reportTarget.metrics.totals.remainingKg)} kg /{" "}
                      {fmtNum(reportTarget.metrics.totals.remainingBags)} bags
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-gray-600">Completion</span>
                    <span className="font-medium">{reportTarget.metrics.completion}%</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-gray-600">Dispatch history</span>
                    <span className="font-medium">
                      {getContractDispatchHistory(reportTarget.contract).length} dispatches
                    </span>
                  </div>
                </div>

                {reportError && (
                  <p className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">
                    {reportError}
                  </p>
                )}

                {reportSent && (
                  <p className="mt-4 text-sm text-green-800 bg-green-50 border border-green-200 rounded p-3">
                    Contract status report sent.
                  </p>
                )}

                <div className="flex justify-end gap-2 mt-5">
                  <button
                    className="px-4 py-2 rounded border hover:bg-gray-50 text-sm"
                    disabled={!!reportSendingId}
                    onClick={closeContractStatusReportModal}
                  >
                    {reportSent ? "Close" : "Cancel"}
                  </button>
                  {!reportSent && (
                    <button
                      className="px-4 py-2 rounded bg-[#044421] text-white hover:bg-[#033719] text-sm disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                      disabled={!!reportSendingId || !!reportError}
                      onClick={sendContractStatusReport}
                    >
                      <FontAwesomeIcon icon={faPaperPlane} />
                      {reportSendingId ? <Loader variant="inline" label="Sending..." /> : "Send report"}
                    </button>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Dispatch modal */}
        <AnimatePresence>
          {dispatchModalOpen && selected && (
            <motion.div
              className="fixed inset-0 bg-black/60 flex items-center justify-center z-50"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!dispatchSubmitting) setDispatchModalOpen(false);
              }}
            >
              <motion.div
                className="bg-white p-6 rounded shadow-lg w-full max-w-md"
                initial={{ scale: 0.9 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.9 }}
                onClick={(e) => e.stopPropagation()}
              >
                <h3 className="text-lg font-semibold mb-2">Confirm dispatch</h3>
                <p className="text-sm text-gray-700 mb-3">
                  You are about to apply the following dispatch for contract{" "}
                  <b>#{selected.contractNo || selected.id}</b>.
                </p>

                {/* ✅ NEW: dispatch id (readonly) */}
                <div className="border rounded px-3 py-2 text-sm bg-gray-50 mb-3">
                  <span className="text-gray-600">Dispatch ID:</span>{" "}
                  <b className="font-mono">{dispatchId || "—"}</b>
                </div>

                {/* ✅ NEW: optional fields with checkboxes */}
                <div className="space-y-3 mb-4">
                  {/* Delivery postcode */}
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-gray-700">Delivery postcode</label>

                      <label className="flex items-center gap-2 text-xs text-gray-600">
                        <input
                          type="checkbox"
                          checked={enableDeliveryPostcode}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setEnableDeliveryPostcode(checked);
                            if (!checked) setDeliveryPostcode(""); // opcional: limpiar si se apaga
                          }}
                          className="h-4 w-4"
                        />
                        Include
                      </label>
                    </div>

                    <input
                      value={deliveryPostcode}
                      onChange={(e) => setDeliveryPostcode(e.target.value)}
                      disabled={!enableDeliveryPostcode}
                      className="mt-1 w-full border rounded px-3 py-2 text-sm disabled:bg-gray-100 disabled:text-gray-500"
                      placeholder="e.g. G46 7TL"
                    />
                  </div>

                  {/* Consignment number */}
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-gray-700">Consignment number</label>

                      <label className="flex items-center gap-2 text-xs text-gray-600">
                        <input
                          type="checkbox"
                          checked={enableConsignmentNumber}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setEnableConsignmentNumber(checked);
                            if (!checked) setConsignmentNumber("");
                          }}
                          className="h-4 w-4"
                        />
                        Include
                      </label>
                    </div>

                    <input
                      value={consignmentNumber}
                      onChange={(e) => setConsignmentNumber(e.target.value)}
                      disabled={!enableConsignmentNumber}
                      className="mt-1 w-full border rounded px-3 py-2 text-sm disabled:bg-gray-100 disabled:text-gray-500"
                      placeholder="e.g. CGL6337"
                    />
                  </div>

                  {/* Reference number */}
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-gray-700">Reference number</label>

                      <label className="flex items-center gap-2 text-xs text-gray-600">
                        <input
                          type="checkbox"
                          checked={enableReferenceNumber}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setEnableReferenceNumber(checked);
                            if (!checked) setReferenceNumber("");
                          }}
                          className="h-4 w-4"
                        />
                        Include
                      </label>
                    </div>

                    <input
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      disabled={!enableReferenceNumber}
                      className="mt-1 w-full border rounded px-3 py-2 text-sm disabled:bg-gray-100 disabled:text-gray-500"
                      placeholder="e.g. 0300241676507"
                    />
                  </div>
                </div>

                <div className="max-h-48 overflow-y-auto border rounded mb-3">
                  <table className="min-w-full text-xs">
                    <thead className="bg-gray-50">
                      <tr className="text-left">
                        <th className="px-2 py-1 font-semibold">Variety</th>
                        <th className="px-2 py-1 font-semibold">Bags</th>
                        <th className="px-2 py-1 font-semibold">KG</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendingDispatches.map((d, i) => (
                        <tr key={i} className="border-t">
                          <td className="px-2 py-1">{d.variety || `(Line ${d.index + 1})`}</td>
                          <td className="px-2 py-1">{d.bags}</td>
                          <td className="px-2 py-1">
                            {fmtNum(d.bags * d.bagKg)}{" "}
                            <span className="text-gray-500">({fmtNum(d.bagKg)}kg/bag)</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {dispatchMetaError && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2 mb-3">
                    {dispatchMetaError}
                  </div>
                )}

                <label className="flex items-center gap-2 text-sm mb-4">
                  <input
                    type="checkbox"
                    checked={dispatchConfirmChecked}
                    onChange={(e) => setDispatchConfirmChecked(e.target.checked)}
                    className="h-4 w-4"
                  />
                  I confirm this dispatch.
                </label>

                <div className="flex justify-end gap-2">
                  <button
                    className="px-4 py-2 rounded border hover:bg-gray-50 text-sm"
                    disabled={dispatchSubmitting}
                    onClick={() => setDispatchModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    className="px-4 py-2 rounded bg-blue-600 text-white hover:bg-blue-700 text-sm disabled:opacity-50"
                    disabled={!dispatchConfirmChecked || dispatchSubmitting}
                    onClick={confirmBatchDispatch}
                  >
                    {dispatchSubmitting ? <Loader variant="inline" label="Applying…" /> : "Confirm dispatch"}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Delete Modal */}
        <AnimatePresence>
          {deleteModalOpen && contractToDelete && (
            <motion.div
              className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!deleting) {
                  setDeleteModalOpen(false);
                  setConfirmText("");
                }
              }}
            >
              <motion.div
                className="bg-white p-6 rounded shadow-lg w-full max-w-sm"
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.8 }}
                onClick={(e) => e.stopPropagation()}
              >
                <h2 className="text-lg font-bold mb-4">Confirm Delete</h2>
                <p className="text-sm mb-2">
                  Type <strong>delete permanently</strong> to confirm deletion of this contract.
                </p>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  className="border px-3 py-2 w-full rounded mb-4 text-sm"
                  disabled={deleting}
                />
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => {
                      setDeleteModalOpen(false);
                      setConfirmText("");
                    }}
                    className="px-4 py-2 rounded bg-gray-200 hover:bg-gray-300 text-sm"
                    disabled={deleting}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleDeleteContract}
                    className="px-4 py-2 rounded bg-red-600 text-white hover:bg-red-700 text-sm disabled:opacity-50"
                    disabled={deleting || confirmText !== "delete permanently"}
                  >
                    {deleting ? <Loader variant="inline" label="Deleting..." /> : "Delete"}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Status Modal */}
        <AnimatePresence>
          {statusModalOpen && statusTarget && (
            <motion.div
              className="fixed inset-0 bg-black/60 flex items-center justify-center z-50"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!statusSubmitting) setStatusModalOpen(false);
              }}
            >
              <motion.div
                className="bg-white p-6 rounded shadow-lg w-full max-w-md"
                initial={{ scale: 0.9 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.9 }}
                onClick={(e) => e.stopPropagation()}
              >
                <h3 className="text-lg font-semibold mb-2">Confirm status change</h3>
                <p className="text-sm text-gray-700 mb-2">
                  You’re about to change the status of{" "}
                  <b>Contract #{statusTarget.contractNo || statusTarget.id}</b>.
                </p>
                <div className="flex items-center gap-2 mb-3">
                  <span
                    className={`text-xs px-2 py-1 rounded-full font-bold border capitalize ${
                      statusColors[statusTarget.status] ||
                      "bg-gray-100 text-gray-700 border-gray-300"
                    }`}
                  >
                    {statusTarget.status}
                  </span>
                  <span className="text-gray-400">→</span>
                  <span
                    className={`text-xs px-2 py-1 rounded-full font-bold border capitalize ${
                      statusColors[statusToApply] ||
                      "bg-gray-100 text-gray-700 border-gray-300"
                    }`}
                  >
                    {statusToApply || "—"}
                  </span>
                </div>

                <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 mb-3">
                  A notification email will be sent to <b>{statusTarget.email}</b>.
                </p>

                <label className="flex items-center gap-2 text-sm mb-4">
                  <input
                    type="checkbox"
                    checked={statusConfirmChecked}
                    onChange={(e) => setStatusConfirmChecked(e.target.checked)}
                    className="h-4 w-4"
                  />
                  I understand and want to proceed.
                </label>

                <div className="flex justify-end gap-2">
                  <button
                    className="px-4 py-2 rounded border hover:bg-gray-50 text-sm"
                    disabled={statusSubmitting}
                    onClick={() => setStatusModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    className="px-4 py-2 rounded bg-blue-600 text-white hover:bg-blue-700 text-sm disabled:opacity-50"
                    disabled={!statusConfirmChecked || statusSubmitting}
                    onClick={confirmStatusChange}
                  >
                    {statusSubmitting ? <Loader variant="inline" label="Applying…" /> : "Confirm"}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // ─────────────────────────────
  // VISTA: LISTA
  // ─────────────────────────────
  return (
    <div className="bg-white p-4 rounded shadow">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3 mb-4">
        <h2 className="text-xl font-bold">Contracts</h2>

        <div className="flex flex-col md:flex-row gap-2 w-full md:w-auto">
          <div className="relative md:w-64">
            <input
              type="text"
              placeholder="Search number, name, email or key…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full border rounded px-3 py-2 pr-8 text-sm"
            />
            <FontAwesomeIcon
              icon={faSearch}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="border rounded px-3 py-2 text-sm"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="active">Active</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className="border rounded px-3 py-2 text-sm"
          >
            <option value="date_desc">Newest first</option>
            <option value="date_asc">Oldest first</option>
          </select>

          <button
            onClick={() => {
              setSearch("");
              setStatusFilter("");
              setSortBy("date_desc");
            }}
            className="border rounded px-3 py-2 text-sm hover:bg-gray-50"
          >
            Reset
          </button>
        </div>
      </div>

      {filteredAndSorted.length === 0 ? (
        <p className="text-gray-600">No contracts match your filters.</p>
      ) : (
        <ul className="space-y-3">
          {filteredAndSorted.map((c) => {
            const label = c.contractNo || c.id;
            return (
              <li
                key={c.id}
                className="border p-3 rounded hover:bg-gray-50 cursor-pointer"
                onClick={() => {
                  setSelected(c);
                  setActiveView("detail");
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) =>
                  e.key === "Enter" || e.key === " "
                    ? (setSelected(c), setActiveView("detail"))
                    : null
                }
              >
                <p className="font-semibold mb-1">Contract #{label}</p>
                <p className="text-sm text-gray-600">
                  {c.name || "(No name)"} — {c.email || ""}
                </p>
                <p className="text-sm text-gray-500">
                  {formatDate(c.createdAt)} • Status:{" "}
                  <span
                    className={`px-2 py-0.5 rounded-full border ${
                      statusColors[c.status] || "bg-gray-100 text-gray-700 border-gray-300"
                    }`}
                  >
                    {c.status}
                  </span>
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default ContractsList;






