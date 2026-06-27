(function () {
  'use strict';
  const W = window.Waitless;
  const { $, $$ } = W;

  document.addEventListener('DOMContentLoaded', () => {
    W.bindLogout();
    W.bindTabs();
    const page = document.body.getAttribute('data-page');
    const map = {
      login: initLogin,
      pending: initPending,
      admin: initAdmin,
      business: initBusiness,
      customer: initCustomer,
      tracker: initTracker,
      staff: initStaff,
      kioskLogin: initKioskLogin,
      kioskInterface: initKioskInterface,
      display: initDisplay
    };
    if (map[page]) map[page]().catch((error) => W.toast(error.message || String(error), 'error'));
  });

  function showError(form, error) {
    const box = $('[data-form-error]', form) || $('[data-form-error]');
    if (box) {
      box.textContent = error.message || String(error);
      box.classList.remove('hidden');
    } else {
      W.toast(error.message || String(error), 'error');
    }
  }

  async function initLogin() {
    const { auth, db } = W.initFirebase();
    const loginForm = $('#loginForm');
    const businessForm = $('#businessRegisterForm');
    const customerForm = $('#customerRegisterForm');

    auth.onAuthStateChanged(async (user) => {
      if (!user) return;
      const profileSnap = await db.ref(`users/${user.uid}`).once('value');
      const token = await user.getIdTokenResult(true).then((r) => r.claims).catch(() => ({}));
      if (location.search.includes('stay=1')) return;
      location.href = W.getRoleHome(profileSnap.val(), token);
    });

    if (loginForm) loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      loginForm.classList.add('loading');
      try {
        const data = W.formData(loginForm);
        const cred = await auth.signInWithEmailAndPassword(data.email, data.password);
        const profileSnap = await db.ref(`users/${cred.user.uid}`).once('value');
        const token = await cred.user.getIdTokenResult(true).then((r) => r.claims).catch(() => ({}));
        location.href = W.getRoleHome(profileSnap.val(), token);
      } catch (error) {
        showError(loginForm, error);
      } finally {
        loginForm.classList.remove('loading');
      }
    });

    if (businessForm) businessForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      businessForm.classList.add('loading');
      try {
        const data = W.formData(businessForm);
        const cred = await auth.createUserWithEmailAndPassword(data.email, data.password);
        await cred.user.updateProfile({ displayName: data.ownerName });
        const uid = cred.user.uid;
        const profile = {
          uid,
          name: data.ownerName,
          email: data.email,
          role: 'business_owner',
          status: 'pending',
          organizationId: uid,
          organizationName: data.businessName,
          profile: {
            name: data.businessName,
            contactNumber: data.phone || '',
            email: data.email,
            address: data.address || ''
          },
          settings: {
            tokenPrefix: (data.prefix || data.businessName || 'ORG').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'ORG',
            onlineQueueEnabled: true,
            onlineBookingEnabled: true
          },
          createdAt: firebase.database.ServerValue.TIMESTAMP,
          updatedAt: firebase.database.ServerValue.TIMESTAMP
        };
        await db.ref().update({
          [`users/${uid}`]: profile,
          [`organizations/${uid}`]: {
            orgId: uid,
            ownerUid: uid,
            status: 'pending',
            profile: profile.profile,
            settings: profile.settings,
            createdAt: firebase.database.ServerValue.TIMESTAMP,
            updatedAt: firebase.database.ServerValue.TIMESTAMP
          }
        });
        location.href = '/auth/pending-approval.html';
      } catch (error) {
        showError(businessForm, error);
      } finally {
        businessForm.classList.remove('loading');
      }
    });

    if (customerForm) customerForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      customerForm.classList.add('loading');
      try {
        const data = W.formData(customerForm);
        const cred = await auth.createUserWithEmailAndPassword(data.email, data.password);
        await cred.user.updateProfile({ displayName: data.name });
        const uid = cred.user.uid;
        const now = firebase.database.ServerValue.TIMESTAMP;
        await db.ref().update({
          [`users/${uid}`]: { uid, name: data.name, email: data.email, phone: data.phone || '', role: 'customer', status: 'approved', createdAt: now, updatedAt: now },
          [`customers/${uid}`]: { uid, name: data.name, email: data.email, phone: data.phone || '', createdAt: now, updatedAt: now }
        });
        location.href = '/customer/index.html';
      } catch (error) {
        showError(customerForm, error);
      } finally {
        customerForm.classList.remove('loading');
      }
    });
  }

  async function initPending() {
    const session = await W.requireLogin();
    if (!session) return;
    const { db } = W.initFirebase();
    const orgId = W.safeOrgId(session.profile, session.user);
    db.ref(`users/${orgId}`).on('value', (snap) => {
      const profile = snap.val() || {};
      W.setText('#pendingStatus', String(profile.status || 'pending').toUpperCase());
      W.setText('#pendingBusiness', profile.organizationName || (profile.profile && profile.profile.name) || 'Your business');
      if (profile.status === 'approved') location.href = '/business/dashboard.html';
    });
  }

  async function initAdmin() {
    const session = await W.requireLogin('superadmin');
    if (!session) return;
    const { db } = W.initFirebase();
    W.setText('[data-user-name]', session.user.email || 'Superadmin');

    const render = async () => {
      const [usersSnap, orgSnap, auditSnap] = await Promise.all([
        db.ref('users').once('value'),
        db.ref('organizations').once('value'),
        db.ref('auditLogs').limitToLast(20).once('value')
      ]);
      const users = Object.values(usersSnap.val() || {});
      const orgs = Object.entries(orgSnap.val() || {}).map(([id, org]) => ({ id, ...org }));
      const audits = Object.values(auditSnap.val() || {}).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      W.setText('#statBusinesses', orgs.length);
      W.setText('#statPending', orgs.filter((o) => o.status === 'pending').length);
      W.setText('#statUsers', users.length);
      W.setText('#statApproved', orgs.filter((o) => o.status === 'approved').length);

      const pendingHtml = W.tableRows(orgs.filter((o) => o.status === 'pending'), [
        { render: (o) => W.escapeHtml((o.profile && o.profile.name) || o.organizationName || o.id) },
        { render: (o) => W.escapeHtml((o.profile && (o.profile.email || o.profile.contactNumber)) || '-') },
        { render: (o) => W.relativeTime(o.createdAt) },
        { render: (o) => `<button class="btn small success" data-admin-action="approveOrganization" data-org="${W.escapeHtml(o.id)}">Approve</button> <button class="btn small danger" data-admin-action="rejectOrganization" data-org="${W.escapeHtml(o.id)}">Reject</button>` }
      ], 'No pending organizations.');
      W.$$('#pendingRows').forEach((pendingRows) => { pendingRows.innerHTML = pendingHtml; });

      const orgRows = $('#organizationRows');
      if (orgRows) orgRows.innerHTML = W.tableRows(orgs, [
        { render: (o) => W.escapeHtml((o.profile && o.profile.name) || o.id) },
        { render: (o) => W.statusBadge(o.status) },
        { render: (o) => W.escapeHtml(o.ownerUid || '-') },
        { render: (o) => W.relativeTime(o.updatedAt || o.createdAt) },
        { render: (o) => `<div class="toolbar"><button class="btn small success" data-admin-action="approveOrganization" data-org="${W.escapeHtml(o.id)}">Approve</button><button class="btn small warning" data-admin-action="suspendOrganization" data-org="${W.escapeHtml(o.id)}">Suspend</button><button class="btn small secondary" data-admin-action="reactivateOrganization" data-org="${W.escapeHtml(o.id)}">Reactivate</button></div>` }
      ], 'No organizations found.');

      const userRows = $('#userRows');
      if (userRows) userRows.innerHTML = W.tableRows(users, [
        { render: (u) => W.escapeHtml(u.name || u.organizationName || '-') },
        { render: (u) => W.escapeHtml(u.email || '-') },
        { render: (u) => W.escapeHtml(u.role || '-') },
        { render: (u) => W.statusBadge(u.status || '-') },
        { render: (u) => W.escapeHtml(u.organizationId || '-') }
      ], 'No users found.');

      const auditRows = $('#auditRows');
      if (auditRows) auditRows.innerHTML = W.tableRows(audits, [
        { render: (a) => W.escapeHtml(a.eventType || '-') },
        { render: (a) => W.escapeHtml(a.actorUid || '-') },
        { render: (a) => W.relativeTime(a.createdAt) }
      ], 'No audit logs found.');
    };

    document.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-admin-action]');
      if (!btn) return;
      btn.disabled = true;
      try {
        const statusByAction = {
          approveOrganization: 'approved',
          rejectOrganization: 'rejected',
          suspendOrganization: 'suspended',
          reactivateOrganization: 'approved',
          setOrganizationPending: 'pending'
        };
        const status = statusByAction[btn.dataset.adminAction];
        const organizationId = btn.dataset.org;
        if (!status || !organizationId) throw new Error('Invalid organization action.');
        const auditId = db.ref('auditLogs').push().key;
        const now = firebase.database.ServerValue.TIMESTAMP;
        await db.ref().update({
          [`users/${organizationId}/role`]: 'business_owner',
          [`users/${organizationId}/status`]: status,
          [`users/${organizationId}/organizationId`]: organizationId,
          [`users/${organizationId}/updatedAt`]: now,
          [`organizations/${organizationId}/status`]: status,
          [`organizations/${organizationId}/ownerUid`]: organizationId,
          [`organizations/${organizationId}/updatedAt`]: now,
          [`auditLogs/${auditId}`]: {
            eventType: `organization_${status}`,
            actorUid: session.user.uid,
            details: { organizationId },
            createdAt: now
          }
        });
        W.toast('Organization updated.', 'success');
        await render();
      } catch (error) {
        W.toast(error.message || String(error), 'error');
      } finally {
        btn.disabled = false;
      }
    });

    await render();
  }

  async function initBusiness() {
    const session = await W.requireLogin(['business_owner', 'approved']);
    if (!session) return;
    const { db } = W.initFirebase();
    const orgId = W.safeOrgId(session.profile, session.user);
    if (session.profile && session.profile.status !== 'approved' && session.profile.role !== 'approved') {
      location.href = '/auth/pending-approval.html';
      return;
    }
    W.setText('[data-user-name]', session.profile.organizationName || (session.profile.profile && session.profile.profile.name) || session.user.email);

    const state = { org: {}, services: {}, counters: {}, queue: {} };
    const dayFields = [
      ['sun', 'Sunday'], ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'],
      ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday']
    ];

    function toggleField(name, label, description) {
      return `<label class="setting-toggle"><input type="checkbox" name="${name}"><span><strong>${label}</strong><small>${description}</small></span></label>`;
    }

    function buildSettingsForm() {
      const form = $('#settingsForm');
      if (!form || form.dataset.enhanced) return;
      form.className = 'settings-form';
      form.innerHTML = `
        <div class="settings-heading">
          <div><span class="badge">Organization</span><h2>Business settings</h2><p>Control your public profile, queue, kiosk, booking, and operating rules.</p></div>
          <button class="btn primary" type="submit">Save all settings</button>
        </div>

        <section class="settings-section">
          <div class="settings-section-title"><h3>Business profile</h3><p>Shown to customers and on public booking pages.</p></div>
          <div class="settings-grid">
            <label>Business name<input name="name" required></label>
            <label>Contact number<input name="contactNumber" type="tel"></label>
            <label class="settings-span-2">Address<input name="address"></label>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-title"><h3>Queue and tokens</h3><p>Configure token numbering and online access.</p></div>
          <div class="settings-grid">
            <label>Token prefix<input name="tokenPrefix" maxlength="8" placeholder="ORG"></label>
            <label>Token reset interval (minutes)<input name="tokenSequenceResetMinutes" type="number" min="0" step="1" placeholder="0 = disabled"></label>
            <label>Online queue<select name="onlineQueueEnabled"><option value="true">Enabled</option><option value="false">Disabled</option></select></label>
            <label>Online booking<select name="onlineBookingEnabled"><option value="true">Enabled</option><option value="false">Disabled</option></select></label>
          </div>
          <div class="settings-toggle-grid">
            ${toggleField('recallEnabled', 'Enable token recall', 'Allow counter operators to recall recently called tokens.')}
            ${toggleField('serviceCategoriesEnabled', 'Group services by category', 'Use service categories in kiosk and customer views.')}
            ${toggleField('scheduledServicesEnabled', 'Enable scheduled services', 'Allow services to be limited to configured days and times.')}
            ${toggleField('mobileAppBlocked', 'Block mobile app access', 'Prevent active customer app access for this organization.')}
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-title"><h3>Kiosk experience</h3><p>Choose the details collected before a kiosk token is generated.</p></div>
          <div class="settings-toggle-grid">
            ${toggleField('basicModeEnabled', 'Basic kiosk mode', 'Use a simple service-to-counter guidance flow.')}
            ${toggleField('customerDetailsEnabled', 'Collect customer details', 'Show a customer information step before token creation.')}
            ${toggleField('requireName', 'Require customer name', 'A name must be entered before a token can be created.')}
            ${toggleField('requirePhone', 'Require phone number', 'A phone number must be entered before a token can be created.')}
          </div>
          <div class="settings-grid settings-top-gap">
            <label>Kiosk auto-return (seconds)<input name="autoReturnSeconds" type="number" min="0" step="1" placeholder="0 = disabled"></label>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-title"><h3>Online booking slots</h3><p>Set the default booking slot duration and capacity.</p></div>
          <div class="settings-toggle-grid">
            ${toggleField('allowOnlineBooking', 'Allow booking through the app', 'Publish this business in the online booking directory.')}
            ${toggleField('onlineBookingSlotsEnabled', 'Enable time-slot booking', 'Customers choose an available scheduled time slot.')}
          </div>
          <div class="settings-grid settings-top-gap">
            <label>Slot duration (minutes)<input name="onlineBookingSlotDurationMinutes" type="number" min="5" step="1"></label>
            <label>Bookings per slot<input name="onlineBookingSlotCapacity" type="number" min="1" step="1"></label>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-title"><h3>Booking reminders</h3><p>Keep the legacy EmailJS reminder configuration used by the original project.</p></div>
          <div class="settings-toggle-grid">
            ${toggleField('bookingReminderEnabled', 'Enable reminder emails', 'Send reminders before a scheduled booking while reminder processing is active.')}
          </div>
          <div class="settings-grid settings-top-gap">
            <label>Reminder lead time (minutes)<input name="bookingReminderLeadMinutes" type="number" min="1" step="1"></label>
            <label>EmailJS public key<input name="bookingReminderEmailjsPublicKey" autocomplete="off"></label>
            <label>EmailJS service ID<input name="bookingReminderEmailjsServiceId" autocomplete="off"></label>
            <label>EmailJS template ID<input name="bookingReminderEmailjsTemplateId" autocomplete="off"></label>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-title"><h3>Open hours</h3><p>Configure when the organization accepts new tokens and bookings.</p></div>
          <div class="open-hours-grid">
            ${dayFields.map(([key, label]) => `<div class="open-hours-row" data-day="${key}"><label class="day-toggle"><input type="checkbox" name="openHours_${key}_enabled"><span>${label}</span></label><input type="time" name="openHours_${key}_open"><span>to</span><input type="time" name="openHours_${key}_close"></div>`).join('')}
          </div>
        </section>

        <div class="settings-footer"><span>Changes are saved for this organization only.</span><button class="btn primary" type="submit">Save all settings</button></div>
      `;
      form.dataset.enhanced = '1';
    }

    buildSettingsForm();

    function updateStats() {
      const services = Object.values(state.services || {});
      const counters = Object.values(state.counters || {});
      const tokens = Object.values(state.queue || {}).flatMap((group) => Object.values(group || {}));
      W.setText('#bizWaiting', tokens.filter((t) => t.status === 'waiting').length);
      W.setText('#bizServing', tokens.filter((t) => ['called', 'serving'].includes(t.status)).length);
      W.setText('#bizServices', services.length);
      W.setText('#bizCounters', counters.length);
    }

    function serviceOptions(selected) {
      return Object.entries(state.services || {}).map(([id, service]) => `<option value="${W.escapeHtml(id)}" ${selected === id ? 'selected' : ''}>${W.escapeHtml(service.name || id)}</option>`).join('');
    }

    function counterOptions(selected) {
      return Object.entries(state.counters || {}).map(([id, counter]) => `<option value="${W.escapeHtml(id)}" ${selected === id ? 'selected' : ''}>${W.escapeHtml(counter.name || id)}</option>`).join('');
    }

    function renderServices() {
      const rows = $('#serviceRows');
      if (!rows) return;
      const items = Object.entries(state.services || {}).map(([id, service]) => ({ id, ...service }));
      rows.innerHTML = W.tableRows(items, [
        { render: (s) => W.escapeHtml(s.name) },
        { render: (s) => `${Number(s.estimatedTime || 0)} min` },
        { render: (s) => W.statusBadge(s.status || 'active') },
        { render: (s) => `${s.onlineQueueEnabled !== false ? 'Queue on' : 'Queue off'} / ${s.onlineBookingEnabled !== false ? 'Booking on' : 'Booking off'}` },
        { render: (s) => `<button class="btn small danger" data-delete-service="${W.escapeHtml(s.id)}">Delete</button>` }
      ], 'No services yet.');
      const selects = $$('select[name="serviceId"]');
      selects.forEach((select) => { select.innerHTML = `<option value="">Select service</option>${serviceOptions(select.value)}`; });
    }

    function renderCounters() {
      const rows = $('#counterRows');
      if (!rows) return;
      const items = Object.entries(state.counters || {}).map(([id, counter]) => ({ id, ...counter }));
      rows.innerHTML = W.tableRows(items, [
        { render: (c) => W.escapeHtml(c.name) },
        { render: (c) => W.escapeHtml((state.services[c.serviceId] && state.services[c.serviceId].name) || c.serviceId || '-') },
        { render: (c) => W.statusBadge(c.status || 'active') },
        { render: (c) => W.escapeHtml(c.currentToken || '-') },
        { render: (c) => `<button class="btn small danger" data-delete-counter="${W.escapeHtml(c.id)}">Delete</button>` }
      ], 'No counters yet.');
      $$('select[name="counterId"]').forEach((select) => { select.innerHTML = `<option value="">Select counter</option>${counterOptions(select.value)}`; });
    }

    function renderStaff() {
      const rows = $('#staffRows');
      if (!rows) return;
      const staff = state.org.staff || {};
      const items = Object.entries(staff).map(([id, item]) => ({ id, ...item }));
      rows.innerHTML = W.tableRows(items, [
        { render: (s) => W.escapeHtml(s.name) },
        { render: (s) => W.escapeHtml(s.email) },
        { render: (s) => W.escapeHtml((state.counters[s.counterId] && state.counters[s.counterId].name) || s.counterId || '-') },
        { render: (s) => W.escapeHtml((state.services[s.serviceId] && state.services[s.serviceId].name) || s.serviceId || '-') },
        { render: (s) => W.statusBadge(s.status || 'approved') }
      ], 'No staff accounts yet.');
    }

    function renderKiosks() {
      const rows = $('#kioskRows');
      if (!rows) return;
      const kiosks = state.org.kiosks || {};
      const items = Object.entries(kiosks).map(([id, item]) => ({ id, ...item }));
      rows.innerHTML = W.tableRows(items, [
        { render: (k) => W.escapeHtml(k.name || k.kioskName || k.id) },
        { render: (k) => W.escapeHtml(k.id) },
        { render: (k) => W.statusBadge(k.status || 'active') },
        { render: (k) => W.relativeTime(k.updatedAt || k.createdAt) }
      ], 'No kiosk credentials yet.');
    }

    function allTokens() {
      return Object.values(state.queue || {}).flatMap((group) => Object.values(group || {})).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
    }

    function renderQueue() {
      const queueTargets = W.$$('#queueRows');
      if (!queueTargets.length) return;
      const items = allTokens();
      const html = W.tableRows(items, [
        { render: (t) => `<strong>${W.escapeHtml(t.displayToken || t.tokenNumber)}</strong>` },
        { render: (t) => W.escapeHtml(t.serviceName || (state.services[t.serviceId] && state.services[t.serviceId].name) || t.serviceId) },
        { render: (t) => W.escapeHtml(t.customerName || t.customerPhone || t.customerEmail || '-') },
        { render: (t) => W.statusBadge(t.status) },
        { render: (t) => W.relativeTime(t.createdAt) },
        { render: (t) => `<div class="toolbar"><button class="btn small primary" data-token-action="called" data-service="${W.escapeHtml(t.serviceId)}" data-token="${W.escapeHtml(t.tokenId || t.id)}">Call</button><button class="btn small success" data-token-action="serving" data-service="${W.escapeHtml(t.serviceId)}" data-token="${W.escapeHtml(t.tokenId || t.id)}">Serve</button><button class="btn small secondary" data-token-action="completed" data-service="${W.escapeHtml(t.serviceId)}" data-token="${W.escapeHtml(t.tokenId || t.id)}">Complete</button><button class="btn small warning" data-token-action="skipped" data-service="${W.escapeHtml(t.serviceId)}" data-token="${W.escapeHtml(t.tokenId || t.id)}">Skip</button></div>` }
      ], 'Queue is empty.');
      queueTargets.forEach((rows) => { rows.innerHTML = html; });
    }

    async function mirrorUpdate(path, value) {
      const updates = {};
      updates[`users/${orgId}/${path}`] = value;
      updates[`organizations/${orgId}/${path}`] = value;
      await db.ref().update(updates);
    }

    db.ref(`organizations/${orgId}`).on('value', (snap) => {
      state.org = snap.val() || {};
      state.services = state.org.services || {};
      state.counters = state.org.counters || {};
      state.queue = state.org.queue || {};
      updateStats(); renderServices(); renderCounters(); renderStaff(); renderKiosks(); renderQueue(); renderSettings();
    });

    function renderSettings() {
      const profile = state.org.profile || {};
      const settings = state.org.settings || {};
      const kiosk = settings.kioskCustomerDetails || {};
      const openHours = settings.openHours || {};
      W.setText('#businessNameView', profile.name || session.profile.organizationName || 'Business');
      const form = $('#settingsForm');
      if (form && !form.dataset.loaded) {
        form.name.value = profile.name || '';
        form.contactNumber.value = profile.contactNumber || profile.phone || '';
        form.address.value = profile.address || '';
        form.tokenPrefix.value = settings.tokenPrefix || 'ORG';
        form.onlineQueueEnabled.value = settings.onlineQueueEnabled === false ? 'false' : 'true';
        form.onlineBookingEnabled.value = settings.onlineBookingEnabled === false ? 'false' : 'true';
        form.tokenSequenceResetMinutes.value = Number(kiosk.tokenSequenceResetMinutes || 0);
        form.recallEnabled.checked = !!kiosk.recallEnabled;
        form.serviceCategoriesEnabled.checked = !!kiosk.serviceCategoriesEnabled;
        form.scheduledServicesEnabled.checked = !!kiosk.scheduledServicesEnabled;
        form.mobileAppBlocked.checked = !!kiosk.mobileAppBlocked;
        form.basicModeEnabled.checked = !!kiosk.basicModeEnabled;
        form.customerDetailsEnabled.checked = !!kiosk.enabled;
        form.requireName.checked = !!kiosk.requireName;
        form.requirePhone.checked = !!kiosk.requirePhone;
        form.autoReturnSeconds.value = Number(kiosk.autoReturnSeconds || 0);
        form.allowOnlineBooking.checked = kiosk.allowOnlineBooking !== undefined ? !!kiosk.allowOnlineBooking : settings.onlineBookingEnabled !== false;
        form.onlineBookingSlotsEnabled.checked = kiosk.onlineBookingSlotsEnabled !== undefined ? !!kiosk.onlineBookingSlotsEnabled : true;
        form.onlineBookingSlotDurationMinutes.value = Math.max(5, Number(kiosk.onlineBookingSlotDurationMinutes || 30));
        form.onlineBookingSlotCapacity.value = Math.max(1, Number(kiosk.onlineBookingSlotCapacity || 1));
        form.bookingReminderEnabled.checked = !!kiosk.bookingReminderEnabled;
        form.bookingReminderLeadMinutes.value = Math.max(1, Number(kiosk.bookingReminderLeadMinutes || 30));
        form.bookingReminderEmailjsPublicKey.value = kiosk.bookingReminderEmailjsPublicKey || '';
        form.bookingReminderEmailjsServiceId.value = kiosk.bookingReminderEmailjsServiceId || '';
        form.bookingReminderEmailjsTemplateId.value = kiosk.bookingReminderEmailjsTemplateId || '';
        dayFields.forEach(([key]) => {
          const hours = openHours[key] || { enabled: true, open: '09:00', close: '17:00' };
          form[`openHours_${key}_enabled`].checked = hours.enabled !== false;
          form[`openHours_${key}_open`].value = hours.open || '09:00';
          form[`openHours_${key}_close`].value = hours.close || '17:00';
        });
        form.dataset.loaded = '1';
      }
    }

    $('#serviceForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = W.formData(event.currentTarget);
      const id = W.uid();
      await mirrorUpdate(`services/${id}`, {
        id,
        name: data.name,
        description: data.description || '',
        estimatedTime: Number(data.estimatedTime || 10),
        status: data.status || 'active',
        onlineQueueEnabled: data.onlineQueueEnabled !== 'false',
        onlineBookingEnabled: data.onlineBookingEnabled !== 'false',
        createdAt: firebase.database.ServerValue.TIMESTAMP,
        updatedAt: firebase.database.ServerValue.TIMESTAMP
      });
      event.currentTarget.reset(); W.toast('Service added.', 'success');
    });

    $('#counterForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = W.formData(event.currentTarget);
      const id = W.uid();
      await mirrorUpdate(`counters/${id}`, { id, name: data.name, serviceId: data.serviceId, status: 'active', currentToken: '', createdAt: firebase.database.ServerValue.TIMESTAMP, updatedAt: firebase.database.ServerValue.TIMESTAMP });
      event.currentTarget.reset(); W.toast('Counter added.', 'success');
    });

    $('#staffForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = W.formData(event.currentTarget);
      try {
        await W.callFunction('createStaffUser', { organizationId: orgId, ...data });
        event.currentTarget.reset(); W.toast('Staff account created.', 'success');
      } catch (error) {
        W.toast(error.message || String(error), 'error');
      }
    });

    $('#kioskForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = W.formData(event.currentTarget);
      try {
        await W.callFunction('createKioskCredential', { organizationId: orgId, kioskId: data.kioskId, kioskName: data.kioskName, pin: data.pin });
        event.currentTarget.reset(); W.toast('Kiosk credential created.', 'success');
      } catch (error) {
        W.toast(error.message || String(error), 'error');
      }
    });

    $('#settingsForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = W.formData(form);
      const checked = (name) => !!form.elements[name]?.checked;
      const number = (name, fallback = 0, minimum = 0) => Math.max(minimum, Number(data[name] || fallback) || fallback);
      const profile = { name: data.name, contactNumber: data.contactNumber, phone: data.contactNumber, address: data.address, email: session.user.email, updatedAt: firebase.database.ServerValue.TIMESTAMP };
      const openHours = {};
      dayFields.forEach(([key]) => {
        openHours[key] = {
          enabled: checked(`openHours_${key}_enabled`),
          open: data[`openHours_${key}_open`] || '',
          close: data[`openHours_${key}_close`] || ''
        };
      });
      openHours.updatedAt = firebase.database.ServerValue.TIMESTAMP;
      openHours.updatedBy = session.user.uid;
      const customerDetailsEnabled = checked('customerDetailsEnabled') && !checked('basicModeEnabled');
      const kioskCustomerDetails = {
        enabled: customerDetailsEnabled,
        requireName: customerDetailsEnabled && checked('requireName'),
        requirePhone: customerDetailsEnabled && checked('requirePhone'),
        recallEnabled: checked('recallEnabled'),
        serviceCategoriesEnabled: checked('serviceCategoriesEnabled'),
        scheduledServicesEnabled: checked('scheduledServicesEnabled'),
        onlineBookingSlotsEnabled: checked('onlineBookingSlotsEnabled'),
        onlineBookingSlotDurationMinutes: number('onlineBookingSlotDurationMinutes', 30, 5),
        onlineBookingSlotCapacity: number('onlineBookingSlotCapacity', 1, 1),
        basicModeEnabled: checked('basicModeEnabled'),
        mobileAppBlocked: checked('mobileAppBlocked') && !checked('basicModeEnabled'),
        allowOnlineBooking: checked('allowOnlineBooking'),
        autoReturnSeconds: number('autoReturnSeconds'),
        tokenSequenceResetMinutes: number('tokenSequenceResetMinutes'),
        bookingReminderEnabled: checked('bookingReminderEnabled'),
        bookingReminderLeadMinutes: number('bookingReminderLeadMinutes', 30, 1),
        bookingReminderEmailjsPublicKey: data.bookingReminderEmailjsPublicKey || '',
        bookingReminderEmailjsServiceId: data.bookingReminderEmailjsServiceId || '',
        bookingReminderEmailjsTemplateId: data.bookingReminderEmailjsTemplateId || '',
        updatedAt: firebase.database.ServerValue.TIMESTAMP,
        updatedBy: session.user.uid
      };
      const settings = {
        ...(state.org.settings || {}),
        tokenPrefix: data.tokenPrefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'ORG',
        onlineQueueEnabled: data.onlineQueueEnabled === 'true',
        onlineBookingEnabled: data.onlineBookingEnabled === 'true',
        mobileAppBlocked: kioskCustomerDetails.mobileAppBlocked,
        kioskCustomerDetails,
        openHours,
        updatedAt: firebase.database.ServerValue.TIMESTAMP
      };
      await db.ref().update({ [`users/${orgId}/profile`]: profile, [`users/${orgId}/settings`]: settings, [`organizations/${orgId}/profile`]: profile, [`organizations/${orgId}/settings`]: settings, [`users/${orgId}/organizationName`]: profile.name });
      W.toast('All business settings saved.', 'success');
    });

    document.addEventListener('click', async (event) => {
      const delService = event.target.closest('[data-delete-service]');
      const delCounter = event.target.closest('[data-delete-counter]');
      const tokenBtn = event.target.closest('[data-token-action]');
      if (delService) {
        await mirrorUpdate(`services/${delService.dataset.deleteService}`, null); W.toast('Service deleted.', 'success');
      }
      if (delCounter) {
        await mirrorUpdate(`counters/${delCounter.dataset.deleteCounter}`, null); W.toast('Counter deleted.', 'success');
      }
      if (tokenBtn) {
        await W.callFunction('updateQueueStatus', { organizationId: orgId, serviceId: tokenBtn.dataset.service, tokenId: tokenBtn.dataset.token, status: tokenBtn.dataset.tokenAction });
        W.toast('Token updated.', 'success');
      }
    });
  }

  async function initCustomer() {
    const session = await W.requireLogin('customer');
    if (!session) return;
    const { db } = W.initFirebase();
    W.setText('[data-user-name]', session.profile && session.profile.name || session.user.email);
    const state = { orgs: {}, selectedOrg: null };

    function renderOrgs() {
      const wrap = $('#orgCards');
      if (!wrap) return;
      const items = Object.entries(state.orgs || {}).map(([id, org]) => ({ id, ...org }));
      if (!items.length) { wrap.innerHTML = '<div class="notice">No approved businesses are available yet.</div>'; return; }
      wrap.innerHTML = items.map((org) => `<article class="card public-card"><div><span class="badge success">Open</span><h3>${W.escapeHtml(org.meta && org.meta.name || org.id)}</h3><p>${W.escapeHtml(org.meta && (org.meta.phone || org.meta.email) || 'Real-time queue available')}</p></div><button class="btn primary" data-select-org="${W.escapeHtml(org.id)}">Join queue</button></article>`).join('');
    }

    function renderServices(orgId) {
      const org = state.orgs[orgId];
      const form = $('#joinQueueForm');
      if (!org || !form) return;
      state.selectedOrg = orgId;
      W.setText('#selectedBusinessName', org.meta && org.meta.name || orgId);
      const services = Object.entries(org.services || {}).filter(([, s]) => s.onlineQueueEnabled !== false);
      form.serviceId.innerHTML = services.map(([id, service]) => `<option value="${W.escapeHtml(id)}">${W.escapeHtml(service.name)} - ${Number(service.estimatedTime || 0)} min</option>`).join('');
      $('#joinPanel').classList.remove('hidden');
      $('#joinPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    db.ref('publicOrganizations').on('value', (snap) => { state.orgs = snap.val() || {}; renderOrgs(); });

    document.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-select-org]');
      if (btn) renderServices(btn.dataset.selectOrg);
    });

    $('#joinQueueForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = W.formData(event.currentTarget);
      if (!state.selectedOrg) return;
      try {
        const token = await W.callFunction('createQueueToken', {
          organizationId: state.selectedOrg,
          serviceId: data.serviceId,
          source: 'customer',
          customerName: session.profile.name || session.user.displayName || '',
          customerEmail: session.user.email || '',
          customerPhone: session.profile.phone || ''
        });
        sessionStorage.setItem('lastWaitlessToken', JSON.stringify(token));
        location.href = `/customer/track.html?org=${encodeURIComponent(state.selectedOrg)}&token=${encodeURIComponent(token.tokenId)}`;
      } catch (error) { W.toast(error.message || String(error), 'error'); }
    });
  }

  async function initTracker() {
    const session = await W.requireLogin('customer');
    if (!session) return;
    const { db } = W.initFirebase();
    const params = new URLSearchParams(location.search);
    const orgId = params.get('org');
    const tokenId = params.get('token');
    if (!orgId || !tokenId) {
      $('#trackContent').innerHTML = '<div class="notice error">Missing token information.</div>';
      return;
    }
    db.ref(`customerTokens/${session.user.uid}/${orgId}/${tokenId}`).on('value', async (snap) => {
      const token = snap.val();
      if (!token) { $('#trackContent').innerHTML = '<div class="notice error">Token not found.</div>'; return; }
      W.setText('#trackToken', token.displayToken || token.tokenNumber || '-');
      W.setText('#trackBusiness', token.organizationName || orgId);
      W.setText('#trackService', token.serviceName || token.serviceId);
      W.setText('#trackStatus', String(token.status || 'waiting').toUpperCase());
      const queueSnap = await db.ref(`organizations/${orgId}/queue/${token.serviceId}`).once('value');
      const waiting = Object.values(queueSnap.val() || {}).filter((t) => t.status === 'waiting').sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
      const pos = waiting.findIndex((t) => (t.tokenId || t.id) === tokenId) + 1;
      W.setText('#trackPosition', pos > 0 ? String(pos) : token.status === 'waiting' ? '-' : 'Called');
    });
  }

  async function initStaff() {
    const session = await W.requireLogin('staff');
    if (!session) return;
    const { db } = W.initFirebase();
    const orgId = session.profile.organizationId;
    const serviceId = session.profile.serviceId || Object.keys(session.profile.allowedServices || {})[0];
    const counterId = session.profile.counterId || '';
    W.setText('[data-user-name]', session.profile.name || session.user.email);
    W.setText('#staffService', serviceId || 'Assigned service');

    let queue = {};
    db.ref(`organizations/${orgId}/queue/${serviceId}`).on('value', (snap) => {
      queue = snap.val() || {};
      renderStaffQueue();
    });

    function renderStaffQueue() {
      const items = Object.values(queue).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
      const next = items.find((t) => t.status === 'waiting');
      W.setText('#nextToken', next ? (next.displayToken || next.tokenNumber) : 'No waiting tokens');
      $('#staffQueueRows').innerHTML = W.tableRows(items, [
        { render: (t) => `<strong>${W.escapeHtml(t.displayToken || t.tokenNumber)}</strong>` },
        { render: (t) => W.escapeHtml(t.customerName || t.customerPhone || '-') },
        { render: (t) => W.statusBadge(t.status) },
        { render: (t) => `<div class="toolbar"><button class="btn small primary" data-staff-status="called" data-token="${W.escapeHtml(t.tokenId || t.id)}">Call</button><button class="btn small success" data-staff-status="serving" data-token="${W.escapeHtml(t.tokenId || t.id)}">Serve</button><button class="btn small secondary" data-staff-status="completed" data-token="${W.escapeHtml(t.tokenId || t.id)}">Complete</button><button class="btn small warning" data-staff-status="skipped" data-token="${W.escapeHtml(t.tokenId || t.id)}">Skip</button></div>` }
      ], 'No tokens for this service.');
    }

    $('#callNextBtn')?.addEventListener('click', async () => {
      const next = Object.values(queue).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0)).find((t) => t.status === 'waiting');
      if (!next) return W.toast('No waiting token.', 'error');
      await W.callFunction('updateQueueStatus', { organizationId: orgId, serviceId, tokenId: next.tokenId || next.id, status: 'called', counterId });
    });

    document.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-staff-status]');
      if (!btn) return;
      await W.callFunction('updateQueueStatus', { organizationId: orgId, serviceId, tokenId: btn.dataset.token, status: btn.dataset.staffStatus, counterId });
      W.toast('Token updated.', 'success');
    });
  }

  async function initKioskLogin() {
    const session = await W.requireLogin(['business_owner', 'approved', 'staff']);
    if (!session) return;
    const orgId = W.safeOrgId(session.profile, session.user);
    $('#kioskLoginForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = W.formData(event.currentTarget);
      try {
        const response = await W.callFunction('verifyKioskPin', { organizationId: orgId, kioskId: data.kioskId, pin: data.pin });
        sessionStorage.setItem('waitlessKioskSession', JSON.stringify(response));
        location.href = '/kiosk/interface.html';
      } catch (error) { W.toast(error.message || String(error), 'error'); }
    });
  }

  async function initKioskInterface() {
    const session = await W.requireLogin(['business_owner', 'approved', 'staff']);
    if (!session) return;
    const kiosk = JSON.parse(sessionStorage.getItem('waitlessKioskSession') || 'null');
    if (!kiosk) { location.href = '/kiosk/login.html'; return; }
    const { db } = W.initFirebase();
    const state = { org: null };
    W.setText('#kioskName', kiosk.kioskName || kiosk.kioskId);
    db.ref(`publicOrganizations/${kiosk.organizationId}`).on('value', (snap) => {
      state.org = snap.val();
      renderKioskServices();
    });
    function renderKioskServices() {
      const wrap = $('#kioskServices');
      if (!state.org) { wrap.innerHTML = '<div class="notice error">Business is not public or approved.</div>'; return; }
      const services = Object.entries(state.org.services || {});
      wrap.innerHTML = services.map(([id, s]) => `<button class="service-button" data-kiosk-service="${W.escapeHtml(id)}"><span class="badge">${Number(s.estimatedTime || 0)} min</span><h3>${W.escapeHtml(s.name)}</h3><p>${W.escapeHtml(s.description || 'Tap to create a walk-in token.')}</p></button>`).join('');
    }
    document.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-kiosk-service]');
      if (!btn) return;
      const name = $('#walkinName').value.trim();
      const phone = $('#walkinPhone').value.trim();
      try {
        const token = await W.callFunction('createQueueToken', { organizationId: kiosk.organizationId, serviceId: btn.dataset.kioskService, source: 'kiosk', sessionId: kiosk.sessionId, kioskId: kiosk.kioskId, customerName: name, customerPhone: phone });
        $('#kioskResult').innerHTML = `<div class="panel"><span class="badge success">Token created</span><div class="display-token" style="color:#142033;font-size:5rem">${W.escapeHtml(token.displayToken || token.tokenNumber)}</div><p>${W.escapeHtml(token.serviceName || '')}</p></div>`;
        $('#walkinName').value = ''; $('#walkinPhone').value = '';
      } catch (error) { W.toast(error.message || String(error), 'error'); }
    });
  }

  async function initDisplay() {
    const { db } = W.initFirebase();
    const params = new URLSearchParams(location.search);
    let orgId = params.get('org');
    if (!orgId) {
      const publicSnap = await db.ref('publicOrganizations').limitToFirst(1).once('value');
      orgId = Object.keys(publicSnap.val() || {})[0];
    }
    if (!orgId) { $('#displayBoard').innerHTML = '<div class="display-card">No approved organization found.</div>'; return; }
    db.ref(`organizations/${orgId}`).on('value', (snap) => {
      const org = snap.val() || {};
      const tokens = Object.values(org.queue || {}).flatMap((group) => Object.values(group || {}));
      const active = tokens.filter((t) => ['called', 'serving'].includes(t.status)).sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      const waiting = tokens.filter((t) => t.status === 'waiting');
      const current = active[0];
      W.setText('#displayBusiness', (org.profile && org.profile.name) || 'Waitless Display');
      W.setText('#displayCurrentToken', current ? (current.displayToken || current.tokenNumber) : '---');
      W.setText('#displayCounter', current ? (current.counterName || current.counterId || 'Counter') : 'Waiting for next call');
      W.setText('#displayWaiting', waiting.length);
      const list = $('#calledList');
      list.innerHTML = active.slice(0, 6).map((t) => `<div class="display-card"><h3>${W.escapeHtml(t.displayToken || t.tokenNumber)}</h3><p>${W.escapeHtml(t.serviceName || t.serviceId)} · ${W.escapeHtml(t.counterName || t.counterId || '')}</p></div>`).join('') || '<div class="display-card">No active calls yet.</div>';
    });
  }
})();
