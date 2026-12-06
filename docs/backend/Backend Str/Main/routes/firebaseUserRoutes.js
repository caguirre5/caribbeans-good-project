
const express = require('express');
const { admin, db } = require('../config/firebaseAdminConfig'); // Importa Firebase Admin SDK
const router = express.Router();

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

// Ruta para obtener todos los usuarios (solo para administradores)
router.get('/users', verifyAdmin, async (req, res) => {
    try {
        const usersSnapshot = await db.collection('users').get();
        const users = usersSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        res.status(200).json(users); // Envía la respuesta con los usuarios encontrados
    } catch (error) {
        console.error('Error fetching users:', error);
        res.status(500).send('Failed to fetch users'); // Envía un error si ocurre un problema
    }
});

// Ruta para validar que el correo esta asociado a una cuenta
router.post('/users/check-email', async (req, res) => {
  const { email } = req.body;

  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  try {
    const db = admin.firestore();
    const usersRef = db.collection('users');
    const snapshot = await usersRef.where('email', '==', email.trim().toLowerCase()).get();

    if (snapshot.empty) {
      return res.status(200).json({ exists: false });
    }

    return res.status(200).json({ exists: true });
  } catch (error) {
    console.error('Error checking email:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});


// Ruta para obtener todos los posts (autenticación requerida)
router.get('/posts', verifyUser, async (req, res) => {
  try {
    const postsSnapshot = await db.collection('posts').orderBy('createdAt', 'desc').get();
    const posts = postsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(posts);
  } catch (error) {
    console.error('Error fetching posts:', error);
    res.status(500).send('Failed to fetch posts');
  }
});

// Ruta para actualizar un valor específico de un proyecto
router.patch('/projects/:projectId/:field', verifyAdmin, async (req, res) => {
  const { projectId, field } = req.params;
  const { newValue } = req.body;

  console.log('Entramos a la ruta');
  // Valida que el campo sea actualizable
  if (!['money', 'trees', 'donations', 'kilograms'].includes(field)) {
    return res.status(400).send('Invalid field');
  }

  try {
    const projectRef = db.collection('projects').doc(projectId);
    const projectDoc = await projectRef.get();

    if (!projectDoc.exists) {
      return res.status(404).send('Project not found');
    }

    // Actualizar el campo específico
    await projectRef.update({
      [field]: newValue
    });

    res.status(200).send(`Project ${field} updated successfully.`);
  } catch (error) {
    console.error('Error updating project:', error);
    res.status(500).send('Failed to update project');
  }
});

// Ruta para actualizar el rol del usuario (solo para administradores)
router.post('/users/:uid/role', verifyAdmin, async (req, res) => {
  const { uid } = req.params;
  const { role } = req.body; // role es "roaster" o cualquier otro rol que quieras agregar o remover

  if (!role) {
    console.log(res, "role is required")
    return res.status(400).send('Role is required');
  }

  try {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      console.log(res, "User not found")
      return res.status(404).send('User not found');
    }

    const userData = userDoc.data();
    const currentRoles = userData.roles || [];

    let updatedRoles;
    if (currentRoles.includes(role)) {
      // Remover el rol si ya lo tiene
      updatedRoles = currentRoles.filter(r => r !== role);
    } else {
      // Agregar el rol si no lo tiene
      updatedRoles = [...currentRoles, role];
    }

    await userRef.update({ roles: updatedRoles });

    res.status(200).send(`Role ${role} ${currentRoles.includes(role) ? 'removed' : 'added'} successfully.`);
  } catch (error) {
    console.error('Error updating user role:', error);
    res.status(500).send('Failed to update user role');
  }
});

// Ruta para guardar la última conexión del usuario
router.post('/users/:uid/last-login', verifyUser, async (req, res) => {
  const { uid } = req.params;

  try {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      console.log("User not found");
      return res.status(404).send("User not found");
    }

    await userRef.update({
      lastLogin: new Date().toISOString()  // Guarda como ISO string
    });

    res.status(200).send('Last login updated successfully.');
  } catch (error) {
    console.error('Error updating last login:', error);
    res.status(500).send('Failed to update last login.');
  }
});

// Ruta para activar un usuario (solo para administradores)
router.post('/users/:uid/activate', verifyAdmin, async (req, res) => {
  const { uid } = req.params;

  try {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      return res.status(404).send('User not found');
    }

    await userRef.update({ isActive: true });

    res.status(200).send('User activated successfully.');
  } catch (error) {
    console.error('Error activating user:', error);
    res.status(500).send('Failed to activate user');
  }
});

// Ruta para crear un nuevo post
router.post('/posts', verifyUser, async (req, res) => {
  const { title, content } = req.body;

  if (!title || !content) {
    return res.status(400).send('Title and content are required');
  }

  const newPost = {
    title,
    content,
    authorId: req.user.uid,
    authorName: req.user.name || 'Anonymous',
    createdAt: new Date(),
  };

  try {
    const docRef = await db.collection('posts').add(newPost);
    res.status(201).send({ id: docRef.id, ...newPost });
  } catch (error) {
    console.error('Error creating post:', error);
    res.status(500).send('Failed to create post');
  }
});

router.delete('/users/:uid/delete', verifyAdmin, async (req, res) => {
  const { uid } = req.params;

  try {
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      return res.status(404).send('User not found');
    }

    await userRef.delete();

    await admin.auth().deleteUser(uid);

    res.status(200).send('User deleted successfully.');
  } catch (error) {
    console.error('Error deleting user:', error);
    res.status(500).send('Failed to delete user');
  }
});

// Ruta para eliminar un post (autorizado para el autor o admin)
router.delete('/posts/:id', verifyUser, async (req, res) => {
  const { id } = req.params;

  try {
    const postRef = db.collection('posts').doc(id);
    const postDoc = await postRef.get();

    if (!postDoc.exists) {
      return res.status(404).send('Post not found');
    }

    const postData = postDoc.data();

    // Verifica si el usuario actual es el autor del post o si es admin
    const userRef = db.collection('users').doc(req.user.uid);
    const userDoc = await userRef.get();
    const userData = userDoc.data();

    if (postData.authorId !== req.user.uid && !(userData.roles && userData.roles.includes('admin'))) {
      return res.status(403).send('You do not have permission to delete this post');
    }

    await postRef.delete();

    res.status(200).send('Post deleted successfully');
  } catch (error) {
    console.error('Error deleting post:', error);
    res.status(500).send('Failed to delete post');
  }
});

// routes/contracts.js (o donde tengas tus rutas)
router.patch('/contracts/:id/attachFile', verifyUser, async (req, res) => {
  try {
    const { id } = req.params;
    const { fileKey, s3Url, status } = req.body;

    if (!fileKey || !s3Url) {
      return res.status(400).send('fileKey and s3Url are required');
    }

    const ref = db.collection('contracts').doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return res.status(404).send('Contract not found');
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    const updates = {
      fileKey,
      s3Url,
      status: status || 'active', // por defecto activamos
      updatedAt: now,
    };

    await ref.update(updates);

    return res.status(200).send({
      message: 'Contract file attached successfully',
      contractId: id,
      ...updates,
    });
  } catch (err) {
    console.error('attachFile error:', err);
    return res.status(500).send('Failed to attach file to contract');
  }
});


// Route to get all contracts
router.get('/getContracts', verifyUser, async (req, res) => {
  try {
    const snapshot = await db.collection('contracts').orderBy('createdAt', 'desc').get();
    const contracts = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
    res.status(200).json(contracts);
  } catch (error) {
    console.error('Error fetching contracts:', error);
    res.status(500).send('Failed to fetch contracts');
  }
});

// Crea un contrato SIN archivo (solo datos del contrato)
router.post("/contracts/addSimple", verifyUser, async (req, res) => {
  try {
    const {
      name,
      email,
      status = "pending",
      details = {},
      userId,
    } = req.body;

    if (!name || !email) {
      return res.status(400).send("Name and email are required");
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    const currentYear = new Date().getFullYear().toString().slice(-2); // obtiene '25' para 2025

    // 🔹 Buscar el último contrato creado en el año actual
    const snapshot = await db
      .collection("contracts")
      .where("contractNo", ">=", `C-${currentYear}-0000`)
      .where("contractNo", "<=", `C-${currentYear}-9999`)
      .orderBy("contractNo", "desc")
      .limit(1)
      .get();

    let nextNumber = 1;

    if (!snapshot.empty) {
      const lastContract = snapshot.docs[0].data();
      const match = lastContract.contractNo.match(/C-\d{2}-(\d+)/);
      if (match) {
        nextNumber = parseInt(match[1], 10) + 1;
      }
    }

    // 🔹 Generar nuevo contractNo
    const formattedNumber = String(nextNumber).padStart(4, "0");
    const contractNo = `C-${currentYear}-${formattedNumber}`;

    // 🔹 Crear nuevo contrato
    const newContract = {
      contractNo, // 👈 número amigable incremental
      name,
      email,
      emailLower: email.toLowerCase(),
      status,
      createdAt: now,
      updatedAt: now,
      ...(userId ? { userId } : {}),
      details,
    };

    const docRef = await db.collection("contracts").add(newContract);

    return res.status(201).send({
      message: "Contract created successfully",
      contractId: docRef.id,
      contractNo,
      newContract,
    });
  } catch (error) {
    console.error("❌ Error creating simple contract:", error);
    return res.status(500).send("Failed to create contract");
  }
});


// Eliminar un contrato por ID
router.delete('/contracts/:id/delete', async (req, res) => {
    try {
        const { id } = req.params;

        const contractRef = admin.firestore().collection('contracts').doc(id);
        await contractRef.delete();

        res.status(200).json({ message: 'Contract deleted successfully' });
    } catch (error) {
        console.error('Error deleting contract:', error);
        res.status(500).json({ error: 'Error deleting contract' });
    }
});

// Ruta para agregar un miembro del equipo (solo para administradores)
router.post('/addTeamMember', verifyUser, async (req, res) => {
    const { name, position, photoUrl, fileKey } = req.body;

    if (!name || !position || !photoUrl || !fileKey) {
        return res.status(400).send('Name, position, fileKey and photoUrl are required');
    }

    try {
        // Obtener el order más alto actual
        const snapshot = await db.collection('teamMembers').orderBy('order', 'desc').limit(1).get();
        let nextOrder = 1;
        if (!snapshot.empty) {
            const highestOrderDoc = snapshot.docs[0].data();
            nextOrder = (highestOrderDoc.order || 0) + 1;
        }

        const newTeamMember = {
            name,
            position,
            photoUrl,
            fileKey,
            order: nextOrder
        };

        const docRef = await db.collection('teamMembers').add(newTeamMember);

        res.status(201).send({
            message: 'Team member created successfully',
            teamMemberId: docRef.id,
            ...newTeamMember
        });
    } catch (error) {
        console.error('Error creating team member:', error);
        res.status(500).send('Failed to create team member');
    }
});


// Update Team Members Order
router.put('/updateTeamMembersOrder', verifyUser, async (req, res) => {
    const { orderedIds } = req.body; // [id1, id2, id3,...]
    if (!Array.isArray(orderedIds)) {
        return res.status(400).send('Invalid orderedIds');
    }

    try {
        const batch = db.batch();
        orderedIds.forEach((id, index) => {
            const ref = db.collection('teamMembers').doc(id);
            batch.update(ref, { order: index });
        });

        await batch.commit();
        res.status(200).send({ message: 'Team members order updated successfully' });
    } catch (error) {
        console.error('Error updating team members order:', error);
        res.status(500).send('Failed to update team members order');
    }
});

// Update team members fields
router.put('/teamMembers/:id/update', verifyUser, async (req, res) => {
  const { id } = req.params;
  const { name, position } = req.body;

  if (!name || !position) {
    return res.status(400).send('Name and position are required');
  }

  try {
    await db.collection('teamMembers').doc(id).update({
      name,
      position,
    });

    res.status(200).send({ message: 'Team member updated successfully' });
  } catch (error) {
    console.error('Error updating team member:', error);
    res.status(500).send('Failed to update team member');
  }
});


// Ruta para eliminar teamMember
router.delete('/teamMembers/:id/delete', verifyAdmin, async (req, res) => {
    const { id } = req.params;

    try {
        const memberRef = db.collection('teamMembers').doc(id);
        const memberDoc = await memberRef.get();

        if (!memberDoc.exists) {
            return res.status(404).send('Team member not found');
        }

        await memberRef.delete();

        res.status(200).send('Team member deleted successfully.');
    } catch (error) {
        console.error('Error deleting team member:', error);
        res.status(500).send('Failed to delete team member');
    }
});


// Ruta para obtener todos los miembros del equipo (solo para administradores)
router.get('/getTeamMembers', verifyUser, async (req, res) => {
    try {
        const snapshot = await db
            .collection('teamMembers')
            .orderBy('order', 'asc') 
            .get();

        const teamMembers = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data(),
        }));
        res.status(200).json(teamMembers);
    } catch (error) {
        console.error('Error fetching team members:', error);
        res.status(500).send('Failed to fetch team members');
    }
});

// Ruta para actualizar el estado de un contrato (solo para administradores)
router.post('/contracts/:id/status', verifyAdmin, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body; // El nuevo estado se recibe desde el body

  if (!status) {
    return res.status(400).send('Status is required');
  }

  try {
    const contractRef = db.collection('contracts').doc(id);
    const contractDoc = await contractRef.get();

    if (!contractDoc.exists) {
      return res.status(404).send('Contract not found');
    }

    await contractRef.update({ status });

    res.status(200).send(`Contract status updated to ${status}`);
  } catch (error) {
    console.error('Error updating contract status:', error);
    res.status(500).send('Failed to update contract status');
  }
});


module.exports = router;
