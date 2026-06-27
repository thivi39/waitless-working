'use strict';

const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');

admin.initializeApp();
const db = admin.database();
const ServerValue = admin.database.ServerValue;

const ROLES = new Set(['superadmin', 'business_owner', 'staff', 'customer']);
const STATUSES = new Set(['pending', 'approved', 'rejected', 'suspended']);
const TOKEN_STATUSES = new Set(['waiting', 'called', 'serving', 'completed', 'skipped', 'cancelled']);
const SOURCES = new Set(['kiosk', 'customer', 'booking', 'staff']);

function fail(code, message) {
  throw new functions.https.HttpsError(code, message);
}

function requireAuth(context) {
  if (!context.auth) fail('unauthenticated', 'Sign in is required.');
  return context.auth;
}

function requireSuperadmin(context) {
  const auth = requireAuth(context);
  if (auth.token.superadmin !== true) fail('permission-denied', 'Superadmin access required.');
  return auth;
}

async function getUserProfile(uid) {
  const snap = await db.ref(`users/${uid}`).once('value');
  return snap.val() || {};
}

async function requireOrganizationAccess(context, organizationId, allowStaff = false) {
  const auth = requireAuth(context);
  if (auth.token.superadmin === true) return { auth, profile: {}, isSuperadmin: true };
  const profile = await getUserProfile(auth.uid);
  const role = profile.role === 'approved' ? 'business_owner' : profile.role;
  const status = profile.status || (profile.role === 'approved' ? 'approved' : profile.role);
  const ownOrgId = profile.organizationId || (role === 'business_owner' ? auth.uid : null);
  const allowed = status === 'approved'
    && ownOrgId === organizationId
    && (role === 'business_owner' || (allowStaff && role === 'staff'));
  if (!allowed) fail('permission-denied', 'You cannot access this organization.');
  return { auth, profile, isSuperadmin: false };
}

function cleanString(value, max = 160) {
  return String(value || '').trim().slice(0, max);
}

function normalizePrefix(value) {
  return cleanString(value, 12).toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'ORG';
}

async function writeAudit(eventType, actorUid, details = {}) {
  const ref = db.ref('auditLogs').push();
  await ref.set({
    eventType,
    actorUid: actorUid || 'system',
    details,
    createdAt: ServerValue.TIMESTAMP
  });
  return ref.key;
}

async function syncPublicOrganization(organizationId) {
  const [userSnap, orgSnap] = await Promise.all([
    db.ref(`users/${organizationId}`).once('value'),
    db.ref(`organizations/${organizationId}`).once('value')
  ]);
  const user = userSnap.val() || {};
  const org = orgSnap.val() || {};
  const profile = Object.keys(user.profile || {}).length ? user.profile : (org.profile || {});
  const settings = Object.keys(user.settings || {}).length ? user.settings : (org.settings || {});
  const services = Object.keys(user.services || {}).length ? user.services : (org.services || {});
  const status = org.status || user.status || (user.role === 'approved' ? 'approved' : user.role) || 'pending';
  const enabled = status === 'approved' && settings.disabled !== true;

  if (!enabled) {
    await db.ref(`publicOrganizations/${organizationId}`).remove();
    return;
  }

  const publicServices = {};
  Object.entries(services).forEach(([id, service]) => {
    if (!service || service.status === 'inactive' || service.enabled === false) return;
    publicServices[id] = {
      id,
      name: cleanString(service.name || id),
      description: cleanString(service.description, 500),
      estimatedTime: Number(service.estimatedTime || 0),
      category: cleanString(service.category),
      onlineQueueEnabled: service.onlineQueueEnabled !== false,
      onlineBookingEnabled: service.onlineBookingEnabled !== false,
      scheduledServiceEnabled: !!service.scheduledServiceEnabled,
      schedule: service.schedule || null
    };
  });

  await db.ref(`publicOrganizations/${organizationId}`).set({
    meta: {
      id: organizationId,
      name: cleanString(profile.name || user.organizationName || user.name || user.email),
      email: cleanString(profile.email || user.email),
      phone: cleanString(profile.phone || profile.contactNumber || user.phone),
      status: 'approved',
      onlineQueueEnabled: settings.onlineQueueEnabled !== false,
      onlineBookingEnabled: settings.onlineBookingEnabled !== false,
      tokenPrefix: normalizePrefix(settings.tokenPrefix),
      updatedAt: ServerValue.TIMESTAMP
    },
    services: publicServices
  });
}

async function changeOrganizationStatus(context, data, status) {
  const auth = requireSuperadmin(context);
  const organizationId = cleanString(data && data.organizationId);
  if (!organizationId) fail('invalid-argument', 'organizationId is required.');
  if (!STATUSES.has(status)) fail('invalid-argument', 'Invalid organization status.');

  const now = ServerValue.TIMESTAMP;
  const updates = {
    [`users/${organizationId}/role`]: 'business_owner',
    [`users/${organizationId}/status`]: status,
    [`users/${organizationId}/organizationId`]: organizationId,
    [`users/${organizationId}/updatedAt`]: now,
    [`organizations/${organizationId}/status`]: status,
    [`organizations/${organizationId}/ownerUid`]: organizationId,
    [`organizations/${organizationId}/updatedAt`]: now
  };
  await db.ref().update(updates);
  await syncPublicOrganization(organizationId);
  await writeAudit(`organization_${status}`, auth.uid, {
    organizationId,
    reason: cleanString(data && data.reason, 500)
  });
  return { organizationId, status };
}

exports.approveOrganization = functions.https.onCall((data, context) =>
  changeOrganizationStatus(context, data, 'approved'));
exports.rejectOrganization = functions.https.onCall((data, context) =>
  changeOrganizationStatus(context, data, 'rejected'));
exports.suspendOrganization = functions.https.onCall((data, context) =>
  changeOrganizationStatus(context, data, 'suspended'));
exports.reactivateOrganization = functions.https.onCall((data, context) =>
  changeOrganizationStatus(context, data, 'approved'));
exports.setOrganizationPending = functions.https.onCall((data, context) =>
  changeOrganizationStatus(context, data, 'pending'));

// HTTP wrapper with CORS for direct fetch calls from the browser.
// Verifies the ID token from the Authorization header and calls the same logic.
exports.approveOrganizationHttp = functions.https.onRequest(async (req, res) => {
  // CORS
  const origin = req.get('origin') || '*';
  res.set('Access-Control-Allow-Origin', origin);
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).send('');

  try {
    if (req.method !== 'POST') return res.status(405).send({ error: 'Method not allowed' });
    const authHeader = (req.get('Authorization') || req.get('authorization') || '').toString();
    const match = authHeader.match(/^Bearer\s+(.*)$/i);
    if (!match) return res.status(401).send({ error: 'Missing Authorization Bearer token' });
    const idToken = match[1];
    const decoded = await admin.auth().verifyIdToken(idToken);
    const context = { auth: { uid: decoded.uid, token: decoded } };
    const data = req.body || {};
    const result = await changeOrganizationStatus(context, data, 'approved');
    return res.status(200).send(result);
  } catch (err) {
    console.error('approveOrganizationHttp error', err);
    const status = err && err.code === 'permission-denied' ? 403 : 400;
    return res.status(status).send({ error: err.message || String(err) });
  }
});

function makeCorsHandler(statusToSet) {
  return async (req, res) => {
    const origin = req.get('origin') || '*';
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).send('');
    try {
      if (req.method !== 'POST') return res.status(405).send({ error: 'Method not allowed' });
      const authHeader = (req.get('Authorization') || req.get('authorization') || '').toString();
      const match = authHeader.match(/^Bearer\s+(.*)$/i);
      if (!match) return res.status(401).send({ error: 'Missing Authorization Bearer token' });
      const idToken = match[1];
      const decoded = await admin.auth().verifyIdToken(idToken);
      const context = { auth: { uid: decoded.uid, token: decoded } };
      const data = req.body || {};
      const result = await changeOrganizationStatus(context, data, statusToSet);
      return res.status(200).send(result);
    } catch (err) {
      console.error('changeOrganizationStatusHttp error', err);
      const status = err && err.code === 'permission-denied' ? 403 : 400;
      return res.status(status).send({ error: err.message || String(err) });
    }
  };
}

exports.rejectOrganizationHttp = functions.https.onRequest(makeCorsHandler('rejected'));
exports.suspendOrganizationHttp = functions.https.onRequest(makeCorsHandler('suspended'));
exports.reactivateOrganizationHttp = functions.https.onRequest(makeCorsHandler('approved'));
exports.setOrganizationPendingHttp = functions.https.onRequest(makeCorsHandler('pending'));

exports.updateOrganizationConfig = functions.https.onCall(async (data, context) => {
  requireSuperadmin(context);
  const organizationId = cleanString(data && data.organizationId);
  if (!organizationId) fail('invalid-argument', 'organizationId is required.');
  const updates = {};
  if (data.profile) {
    const profile = {
      name: cleanString(data.profile.name),
      contactNumber: cleanString(data.profile.contactNumber),
      phone: cleanString(data.profile.contactNumber),
      address: cleanString(data.profile.address, 300),
      updatedAt: ServerValue.TIMESTAMP
    };
    updates[`users/${organizationId}/profile`] = profile;
    updates[`organizations/${organizationId}/profile`] = profile;
    updates[`users/${organizationId}/name`] = profile.name;
    updates[`users/${organizationId}/organizationName`] = profile.name;
  }
  if (data.tokenPrefix !== undefined) {
    const tokenPrefix = normalizePrefix(data.tokenPrefix);
    updates[`users/${organizationId}/settings/tokenPrefix`] = tokenPrefix;
    updates[`organizations/${organizationId}/settings/tokenPrefix`] = tokenPrefix;
  }
  await db.ref().update(updates);
  await syncPublicOrganization(organizationId);
  await writeAudit('organization_config_updated', context.auth.uid, { organizationId });
  return { organizationId };
});

exports.createKioskCredential = functions.https.onCall(async (data, context) => {
  const organizationId = cleanString(data && data.organizationId);
  const kioskId = cleanString(data && data.kioskId);
  const kioskName = cleanString(data && data.kioskName);
  const pin = cleanString(data && data.pin, 12);
  await requireOrganizationAccess(context, organizationId);
  if (!kioskId || !kioskName || !/^\d{4,8}$/.test(pin)) {
    fail('invalid-argument', 'kioskId, kioskName, and a 4-8 digit PIN are required.');
  }
  const pinHash = await bcrypt.hash(pin, 12);
  await db.ref().update({
    [`users/${organizationId}/kiosks/${kioskId}`]: {
      id: kioskId, name: kioskName, status: 'active', organizationId,
      createdAt: ServerValue.TIMESTAMP, updatedAt: ServerValue.TIMESTAMP
    },
    [`kioskCredentials/${kioskId}`]: {
      organizationId, kioskId, kioskName, pinHash, status: 'active',
      credentialVersion: 1, createdAt: ServerValue.TIMESTAMP, updatedAt: ServerValue.TIMESTAMP
    }
  });
  await writeAudit('kiosk_credential_created', context.auth.uid, { organizationId, kioskId });
  return { organizationId, kioskId, kioskName };
});

exports.resetKioskPin = functions.https.onCall(async (data, context) => {
  const organizationId = cleanString(data && data.organizationId);
  const kioskId = cleanString(data && data.kioskId);
  const pin = cleanString(data && data.pin, 12);
  await requireOrganizationAccess(context, organizationId);
  if (!kioskId || !/^\d{4,8}$/.test(pin)) fail('invalid-argument', 'A 4-8 digit PIN is required.');
  const snap = await db.ref(`kioskCredentials/${kioskId}`).once('value');
  const credential = snap.val();
  if (!credential || credential.organizationId !== organizationId) fail('not-found', 'Kiosk credential not found.');
  await db.ref(`kioskCredentials/${kioskId}`).update({
    pinHash: await bcrypt.hash(pin, 12),
    credentialVersion: Number(credential.credentialVersion || 0) + 1,
    updatedAt: ServerValue.TIMESTAMP
  });
  await writeAudit('kiosk_pin_reset', context.auth.uid, { organizationId, kioskId });
  return { organizationId, kioskId };
});

exports.verifyKioskPin = functions.https.onCall(async (data, context) => {
  const auth = requireAuth(context);
  const organizationId = cleanString(data && data.organizationId);
  const kioskId = cleanString(data && data.kioskId);
  const pin = cleanString(data && data.pin, 12);
  if (!organizationId || !kioskId || !/^\d{4,8}$/.test(pin)) fail('invalid-argument', 'Invalid kiosk credentials.');
  await requireOrganizationAccess(context, organizationId);
  const snap = await db.ref(`kioskCredentials/${kioskId}`).once('value');
  const credential = snap.val();
  if (!credential || credential.organizationId !== organizationId || credential.status !== 'active') {
    fail('permission-denied', 'Invalid kiosk credentials.');
  }
  if (!(await bcrypt.compare(pin, credential.pinHash))) fail('permission-denied', 'Invalid kiosk credentials.');
  const sessionId = db.ref('kioskSessions').push().key;
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  await db.ref(`kioskSessions/${sessionId}`).set({
    sessionId, organizationId, kioskId, verifiedBy: auth.uid,
    credentialVersion: credential.credentialVersion || 1,
    status: 'active', createdAt: ServerValue.TIMESTAMP, expiresAt
  });
  await db.ref(`kioskCredentials/${kioskId}/lastLoginAt`).set(ServerValue.TIMESTAMP);
  return { sessionId, organizationId, kioskId, kioskName: credential.kioskName || kioskId, expiresAt };
});

async function requireKioskSession(sessionId, organizationId) {
  const snap = await db.ref(`kioskSessions/${cleanString(sessionId)}`).once('value');
  const session = snap.val();
  if (!session || session.status !== 'active' || session.organizationId !== organizationId || Number(session.expiresAt) < Date.now()) {
    fail('permission-denied', 'Kiosk session is invalid or expired.');
  }
  return session;
}

exports.lookupCustomerByPhone = functions.https.onCall(async (data, context) => {
  requireAuth(context);
  const organizationId = cleanString(data && data.organizationId);
  await requireKioskSession(data && data.sessionId, organizationId);
  const phone = cleanString(data && data.phone, 30).replace(/[^0-9+]/g, '');
  if (!phone) fail('invalid-argument', 'Phone number is required.');
  const snap = await db.ref('customers').once('value');
  const match = Object.values(snap.val() || {}).find((customer) =>
    cleanString(customer && customer.phone, 30).replace(/[^0-9+]/g, '') === phone);
  if (!match) return null;
  return { uid: match.uid, name: cleanString(match.name), phone: cleanString(match.phone) };
});

async function allocateNumber(organizationId, prefix) {
  const ref = db.ref(`organizations/${organizationId}/systemCounters/tokenSequence`);
  const result = await ref.transaction((current) => Number(current || 0) + 1);
  if (!result.committed) fail('aborted', 'Could not allocate a token number.');
  const sequence = Number(result.snapshot.val());
  return `${normalizePrefix(prefix)}${String(sequence).padStart(4, '0')}`;
}

exports.allocateTokenNumber = functions.https.onCall(async (data, context) => {
  const organizationId = cleanString(data && data.organizationId);
  await requireOrganizationAccess(context, organizationId, true);
  return { tokenNumber: await allocateNumber(organizationId, data && data.prefix) };
});

async function createToken(context, data, forcedSource) {
  const auth = requireAuth(context);
  const organizationId = cleanString(data && data.organizationId);
  const serviceId = cleanString(data && data.serviceId);
  const source = forcedSource || cleanString(data && data.source).toLowerCase();
  if (!organizationId || !serviceId || !SOURCES.has(source)) fail('invalid-argument', 'Invalid token request.');

  if (source === 'kiosk') {
    await requireKioskSession(data.sessionId, organizationId);
  } else if (source === 'staff') {
    await requireOrganizationAccess(context, organizationId, true);
  } else {
    const profile = await getUserProfile(auth.uid);
    if (profile.role !== 'customer' || profile.status !== 'approved') fail('permission-denied', 'Customer account required.');
  }

  const [publicSnap, serviceSnap] = await Promise.all([
    db.ref(`publicOrganizations/${organizationId}/meta`).once('value'),
    db.ref(`publicOrganizations/${organizationId}/services/${serviceId}`).once('value')
  ]);
  const meta = publicSnap.val();
  const service = serviceSnap.val();
  if (!meta || meta.status !== 'approved' || !service) fail('failed-precondition', 'Organization or service is unavailable.');
  if (source === 'booking' && meta.onlineBookingEnabled === false) fail('failed-precondition', 'Online booking is disabled.');
  if (source === 'customer' && meta.onlineQueueEnabled === false) fail('failed-precondition', 'Online queue joining is disabled.');

  const tokenId = db.ref().push().key;
  const prefix = source === 'booking' ? `${meta.tokenPrefix || 'ORG'}OB` : meta.tokenPrefix;
  const tokenNumber = await allocateNumber(organizationId, prefix);
  const customerId = source === 'kiosk' ? cleanString(data.customerId) || null : auth.uid;
  const token = {
    tokenId,
    id: tokenId,
    tokenNumber,
    displayToken: tokenNumber,
    organizationId,
    organizationName: cleanString(meta.name),
    serviceId,
    serviceName: cleanString(service.name),
    customerId,
    customerUid: customerId,
    customerName: cleanString(data.customerName) || null,
    customerPhone: cleanString(data.customerPhone) || null,
    customerEmail: cleanString(data.customerEmail) || null,
    kioskId: source === 'kiosk' ? cleanString(data.kioskId) : null,
    source,
    status: 'waiting',
    scheduledFor: data.scheduledFor || null,
    bookingSlotKey: data.bookingSlotKey || null,
    bookingSlotStartMs: Number(data.bookingSlotStartMs || 0) || null,
    bookingSlotEndMs: Number(data.bookingSlotEndMs || 0) || null,
    bookingSlotPosition: Number(data.bookingSlotPosition || 0) || null,
    bookingSlotCapacity: Number(data.bookingSlotCapacity || 0) || null,
    livePosition: Number(data.bookingSlotPosition || 0) || null,
    position: Number(data.bookingSlotPosition || 0) || null,
    createdAt: ServerValue.TIMESTAMP,
    updatedAt: ServerValue.TIMESTAMP,
    timestamp: ServerValue.TIMESTAMP
  };
  const updates = {
    [`users/${organizationId}/queue/${serviceId}/${tokenId}`]: token,
    [`organizations/${organizationId}/queue/${serviceId}/${tokenId}`]: token
  };
  if (customerId) updates[`customerTokens/${customerId}/${organizationId}/${tokenId}`] = token;
  if (customerId) updates[`appuserTokens/${customerId}/${organizationId}/${tokenId}`] = token;
  if (source === 'kiosk') {
    const activityId = db.ref().push().key;
    updates[`organizations/${organizationId}/activity/${activityId}`] = {
      eventType: 'token_created', kioskId: cleanString(data.kioskId), tokenId,
      createdAt: ServerValue.TIMESTAMP
    };
  }
  await db.ref().update(updates);
  await writeAudit('queue_token_created', auth.uid, { organizationId, serviceId, tokenId, source });
  return token;
}

exports.createQueueToken = functions.https.onCall((data, context) => createToken(context, data));
exports.createOnlineBooking = functions.https.onCall((data, context) =>
  createToken(context, { ...data, source: 'booking' }, 'booking'));

exports.updateQueueStatus = functions.https.onCall(async (data, context) => {
  const organizationId = cleanString(data && data.organizationId);
  const serviceId = cleanString(data && data.serviceId);
  const tokenId = cleanString(data && data.tokenId);
  const status = cleanString(data && data.status).toLowerCase();
  const access = await requireOrganizationAccess(context, organizationId, true);
  if (!serviceId || !tokenId || !TOKEN_STATUSES.has(status)) fail('invalid-argument', 'Invalid queue status update.');
  if (access.profile.role === 'staff') {
    const staffSnap = await db.ref(`staff/${access.auth.uid}`).once('value');
    const staff = staffSnap.val() || {};
    const allowedServices = staff.allowedServices || {};
    if (!(Array.isArray(allowedServices) ? allowedServices.includes(serviceId) : allowedServices[serviceId] === true)) {
      fail('permission-denied', 'This service is not assigned to you.');
    }
  }
  const tokenRef = db.ref(`organizations/${organizationId}/queue/${serviceId}/${tokenId}`);
  let snap = await tokenRef.once('value');
  if (!snap.exists()) snap = await db.ref(`users/${organizationId}/queue/${serviceId}/${tokenId}`).once('value');
  const token = snap.val();
  if (!token) fail('not-found', 'Token not found.');
  const patch = {
    status,
    counterId: cleanString(data.counterId) || null,
    counterName: cleanString(data.counterName) || null,
    updatedAt: ServerValue.TIMESTAMP
  };
  const updates = {
    [`organizations/${organizationId}/queue/${serviceId}/${tokenId}`]: { ...token, ...patch },
    [`users/${organizationId}/queue/${serviceId}/${tokenId}`]: { ...token, ...patch }
  };
  const customerId = token.customerId || token.customerUid;
  if (customerId) {
    updates[`customerTokens/${customerId}/${organizationId}/${tokenId}`] = { ...token, ...patch };
    updates[`appuserTokens/${customerId}/${organizationId}/${tokenId}`] = { ...token, ...patch };
  }
  await db.ref().update(updates);
  await writeAudit('queue_status_updated', context.auth.uid, { organizationId, serviceId, tokenId, status });
  return { tokenId, status };
});

exports.clearOrganizationQueue = functions.https.onCall(async (data, context) => {
  const organizationId = cleanString(data && data.organizationId);
  await requireOrganizationAccess(context, organizationId);
  const [customerTokensSnap, appuserTokensSnap] = await Promise.all([
    db.ref('customerTokens').once('value'),
    db.ref('appuserTokens').once('value')
  ]);
  const updates = {
    [`organizations/${organizationId}/queue`]: null,
    [`users/${organizationId}/queue`]: null,
    [`users/${organizationId}/tokens`]: null
  };
  Object.keys(customerTokensSnap.val() || {}).forEach((uid) => {
    updates[`customerTokens/${uid}/${organizationId}`] = null;
  });
  Object.keys(appuserTokensSnap.val() || {}).forEach((uid) => {
    updates[`appuserTokens/${uid}/${organizationId}`] = null;
  });
  await db.ref().update(updates);
  await writeAudit('organization_queue_cleared', context.auth.uid, { organizationId });
  return { organizationId, cleared: true };
});



exports.createStaffUser = functions.https.onCall(async (data, context) => {
  const organizationId = cleanString(data && data.organizationId);
  const email = cleanString(data && data.email, 180).toLowerCase();
  const password = String((data && data.password) || '').trim();
  const name = cleanString(data && data.name, 120);
  const counterId = cleanString(data && data.counterId, 80) || null;
  const serviceId = cleanString(data && data.serviceId, 80) || null;
  await requireOrganizationAccess(context, organizationId);
  if (!organizationId || !email || !password || !name) {
    fail('invalid-argument', 'organizationId, name, email, and password are required.');
  }
  if (password.length < 6) fail('invalid-argument', 'Staff password must be at least 6 characters.');

  let userRecord;
  try {
    userRecord = await admin.auth().getUserByEmail(email);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
    userRecord = await admin.auth().createUser({ email, password, displayName: name });
  }

  await admin.auth().setCustomUserClaims(userRecord.uid, { role: 'staff', staff: true, organizationId });
  const allowedServices = serviceId ? { [serviceId]: true } : {};
  const staffProfile = {
    uid: userRecord.uid,
    name,
    email,
    role: 'staff',
    status: 'approved',
    organizationId,
    counterId,
    serviceId,
    allowedServices,
    createdAt: ServerValue.TIMESTAMP,
    updatedAt: ServerValue.TIMESTAMP
  };
  await db.ref().update({
    [`users/${userRecord.uid}`]: staffProfile,
    [`staff/${userRecord.uid}`]: staffProfile,
    [`organizations/${organizationId}/staff/${userRecord.uid}`]: staffProfile,
    [`users/${organizationId}/staff/${userRecord.uid}`]: staffProfile
  });
  await writeAudit('staff_user_created', context.auth.uid, { organizationId, staffUid: userRecord.uid, email });
  return { uid: userRecord.uid, email, name };
});

exports.writeAuditLog = functions.https.onCall(async (data, context) => {
  const auth = requireAuth(context);
  const eventType = cleanString(data && data.eventType);
  if (!eventType) fail('invalid-argument', 'eventType is required.');
  return { auditId: await writeAudit(eventType, auth.uid, data && data.details || {}) };
});

exports.sendBookingReminder = functions.https.onCall(async (_data, context) => {
  requireSuperadmin(context);
  fail('unimplemented', 'Configure an email/SMS provider before enabling reminders.');
});

exports.syncPublicOrganization = functions.database.ref('/users/{organizationId}/{section}')
  .onWrite(async (_change, context) => {
    if (!['profile', 'settings', 'services', 'status', 'role'].includes(context.params.section)) return null;
    return syncPublicOrganization(context.params.organizationId);
  });

exports.validateRoleModel = functions.https.onCall(async (data, context) => {
  requireSuperadmin(context);
  const role = cleanString(data && data.role);
  const status = cleanString(data && data.status);
  return { valid: ROLES.has(role) && STATUSES.has(status) };
});
