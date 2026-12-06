
const express = require('express');
const { admin, db } = require('../config/firebaseAdminConfig'); // Importa Firebase Admin SDK
const router = express.Router();

const { FieldValue } = admin.firestore;

const verifyAdmin = async (req, res, next) => {
  const idToken = req.headers.authorization?.split('Bearer ')[1];

  if (!idToken) {
    return res.status(403).send('Unauthorized');
  }

  try {
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const user = await db.collection('users').doc(decodedToken.uid).get();
    const userData = user.data();

    if (userData.roles && userData.roles.includes('admin')) {
      req.user = decodedToken;
      next();
    } else {
      return res.status(403).send('Insufficient permissions');
    }
  } catch (error) {
    console.error('Error verifying token:', error);
    return res.status(403).send('Unauthorized');
  }
};

const verifyUser = async (req, res, next) => {
  const idToken = req.headers.authorization?.split('Bearer ')[1];

  if (!idToken) {
    return res.status(403).send('Unauthorized');
  }

  try {
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    req.user = decodedToken;
    next();
  } catch (error) {
    console.error('Error verifying token:', error);
    return res.status(403).send('Unauthorized');
  }
};

/**
 * Genera el siguiente número corto de orden.
 * Formato: "25-XXXX" (25 es prefijo fijo; XXXX es consecutivo 0001..9999)
 * Usa una transacción en el doc 'meta/counters' para evitar colisiones.
 */
async function getNextShortOrderNo() {
  const countersRef = db.collection('meta').doc('counters');

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(countersRef);
    let data = snap.exists ? snap.data() : {};
    const current = typeof data.orderShortSeq === 'number' ? data.orderShortSeq : 0;

    const next = (current + 1) % 10000; // vuelve a 0 después de 9999
    tx.set(
      countersRef,
      { orderShortSeq: next, updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );

    const num = next === 0 ? 10000 : next; // evita 0 visualmente si prefieres
    const seq4 = String(num).padStart(4, '0');
    return `25-${seq4}`; // ← tu formato corto
  });
}


// POST /api/orders/generate
router.post('/orders/generate', verifyUser, async (req, res) => {
  try {
    const {
      customerName,
      customerEmail,
      items,                 // Array de { varietyName, bags, unitPricePerKg }
      deliveryMethod,        // 'economy' | 'express' | 'saturday'
      preferredDeliveryDate, // ISO string
      address,
      notes,
      phone,
    } = req.body;

    // --- Validaciones básicas ---
    if (!customerName || !customerEmail) {
      return res.status(400).send('customerName and customerEmail are required');
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).send('items must be a non-empty array');
    }

    if (deliveryMethod !== 'pickup') {
      if (typeof phone !== 'string' || phone.trim() === '') {
        return res.status(400).send('Phone is required for delivery orders');
      }
    }


    const allowedMethods = ['pickup', 'economy', 'express', 'saturday'];
    if (!allowedMethods.includes(deliveryMethod)) {
        return res.status(400).send('Invalid deliveryMethod');
    }

    for (const [i, it] of items.entries()) {
      if (
        !it ||
        typeof it.varietyName !== 'string' ||
        it.varietyName.trim() === '' ||
        !Number.isInteger(it.bags) || it.bags <= 0 ||
        typeof it.unitPricePerKg !== 'number' || it.unitPricePerKg < 0
      ) {
        return res.status(400).send(`Invalid item at index ${i}`);
      }
    }

    // --- Precios / totales ---
    const BAG_KG = 24; // cada bolsa = 24 kg
    const deliveryFees = { economy: 85, express: 105, saturday: 110 }; // £
        // ✅ si es pickup, el deliveryFee es 0; si no, usa la tabla
    const deliveryFee =
      deliveryMethod === 'pickup'
        ? 0
        : (deliveryFees[deliveryMethod] ?? 85);

    let totalBags = 0;
    let subtotal = 0;

    const normalizedItems = items.map((it) => {
      const lineKg = it.bags * BAG_KG;
      const lineSubtotal = lineKg * it.unitPricePerKg; // £/kg
      totalBags += it.bags;
      subtotal += lineSubtotal;
      return {
        varietyName: it.varietyName,
        bags: it.bags,
        bagKg: BAG_KG,
        unitPricePerKg: it.unitPricePerKg,
        lineKg,
        lineSubtotal,
      };
    });

    const total = subtotal + deliveryFee;

    const orderNoShort = await getNextShortOrderNo();

    // --- Documento a guardar ---
    const orderDoc = {
      customerName,
      customerEmail,
      items: normalizedItems,
      deliveryMethod,
      preferredDeliveryDate: preferredDeliveryDate ? new Date(preferredDeliveryDate) : null,
      address: address || null,
      notes: notes || null,
      phone: phone?.trim() || null,
      totals: {
        totalBags,
        subtotal,
        deliveryFee,
        total,
        currency: 'GBP',
      },
      status: 'pending',
      orderNoShort,
      createdAt: new Date(),
      createdBy: req.user?.uid || null,
    };

    const docRef = await db.collection('orders').add(orderDoc);

    return res.status(201).send({
      message: 'Order created successfully',
      orderId: docRef.id,
      orderNoShort,
      order: orderDoc,
    });
  } catch (err) {
    console.error('Error creating order:', err);
    return res.status(500).send('Failed to create order');
  }
});

// PATCH /orders/:id/status
router.patch('/orders/:id/status', verifyUser, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // validar valor
    const allowed = ['pending', 'processing', 'handoff', 'completed', 'cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).send('Invalid status');
    }

    const orderRef = db.collection('orders').doc(id);
    const snap = await orderRef.get();
    if (!snap.exists) return res.status(404).send('Order not found');

    await orderRef.update({ status });

    return res.status(200).send({ newStatus: status });
  } catch (err) {
    console.error('Error updating order status:', err);
    return res.status(500).send('Failed to update status');
  }
});

// PATCH /contracts/:id/status
router.patch('/contracts/:id/status', verifyUser, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // Validar valor
    const allowed = ['pending', 'processing', 'completed', 'cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).send('Invalid status');
    }

    const contractRef = db.collection('contracts').doc(id);
    const snap = await contractRef.get();
    if (!snap.exists) return res.status(404).send('Contract not found');

    await contractRef.update({
      status,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    return res.status(200).send({ newStatus: status });
  } catch (err) {
    console.error('Error updating contract status:', err);
    return res.status(500).send('Failed to update contract status');
  }
});

// PATCH /contracts/:id/remaining
router.patch('/contracts/:id/remaining', verifyAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { selectionIndex, bagsToDispatch } = req.body;

    const bags = Number(bagsToDispatch);
    if (!Number.isFinite(bags) || bags <= 0) {
      return res.status(400).send('Invalid bagsToDispatch');
    }

    const contractRef = db.collection('contracts').doc(id);
    const snap = await contractRef.get();
    if (!snap.exists) return res.status(404).send('Contract not found');

    const data = snap.data() || {};

    // 👇 Aquí detectamos si las selecciones están dentro de `details`
    const hasDetailsSelections = Array.isArray(data.details?.selections);
    let selections = hasDetailsSelections
      ? [...data.details.selections]
      : Array.isArray(data.selections)
        ? [...data.selections]
        : [];

    if (
      typeof selectionIndex !== 'number' ||
      selectionIndex < 0 ||
      selectionIndex >= selections.length
    ) {
      return res.status(400).send('Invalid selection index');
    }

    const sel = { ...selections[selectionIndex] };

    // kg por bolsa: usamos el de totals si existe, si no 24
    const KG_PER_BAG =
      (data.details?.totals && Number(data.details.totals.pricePerBagKg)) ||
      (data.totals && Number(data.totals.pricePerBagKg)) ||
      24;

    const totalBags = Number(sel.bags) || 0;
    const prevRemBags =
      typeof sel.remainingBags === 'number' ? sel.remainingBags : totalBags;

    const newRemBags = Math.max(0, prevRemBags - bags);

    const prevRemKg =
      typeof sel.remainingKg === 'number'
        ? sel.remainingKg
        : prevRemBags * KG_PER_BAG;

    const newRemKg = Math.max(0, prevRemKg - bags * KG_PER_BAG);

    sel.remainingBags = newRemBags;
    sel.remainingKg = newRemKg;
    selections[selectionIndex] = sel;

    // 👇 Actualizamos en el path correcto
    if (hasDetailsSelections) {
      await contractRef.update({
        'details.selections': selections,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      return res.status(200).json({
        contract: {
          id: snap.id,
          ...data,
          details: {
            ...(data.details || {}),
            selections,
          },
        },
      });
    } else {
      await contractRef.update({
        selections,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      return res.status(200).json({
        contract: {
          id: snap.id,
          ...data,
          selections,
        },
      });
    }
  } catch (err) {
    console.error('Error updating remaining:', err);
    return res.status(500).send('Failed to update remaining');
  }
});

router.post('/contracts/:id/dispatch', async (req, res) => {
  try {
    const contractId = req.params.id;
    const lines = Array.isArray(req.body.lines) ? req.body.lines : [];

    // ✅ NEW: read dispatch metadata from body
    const dispatchId = typeof req.body.dispatchId === "string" ? req.body.dispatchId.trim() : "";
    const deliveryPostcode =
      typeof req.body.deliveryPostcode === "string" ? req.body.deliveryPostcode.trim() : "";
    const consignmentNumber =
      typeof req.body.consignmentNumber === "string" ? req.body.consignmentNumber.trim() : "";
    const referenceNumber =
      typeof req.body.referenceNumber === "string" ? req.body.referenceNumber.trim() : "";

    if (!lines.length) {
      return res.status(400).json({ error: 'No lines provided' });
    }

    const contractRef = db.collection('contracts').doc(contractId);
    const snap = await contractRef.get();

    if (!snap.exists) {
      return res.status(404).json({ error: 'Contract not found' });
    }

    const contract = snap.data() || {};
    const details = contract.details || {};
    const selections = Array.isArray(details.selections)
      ? [...details.selections]
      : [];

    if (!selections.length) {
      return res.status(400).json({ error: 'No selections in contract' });
    }

    const KG_PER_BAG = 24;

    const dispatchLines = [];

    for (const line of lines) {
      const selectionIndex = Number(line.selectionIndex);
      const bagsToDispatch = Number(line.bagsToDispatch);
      const sel = selections[selectionIndex];

      if (!sel) {
        return res
          .status(400)
          .json({ error: `Invalid selection index ${selectionIndex}` });
      }

      const totalBags = Number(sel.bags ?? 0);
      const currentRemainingBags =
        sel.remainingBags != null ? Number(sel.remainingBags) : totalBags;

      if (!bagsToDispatch || bagsToDispatch <= 0) {
        return res
          .status(400)
          .json({ error: 'bagsToDispatch must be > 0' });
      }

      if (bagsToDispatch > currentRemainingBags) {
        return res.status(400).json({
          error: `Trying to dispatch ${bagsToDispatch} bags but only ${currentRemainingBags} remaining for ${
            sel.variety || `line ${selectionIndex}`
          }`,
        });
      }

      const newRemainingBags = currentRemainingBags - bagsToDispatch;
      const newRemainingKg = newRemainingBags * KG_PER_BAG;

      sel.remainingBags = newRemainingBags;
      sel.remainingKg = newRemainingKg;

      dispatchLines.push({
        variety: sel.variety || `Line ${selectionIndex}`,
        bags: bagsToDispatch,
        kg: bagsToDispatch * KG_PER_BAG,
        remainingBags: newRemainingBags,
        remainingKg: newRemainingKg,
      });
    }

    // ✅ AQUÍ EL CAMBIO IMPORTANTE
    const now = admin.firestore.Timestamp.now();

    const newDispatchEntry = {
      createdAt: now,       // Timestamp REAL, no FieldValue
      dispatchId,
      deliveryPostcode,
      consignmentNumber,
      referenceNumber,
      lines: dispatchLines,
    };

    await contractRef.update({
      'details.selections': selections,
      dispatchHistory: admin.firestore.FieldValue.arrayUnion(newDispatchEntry),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(), // aquí sí se puede
    });

    const updatedSnap = await contractRef.get();
    const updatedContract = { id: updatedSnap.id, ...updatedSnap.data() };

    res.json({ contract: updatedContract, dispatch: newDispatchEntry });
  } catch (err) {
    console.error('Dispatch error:', err);
    res.status(500).json({ error: 'Internal error applying dispatch' });
  }
});


module.exports = router;
