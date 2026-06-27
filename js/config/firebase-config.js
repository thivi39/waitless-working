// Firebase config provided by user
const firebaseConfig = {
  apiKey: "AIzaSyBXyHsyT1VkYd_OkW37sJYXDEplsfeBmjw",
  authDomain: "waitless-firebase.firebaseapp.com",
  databaseURL: "https://waitless-firebase-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "waitless-firebase",
  storageBucket: "waitless-firebase.firebasestorage.app",
  messagingSenderId: "778591271631",
  appId: "1:778591271631:web:04cb1f77ad02f48fdbd5ba",
  measurementId: "G-8DR5LW1ZMC"
};

if (typeof window !== 'undefined') {
  window.firebaseConfig = firebaseConfig;
}

if (typeof firebase !== 'undefined' && !firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

if (typeof window !== 'undefined' && typeof firebase !== 'undefined') {
  const params = new URLSearchParams(window.location.search);
  if (params.get('emulator') === '1') localStorage.setItem('waitlessUseEmulators', '1');
  if (params.get('emulator') === '0') localStorage.removeItem('waitlessUseEmulators');
  const useEmulators = localStorage.getItem('waitlessUseEmulators') === '1';
  if (useEmulators && !window.__waitlessEmulatorsConnected) {
    window.__waitlessEmulatorsConnected = true;
    try { firebase.auth?.().useEmulator('http://127.0.0.1:9099'); } catch (_) {}
    try { firebase.database?.().useEmulator('127.0.0.1', 9000); } catch (_) {}
    try { firebase.functions?.().useEmulator('127.0.0.1', 5001); } catch (_) {}
  }
}
