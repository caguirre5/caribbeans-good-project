import React, { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleCheck, faCircleExclamation, faSpinner } from "@fortawesome/free-solid-svg-icons";
import { collection, doc, getFirestore } from "firebase/firestore";
import { useAuth } from "../contexts/AuthContext";
import { fetchReadableInventoryDocs } from "../utils/inventoryVisibility";
import { createSampleRequest, MAX_SAMPLES, recordSampleNotifications, snapshotSampleItem, type SampleItem } from "../utils/sampleRequests";

type SampleCoffee = {
  id: string;
  farm: string;
  region: string;
  variety: string;
  harvestYear: string;
  process: string;
  tastingNotes: string;
  availableForSamples: boolean;
};

type SampleSelection = SampleItem;

type SubmitStatus = "idle" | "submitting" | "success" | "error";
type SampleFormType = "Green" | "Roasted";

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]!));

const buildSampleRows = (items: SampleItem[]) => items.map((item) => `
  <tr>
    <td style="padding:10px 8px;border:1px solid #eee;vertical-align:top;">
      <b>${escapeHtml(item.variety || item.varietyName)}</b><br/>
      <b>Farm:</b> ${escapeHtml(item.farm) || "-"}<br/>
      <b>Region:</b> ${escapeHtml(item.region) || "-"}<br/>
      <b>Harvest year:</b> ${escapeHtml(item.harvestYear) || "-"}<br/>
      <b>Process:</b> ${escapeHtml(item.process) || "-"}<br/>
      <b>Tasting notes:</b> ${escapeHtml(item.tastingNotes) || "-"}
    </td>
    <td style="padding:10px 8px;border:1px solid #eee;text-align:right;vertical-align:top;">${item.quantity}</td>
  </tr>
`).join("");

type SampleFormProps = {
  onClose?: () => void;
  onSubmittingChange?: (submitting: boolean) => void;
};

const SampleForm: React.FC<SampleFormProps> = ({ onClose, onSubmittingChange }) => {
  const { currentUser, userRoles } = useAuth();
  const isAdmin = userRoles.includes("admin") || userRoles.includes("developer");

  const [sampleCoffees, setSampleCoffees] = useState<SampleCoffee[]>([]);
  const [loadingCoffees, setLoadingCoffees] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [selectedVariety, setSelectedVariety] = useState("");
  const [amount, setAmount] = useState<number>(1);

  const [selections, setSelections] = useState<SampleSelection[]>([]);

  // Datos del cliente (básicos)
  const [name, setName] = useState<string>(currentUser?.displayName || "");
  const [email, setEmail] = useState<string>(currentUser?.email || "");
  const [phone, setPhone] = useState<string>("");

  // Dirección de envío
  const [addrLine1, setAddrLine1] = useState<string>("");
  const [addrLine2, setAddrLine2] = useState<string>("");
  const [city, setCity] = useState<string>("");
  const [region, setRegion] = useState<string>("England & Wales");
  const [postcode, setPostcode] = useState<string>("");
  const [country, setCountry] = useState<string>("United Kingdom");
  const [notes, setNotes] = useState<string>("");

  // Estado de envío
  const [status, setStatus] = useState<SubmitStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [notificationWarning, setNotificationWarning] = useState("");
  const submittingRef = useRef(false);
  const requestIdRef = useRef<string | null>(null);
  const [savedRequestNo, setSavedRequestNo] = useState("");
  const feedbackRef = useRef<HTMLDivElement>(null);
  
  const [sampleType, setSampleType] = useState<SampleFormType>("Green");

  const MAX_SAMPLE_BAGS = MAX_SAMPLES;

  useEffect(() => {
    onSubmittingChange?.(status === "submitting");
    if (status === "submitting" || status === "success") feedbackRef.current?.focus();
  }, [status, onSubmittingChange]);

  useEffect(() => {
    setEmail(currentUser?.email || "");
    setName(currentUser?.displayName || "");
  }, [currentUser?.displayName, currentUser?.email]);

  useEffect(() => {
    let cancelled = false;
    setSampleCoffees([]);
    setCatalogError("");
    if (!currentUser?.uid) { setLoadingCoffees(false); return; }
    setLoadingCoffees(true);
    const loadCoffees = async () => {
      try {
        const coffees = await fetchReadableInventoryDocs(getFirestore(), { isAdmin, currentUserId: currentUser.uid, samplesOnly: true });
        if (cancelled) return;
        setSampleCoffees(coffees.filter((coffee) => coffee.data().availableForSamples === true).map((coffee) => {
          const data = coffee.data();
          return { id: coffee.id, availableForSamples: true, farm: String(data.farm ?? "").trim(), region: String(data.region ?? "").trim(),
            variety: String(data.variety ?? "").trim(), harvestYear: String(data.harvestYear ?? "").trim(),
            process: String(data.process ?? "").trim(), tastingNotes: String(data.tastingNotes ?? "").trim() };
        }).sort((a, b) => a.farm.localeCompare(b.farm) || a.variety.localeCompare(b.variety) || a.process.localeCompare(b.process)));
      } catch (error) {
        if (cancelled) return;
        console.error("Error loading sample coffees:", error);
        setSampleCoffees([]);
        setCatalogError("We could not load the coffees available for samples. Please reopen this window and try again, or contact us.");
      } finally {
        if (!cancelled) setLoadingCoffees(false);
      }
    };
    void loadCoffees();
    return () => { cancelled = true; };
  }, [currentUser?.uid, isAdmin]);

  // =============================
  // 2) Manejo de selección de variety
  // =============================
  const handleVarietySelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    setSelectedVariety(value);
    setAmount(1);
  };

  const handleAddSample = () => {
    if (!selectedVariety) return;
    if (!Number.isInteger(amount) || amount <= 0) return;
    const selected = sampleCoffees.find((item) => item.id === selectedVariety && item.availableForSamples);
    if (!selected) return;

    const totalBags = selections.reduce((sum, s) => sum + s.quantity, 0);
    const newTotal = totalBags + amount;
  
    if (newTotal > MAX_SAMPLE_BAGS) {
      alert(
        `You can request up to ${MAX_SAMPLE_BAGS} sample bags. Your current total is ${totalBags}.`
      );
      return;
    }

    // Evita duplicados de la misma variety
    if (selections.some((s) => s.inventoryItemId === selectedVariety)) {
      alert("You have already added this variety to the sample request.");
      return;
    }

    setSelections((prev) => [...prev, snapshotSampleItem(selected.id, {
      farm: selected.farm, region: selected.region, variety: selected.variety,
      harvestYear: selected.harvestYear, process: selected.process, tastingNotes: selected.tastingNotes,
    }, amount)]);
    setStatus("idle");
    setSelectedVariety("");
    setAmount(1);
  };

  const handleRemoveSelection = (index: number) => {
    setSelections((prev) => prev.filter((_, i) => i !== index));
  };

  // =============================
  // 3) Construir HTML de correos
  // =============================
  const buildAdminEmailHTML = (items: SampleSelection[] = selections, requestNo = "") => {
    const itemsRows = buildSampleRows(items);

    const addressHtml = `
      ${escapeHtml(addrLine1)}${addrLine2 ? ", " + escapeHtml(addrLine2) : ""}<br/>
      ${escapeHtml(city)}${city && region ? ", " : ""}${escapeHtml(region)}<br/>
      ${escapeHtml(postcode)}${postcode && country ? ", " : ""}${escapeHtml(country)}
    `;

    return `
      <html>
        <body style="font-family: Arial, sans-serif; line-height:1.6; color:#111;">
          <h2 style="margin:0 0 10px;">New sample request</h2>
          <p>A new sample request has been saved in the Caribbean Goods portal and is awaiting dispatch.</p>
          <p><b>Request:</b> ${escapeHtml(requestNo)}<br/><b>Status:</b> Pending</p>
          <p>Go to <b>Admin &gt; Samples</b> to review the request, coordinate shipment, and mark it as dispatched once sent.</p>
          <p style="margin:16px 0;">
            <a href="https://caribbeangoods.co.uk/Portal" style="display:inline-block;padding:10px 16px;background:#044421;color:#fff;text-decoration:none;border-radius:6px;">Open Caribbean Goods portal</a>
          </p>

          <h3 style="margin:16px 0 8px;">Customer</h3>
          <p style="margin:0 0 4px;">
            <b>Name:</b> ${escapeHtml(name) || "(No name)"}
          </p>
          <p style="margin:0 0 4px;">
            <b>Email:</b> ${escapeHtml(email)}
          </p>
          <p style="margin:0 0 4px;">
            <b>Phone:</b> ${escapeHtml(phone) || "(not provided)"}
          </p>

          <h3 style="margin:16px 0 8px;">Shipping address</h3>
          <p style="margin:0 0 8px;">${addressHtml}</p>

          ${
            notes.trim()
              ? `<p style="margin:0 0 16px;"><b>Notes:</b> ${escapeHtml(notes.trim())}</p>`
              : ""
          }

          <h3 style="margin:16px 0 8px;">Sample type</h3>
          <p style="margin:0 0 8px;">
            <b>Requested as:</b> ${sampleType}
          </p>


          <h3 style="margin:16px 0 8px;">Samples requested</h3>
          <table cellspacing="0" cellpadding="0" style="border-collapse:collapse; width:100%; margin:12px 0;">
            <thead>
              <tr style="background:#f8f8f8;">
                <th style="padding:6px 8px;border:1px solid #eee;text-align:left;">Variety</th>
                <th style="padding:6px 8px;border:1px solid #eee;text-align:right;">Sample bags</th>
              </tr>
            </thead>
            <tbody>
              ${
                itemsRows ||
                `<tr><td colspan="2" style="padding:6px 8px;border:1px solid #eee;">No items</td></tr>`
              }
            </tbody>
          </table>

          <p style="margin-top:16px;">
            Manage this request in Admin &gt; Samples. The full request details are also included above for your reference.
          </p>

          <p style="margin-top:24px;">— Sample requests, Caribbean Goods portal</p>
        </body>
      </html>
    `;
  };

  const buildCustomerEmailHTML = (items: SampleSelection[] = selections) => {
    const itemsRows = buildSampleRows(items);

    const addressHtml = `
      ${escapeHtml(addrLine1)}${addrLine2 ? ", " + escapeHtml(addrLine2) : ""}<br/>
      ${escapeHtml(city)}${city && region ? ", " : ""}${escapeHtml(region)}<br/>
      ${escapeHtml(postcode)}${postcode && country ? ", " : ""}${escapeHtml(country)}
    `;

    return `
      <html>
        <body style="font-family: Arial, sans-serif; line-height:1.6; color:#111;">
          <h2 style="margin:0 0 10px;">We’ve received your sample request ☕</h2>
          <p style="margin:0 0 16px;">
            Hi ${escapeHtml(name) || "there"}, thanks for requesting coffee samples from Caribbean Goods.
          </p>

          <p style="margin:0 0 12px;">
            Your request has been recorded and our team will prepare and ship your samples as soon as possible.
          </p>

          <h3 style="margin:16px 0 8px;">Shipping address</h3>
          <p style="margin:0 0 8px;">${addressHtml}</p>

          ${
            notes.trim()
              ? `<p style="margin:0 0 16px;"><b>Notes:</b> ${escapeHtml(notes.trim())}</p>`
              : ""
          }

          <h3 style="margin:16px 0 8px;">Sample type</h3>
          <p style="margin:0 0 8px;">
            <b>Requested as:</b> ${sampleType}
          </p>

          <h3 style="margin:16px 0 8px;">Samples you requested</h3>
          <table cellspacing="0" cellpadding="0" style="border-collapse:collapse; width:100%; margin:12px 0;">
            <thead>
              <tr style="background:#f8f8f8;">
                <th style="padding:6px 8px;border:1px solid #eee;text-align:left;">Variety</th>
                <th style="padding:6px 8px;border:1px solid #eee;text-align:right;">Sample bags</th>
              </tr>
            </thead>
            <tbody>
              ${
                itemsRows ||
                `<tr><td colspan="2" style="padding:6px 8px;border:1px solid #eee;">No items</td></tr>`
              }
            </tbody>
          </table>

          <p style="margin-top:18px;">
            If you need to adjust anything, just reply to this email and we’ll be happy to help.
          </p>

          <p style="margin-top:24px;">— Caribbean Goods Team</p>
        </body>
      </html>
    `;
  };

  // =============================
  // 4) Enviar correos
  // =============================
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!currentUser?.uid || !currentUser.email) {
      setStatus("error");
      setErrorMessage("Please sign in before requesting samples.");
      return;
    }

    // Validaciones básicas
    if (selections.length === 0) {
      alert("Please select at least one coffee variety for your samples.");
      return;
    }

    if (!name.trim()) {
      alert("Please enter your name.");
      return;
    }

    if (!email.trim()) {
      alert("We could not find your email. Please check your account.");
      return;
    }

    if (!addrLine1.trim() || !city.trim() || !postcode.trim()) {
      alert("Please complete Address line 1, City and Postcode.");
      return;
    }

    setStatus("submitting");
    setErrorMessage("");
    setNotificationWarning("");
    submittingRef.current = true;

    try {
      const db = getFirestore();
      requestIdRef.current ??= doc(collection(db, "sampleRequests")).id;
      const saved = await createSampleRequest(db, {
        requestId: requestIdRef.current,
        createdBy: currentUser.uid,
        customerName: name,
        customerEmail: currentUser.email,
        phone,
        address: { line1: addrLine1, line2: addrLine2, city, region, postcode, country },
        notes,
        sampleType,
        items: selections.map((item) => ({ inventoryItemId: item.inventoryItemId, quantity: item.quantity })),
      });
      const requestNo = `S-${saved.id.slice(0, 8).toUpperCase()}`;
      setSavedRequestNo(requestNo);
      const adminEmails = [
        "caguirre.dt@gmail.com",
        "info@caribbeangoods.co.uk",
        "touillonoceane@gmail.com",
      ];
      if (saved.created) {
        // The request is durable before any external email side effects start.
        try {
          const token = await currentUser.getIdToken();
          const emails = [
            ...adminEmails.map((recipientEmail) => ({
              recipientEmail, subject: `New sample request ${requestNo} from ${name || "customer"}`, html: buildAdminEmailHTML(saved.items, requestNo),
            })),
            { recipientEmail: currentUser.email, subject: "We've received your sample request", html: buildCustomerEmailHTML(saved.items) },
          ];
          const results = await Promise.allSettled(emails.map(async (message) => {
            const response = await fetch(`${import.meta.env.VITE_FULL_ENDPOINT}/email/sendCustomEmail`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify(message),
              signal: AbortSignal.timeout(30000),
            });
            if (!response.ok) throw new Error(`Email notification failed (${response.status}).`);
          }));
          const failedRecipients = results.flatMap((result, index) => {
            if (result.status === "fulfilled") return [];
            console.error("Sample notification failed:", result.reason);
            return [emails[index].recipientEmail];
          });
          await recordSampleNotifications(db, saved.id, failedRecipients, emails.length);
          if (failedRecipients.length) setNotificationWarning("Your request is saved, but some email notifications could not be sent. You do not need to submit it again.");
        } catch (notificationError) {
          console.error("Sample notification error:", notificationError);
          setNotificationWarning("Your request is saved, but email delivery could not be confirmed. You do not need to submit it again.");
        }
      } else {
        setNotificationWarning("This request was already saved. No duplicate request or email was sent.");
      }

      setStatus("success");
      requestIdRef.current = null;

      // Limpiar selección (puedes dejar datos del cliente si quieres)
      setSelections([]);
      setSelectedVariety("");
      setAmount(1);
      setSampleType("Green");
      setNotes("");
    } catch (err: any) {
      console.error("Sample request error:", err);
      setStatus("error");
      setErrorMessage(err?.code === "permission-denied"
        ? "We could not save the request. A selected coffee may no longer be available to your account, or sample permissions need updating. Please refresh and try again."
        : err?.message || "Failed to save sample request. No emails were sent.");
    } finally {
      submittingRef.current = false;
    }
  };

  // =============================
  // 5) Render
  // =============================
  if (status === "submitting" || status === "success") {
    const submitting = status === "submitting";
    return (
      <div
        ref={feedbackRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-busy={submitting}
        className="mx-auto flex min-h-[320px] w-full max-w-lg flex-col items-center justify-center px-4 py-10 text-center outline-none sm:px-8 sm:py-12"
      >
        <div className={`mb-6 flex h-16 w-16 shrink-0 items-center justify-center rounded-full ${submitting ? "bg-gray-100 text-[#174B3D]" : "bg-emerald-50 text-emerald-700"}`}>
          <FontAwesomeIcon icon={submitting ? faSpinner : faCircleCheck} aria-hidden="true" className={`text-3xl ${submitting ? "animate-spin motion-reduce:animate-none" : ""}`} />
        </div>
        <h2 className="text-xl font-semibold text-[#174B3D] sm:text-2xl">
          {submitting ? "Sending your sample request" : "Sample request received"}
        </h2>
        <p className="mt-3 max-w-sm text-sm leading-6 text-gray-600">
          {submitting
            ? "Please keep this window open while we save your request and send the email notifications."
            : <>Your sample request <strong className="break-all font-semibold text-[#174B3D]">{savedRequestNo}</strong> has been saved and is pending dispatch.</>}
        </p>
        {!submitting && notificationWarning && (
          <div className="mt-5 flex w-full items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-left text-sm leading-5 text-amber-900">
            <FontAwesomeIcon icon={faCircleExclamation} aria-hidden="true" className="mt-1 shrink-0" />
            <p>{notificationWarning}</p>
          </div>
        )}
        {!submitting && onClose && (
          <button type="button" onClick={onClose} className="mt-7 min-h-11 rounded-lg bg-[#174B3D] px-8 py-2.5 text-sm font-semibold text-white hover:bg-[#044421] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#174B3D] focus-visible:ring-offset-2">
            Done
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-2 sm:p-4">
      <h2 className="text-xl font-bold mb-2">Request Coffee Samples</h2>
      <p className="text-sm text-gray-600 mb-4">
        Choose the coffees you would like to receive as samples and tell us where to send them.
      </p>

      {/* Select coffee */}
      <form onSubmit={handleSubmit} className="space-y-5">
        <fieldset className="min-w-0 space-y-5">
        {/* Sample type */}
        <div>
          <label className="block font-medium mb-1">Sample type</label>
          <select
            value={sampleType}
            onChange={(e) => setSampleType(e.target.value as SampleFormType)}
            className="w-full border px-3 py-2 rounded"
          >
            <option value="Green">Green</option>
            <option value="Roasted">Roasted</option>
          </select>
          <p className="text-xs text-gray-500 mt-1">
            Choose whether you want green or roasted samples.
          </p>
        </div>


        <div>
          <label className="block font-medium mb-1">Select coffee</label>
          <select
            value={selectedVariety}
            onChange={handleVarietySelect}
            disabled={loadingCoffees || !!catalogError}
            className="w-full border px-3 py-2 rounded"
          >
            <option value="">{loadingCoffees ? "Loading sample coffees..." : "-- Select a coffee available for samples --"}</option>
            {sampleCoffees.map((item) => (
              <option key={item.id} value={item.id}>
                {item.harvestYear ? `${item.harvestYear} - ` : ""}{item.variety} ({item.farm}) - {item.process}
              </option>
            ))}
          </select>
          {catalogError && <p role="alert" className="mt-2 text-sm text-red-700">{catalogError}</p>}
          {!loadingCoffees && !catalogError && sampleCoffees.length === 0 && <p className="mt-2 text-sm text-gray-500">No coffees are available for samples at the moment.</p>}
        </div>

        {/* Sample quantity */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block font-medium mb-1">Samples</label>
            <input
              type="number"
              min={1}
              max={MAX_SAMPLES}
              step={1}
              value={amount}
              onChange={(e) => {
                const val = parseInt(e.target.value || "0", 10);
                setAmount(val);
              }}
              className="w-full border px-3 py-2 rounded"
            />
          </div>

          <div className="md:col-span-2 flex items-end">
            <button
              type="button"
              onClick={handleAddSample}
              className="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700 w-full md:w-auto"
            >
              Add to sample request
            </button>
          </div>
        </div>

        {/* Selected samples list */}
        <div>
          <h4 className="font-semibold mb-2">Samples selected</h4>
          {selections.length === 0 ? (
            <p className="text-sm text-gray-500 italic">No samples selected yet.</p>
          ) : (
            <ul className="space-y-2">
              {selections.map((item, idx) => (
                <li
                  key={idx}
                  className="bg-gray-50 px-4 py-2 border rounded relative text-sm"
                >
                  <button
                    type="button"
                    onClick={() => handleRemoveSelection(idx)}
                    className="absolute top-1 right-2 text-gray-500 hover:text-red-600 text-sm font-bold"
                  >
                    ×
                  </button>
                  <div className="font-semibold">{item.varietyName}</div>
                  <div className="text-xs text-gray-500">{[item.region, item.process].filter(Boolean).join(" | ")}</div>
                  <div className="text-gray-700 text-sm mt-1">
                    {item.quantity} sample{item.quantity !== 1 ? "s" : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Customer basic details */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block font-medium mb-1">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full border px-3 py-2 rounded"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Email</label>
            <input
              type="email"
              value={email}
              readOnly
              className="w-full border px-3 py-2 rounded bg-gray-100 text-gray-700"
            />
            <p className="text-xs text-gray-500 mt-1">
              Samples confirmation will be sent to your account email.
            </p>
          </div>
        </div>

        {/* Phone */}
        <div>
          <label className="block font-medium mb-1">Contact phone</label>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. 07123 456789"
            className="w-full border px-3 py-2 rounded"
          />
        </div>

        {/* Address */}
        <div className="space-y-3">
          <h4 className="font-semibold">Shipping address</h4>
          <div>
            <label className="block font-medium mb-1">Address line 1</label>
            <input
              type="text"
              value={addrLine1}
              onChange={(e) => setAddrLine1(e.target.value)}
              className="w-full border px-3 py-2 rounded"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Address line 2 (optional)</label>
            <input
              type="text"
              value={addrLine2}
              onChange={(e) => setAddrLine2(e.target.value)}
              className="w-full border px-3 py-2 rounded"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block font-medium mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full border px-3 py-2 rounded"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Region</label>
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full border px-3 py-2 rounded"
              >
                <option value="England & Wales">England & Wales</option>
                <option value="Scotland">Scotland</option>
                <option value="Northern Ireland">Northern Ireland</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Postcode</label>
              <input
                type="text"
                value={postcode}
                onChange={(e) => setPostcode(e.target.value)}
                className="w-full border px-3 py-2 rounded"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Country</label>
            <input
              type="text"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full border px-3 py-2 rounded"
            />
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="block font-medium mb-1">Notes (optional)</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            className="w-full border px-3 py-2 rounded"
            placeholder="Any preferences or extra details about your sample request?"
          />
        </div>

        {/* Submit + status */}
        <div className="pt-2">
          <button
            type="submit"
            className="min-h-11 rounded-lg bg-[#174B3D] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#044421] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#174B3D] focus-visible:ring-offset-2"
          >
            Send sample request
          </button>

          {status === "error" && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {errorMessage}
            </p>
          )}
        </div>
        </fieldset>
      </form>
    </div>
  );
};

export default SampleForm;
