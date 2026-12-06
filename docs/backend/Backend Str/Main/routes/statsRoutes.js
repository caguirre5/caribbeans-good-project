// Main/routes/contractsStatsRoutes.js
const express = require('express');
const { admin, db } = require('../config/firebaseAdminConfig'); // mismo import que en orderRoutes
const router = express.Router();

/* ─────────────────────────────────
   Middlewares (mismos que orderRoutes)
   ───────────────────────────────── */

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

/* ─────────────────────────────────
   Lógica central: stats de contratos
   ───────────────────────────────── */

async function getContractsStatsForUser(userId) {
  const snap = await db
    .collection('contracts') // ajusta si tu colección se llama distinto
    .where('userId', '==', userId)
    .get();

  if (snap.empty) {
    return {
      userId,
      stats: {
        totalContracts: 0,
        activeContracts: 0,
        completedContracts: 0,
        cancelledContracts: 0,
        totalKg: 0,
        dispatchedKg: 0,
        remainingKg: 0,
        totalAmountGBP: 0,
        kgByVariety: [],
        contractsByMonth: [],
      },
    };
  }

  let totalContracts = 0;
  let activeContracts = 0;
  let completedContracts = 0;
  let cancelledContracts = 0;

  let totalKg = 0;
  let dispatchedKg = 0;
  let remainingKg = 0;
  let totalAmountGBP = 0;

  const kgByVarietyMap = {};
  const contractsByMonthMap = {};

  snap.forEach((doc) => {
    const data = doc.data() || {};
    totalContracts++;

    const status = data.status || 'unknown';
    if (status === 'active') activeContracts++;
    else if (status === 'completed') completedContracts++;
    else if (status === 'cancelled') cancelledContracts++;

    const details = data.details || {};
    const totals = details.totals || {};
    const selections = Array.isArray(details.selections) ? details.selections : [];

    // totalKg por contrato
    let contractTotalKg = 0;
    if (typeof totals.totalKg === 'number') {
      contractTotalKg = totals.totalKg;
    } else {
      contractTotalKg = selections.reduce((acc, s) => {
        const lineKg = typeof s.lineKg === 'number' ? s.lineKg : 0;
        return acc + lineKg;
      }, 0);
    }
    totalKg += contractTotalKg;

    // totalAmountGBP
    if (typeof totals.totalAmountGBP === 'number') {
      totalAmountGBP += totals.totalAmountGBP;
    }

    // dispatched / remaining por selección
    selections.forEach((s) => {
      const lineKg = typeof s.lineKg === 'number' ? s.lineKg : 0;
      const remKg = typeof s.remainingKg === 'number' ? s.remainingKg : 0;
      const dispKg = Math.max(lineKg - remKg, 0);

      dispatchedKg += dispKg;
      remainingKg += remKg;

      const variety = s.variety || 'Unknown variety';
      kgByVarietyMap[variety] = (kgByVarietyMap[variety] || 0) + lineKg;
    });

    // contractsByMonth (YYYY-MM)
    const createdAt = data.createdAt;
    if (createdAt && typeof createdAt.toDate === 'function') {
      const d = createdAt.toDate();
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      contractsByMonthMap[monthKey] = (contractsByMonthMap[monthKey] || 0) + 1;
    }
  });

  const kgByVariety = Object.entries(kgByVarietyMap).map(([variety, kg]) => ({
    variety,
    totalKg: kg,
  }));

  const contractsByMonth = Object.entries(contractsByMonthMap)
    .map(([month, count]) => ({ month, count }))
    .sort((a, b) => (a.month < b.month ? -1 : 1));

  return {
    userId,
    stats: {
      totalContracts,
      activeContracts,
      completedContracts,
      cancelledContracts,
      totalKg,
      dispatchedKg,
      remainingKg,
      totalAmountGBP,
      kgByVariety,
      contractsByMonth,
    },
  };
}

/* ─────────────────────────────────
   Rutas limpias
   ───────────────────────────────── */

/**
 * ADMIN:
 * GET /admin/customers/:userId/contracts-stats
 */
router.get('/admin/customers/:userId/contracts-stats', verifyAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const result = await getContractsStatsForUser(userId);
    return res.json(result);
  } catch (err) {
    console.error('Error in /admin/customers/:userId/contracts-stats:', err);
    return res.status(500).json({ error: 'Failed to get contract stats for user' });
  }
});

/**
 * USER (cliente autenticado):
 * GET /user/contracts-stats
 */
router.get('/user/contracts-stats', verifyUser, async (req, res) => {
  try {
    const userId = req.user.uid;
    const result = await getContractsStatsForUser(userId);
    return res.json(result);
  } catch (err) {
    console.error('Error in /user/contracts-stats:', err);
    return res.status(500).json({ error: 'Failed to get contract stats for current user' });
  }
});

module.exports = router;
