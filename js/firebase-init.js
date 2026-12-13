// Sambungan Firebase (dimuat sebagai ES module dari CDN rasmi Google)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getDatabase, ref, get, set, update, onValue, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const C = window.KUIZLIVE_CONFIG || {};
const role = document.body.getAttribute('data-role') || 'participant';

function banner(msg) {
  const show = () => {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:20000;background:#b91c1c;color:#fff;padding:12px 16px;font:600 14px sans-serif;text-align:center;';
    el.textContent = msg;
    document.body.appendChild(el);
  };
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
}

async function boot() {
  if (!C.firebase || !C.firebase.apiKey || String(C.firebase.apiKey).indexOf('ISI_') === 0) {
    const msg = '⚙️ Firebase belum dikonfigurasi. Isi fail js/config.js (lihat README.md).';
    banner(msg);
    throw new Error(msg);
  }
  const app = initializeApp(C.firebase);
  const auth = getAuth(app);
  const db = getDatabase(app);
  let offset = 0;
  onValue(ref(db, '.info/serverTimeOffset'), s => { offset = s.val() || 0; });

  const fb = {
    TS: serverTimestamp(),
    now: () => Date.now() + offset,
    user: () => {
      const u = auth.currentUser;
      return u ? { uid: u.uid, email: u.email || '', emailVerified: !!u.emailVerified, isAnonymous: !!u.isAnonymous } : null;
    },
    get: p => get(ref(db, p)).then(s => (s.exists() ? s.val() : null)),
    set: (p, v) => set(ref(db, p), v),
    update: patch => update(ref(db), patch),
    remove: p => set(ref(db, p), null),
    txn: (p, fn) => runTransaction(ref(db, p), fn).then(r => ({ committed: r.committed, value: r.snapshot.val() })),
    on: (p, cb, err) => onValue(ref(db, p), s => cb(s.exists() ? s.val() : null), e => { if (err) err(e); })
  };

  // Tunggu status log masuk awal
  let user = await new Promise(res => { const un = onAuthStateChanged(auth, u => { un(); res(u); }); });
  if (role !== 'admin' && !user) {
    await signInAnonymously(auth);   // peserta: tanpa log masuk (akaun tanpa nama)
    user = auth.currentUser;
  }

  window.KL = {
    signInGoogle: async () => {
      const p = new GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account', hd: String(C.allowedDomain || '').replace('@', '') });
      try { await signInWithPopup(auth, p); }
      catch (e) {
        if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) await signInWithRedirect(auth, p);
        else throw e;
      }
    },
    signOut: () => signOut(auth)
  };
  return window.createKuizApi(fb, C, role);
}

boot().then(api => window.__klResolve(api)).catch(err => {
  console.error('[KuizLive] boot', err);
  if (!/belum dikonfigurasi/.test(String(err && err.message))) banner('Tidak dapat menyambung ke Firebase: ' + (err && err.message ? err.message : err));
  window.__klReject(err);
});
