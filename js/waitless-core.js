(function () {
  'use strict';

  const W = window.Waitless = window.Waitless || {};
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  function initFirebase() {
    if (typeof firebase === 'undefined') throw new Error('Firebase SDK is not loaded.');
    if (!firebase.apps.length) firebase.initializeApp(window.firebaseConfig);
    return {
      auth: firebase.auth(),
      db: firebase.database(),
      functions: firebase.functions()
    };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>'"]/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[char]));
  }

  function toast(message, type = 'default') {
    let wrap = $('.toast');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast';
      document.body.appendChild(wrap);
    }
    const item = document.createElement('div');
    item.className = 'toast-item';
    item.textContent = message;
    if (type === 'error') item.style.background = '#991b1b';
    if (type === 'success') item.style.background = '#166534';
    wrap.appendChild(item);
    setTimeout(() => item.remove(), 4200);
  }

  function setText(selector, value, root = document) {
    const el = $(selector, root);
    if (el) el.textContent = value;
  }

  function formData(form) {
    const data = {};
    new FormData(form).forEach((value, key) => { data[key] = String(value).trim(); });
    return data;
  }

  function normalizeStatus(status) {
    return String(status || '').toLowerCase().replace(/\s+/g, '_');
  }

  function statusBadge(status) {
    const clean = normalizeStatus(status || 'unknown');
    const cls = clean === 'approved' || clean === 'completed' || clean === 'serving' ? 'success'
      : clean === 'pending' || clean === 'waiting' || clean === 'called' ? 'warning'
      : clean === 'rejected' || clean === 'suspended' || clean === 'cancelled' || clean === 'skipped' ? 'danger'
      : '';
    return `<span class="badge ${cls}">${escapeHtml(clean.replace(/_/g, ' '))}</span>`;
  }

  function relativeTime(value) {
    if (!value) return '-';
    const ms = Number(value);
    if (!Number.isFinite(ms)) return '-';
    return new Date(ms).toLocaleString();
  }

  function getRoleHome(profile, token) {
    if (token && token.superadmin === true) return '/admin/dashboard.html';
    const role = profile && profile.role;
    const status = normalizeStatus(profile && profile.status);
    if (role === 'business_owner' || role === 'approved') {
      if (status !== 'approved') return '/auth/pending-approval.html';
      return '/business/dashboard.html';
    }
    if (role === 'staff') return '/staff/counter.html';
    if (role === 'customer') return '/customer/index.html';
    return '/auth/login.html';
  }

  function authReady() {
    const { auth } = initFirebase();
    return new Promise((resolve) => auth.onAuthStateChanged(resolve));
  }

  async function getCurrentProfile() {
    const { auth, db } = initFirebase();
    const user = auth.currentUser || await authReady();
    if (!user) return { user: null, profile: null, token: null };
    const [profileSnap, token] = await Promise.all([
      db.ref(`users/${user.uid}`).once('value'),
      user.getIdTokenResult(true).then((result) => result.claims).catch(() => ({}))
    ]);
    return { user, profile: profileSnap.val() || null, token };
  }

  async function requireLogin(roles) {
    const session = await getCurrentProfile();
    if (!session.user) {
      location.href = '/auth/login.html';
      return null;
    }
    const roleList = Array.isArray(roles) ? roles : (roles ? [roles] : []);
    const isSuperadmin = session.token && session.token.superadmin === true;
    const role = session.profile && session.profile.role;
    if (roleList.length && !(roleList.includes(role) || (roleList.includes('superadmin') && isSuperadmin))) {
      location.href = getRoleHome(session.profile, session.token);
      return null;
    }
    return session;
  }

  async function signOut() {
    const { auth } = initFirebase();
    await auth.signOut();
    location.href = '/auth/login.html';
  }

  function bindLogout() {
    $$('[data-logout]').forEach((btn) => btn.addEventListener('click', signOut));
  }

  function bindTabs(root = document) {
    $$('[data-tab-target]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab-target');
        $$('[data-tab-target]', root).forEach((b) => b.classList.toggle('active', b === btn));
        $$('[data-tab-panel]', root).forEach((panel) => panel.classList.toggle('active', panel.getAttribute('data-tab-panel') === target));
      });
    });
  }

  async function callFunction(name, data) {
    const { functions } = initFirebase();
    const callable = functions.httpsCallable(name);
    const result = await callable(data || {});
    return result.data;
  }

  function tableRows(items, columns, emptyText = 'No records found.') {
    if (!items || !items.length) {
      return `<tr><td colspan="${columns.length}">${escapeHtml(emptyText)}</td></tr>`;
    }
    return items.map((item) => `<tr>${columns.map((column) => `<td>${typeof column.render === 'function' ? column.render(item) : escapeHtml(item[column.key])}</td>`).join('')}</tr>`).join('');
  }

  function uid() {
    return initFirebase().db.ref().push().key;
  }

  function safeOrgId(profile, user) {
    return (profile && (profile.organizationId || profile.uid)) || (user && user.uid);
  }

  W.$ = $;
  W.$$ = $$;
  W.initFirebase = initFirebase;
  W.escapeHtml = escapeHtml;
  W.toast = toast;
  W.setText = setText;
  W.formData = formData;
  W.statusBadge = statusBadge;
  W.relativeTime = relativeTime;
  W.getRoleHome = getRoleHome;
  W.getCurrentProfile = getCurrentProfile;
  W.requireLogin = requireLogin;
  W.signOut = signOut;
  W.bindLogout = bindLogout;
  W.bindTabs = bindTabs;
  W.callFunction = callFunction;
  W.tableRows = tableRows;
  W.uid = uid;
  W.safeOrgId = safeOrgId;
})();
