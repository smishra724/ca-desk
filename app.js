import { firebaseConfig } from './firebase-config.js';
import { PORTALS, portalByKey } from './portals.js';
import { extractFromFile, extractText, toISO, STATE_CODES } from './extract.js';
import { dueItems, fmtDate, regsOf, activeRegs, filingFor, isItrOnly, codeOf, flagOn, dispName, subName, setCustomComps, setBooksDay, booksDay } from './compliance.js';
import { initTasks } from './tasks.js';
import { initSend } from './send.js';
import { initPayslips } from './payslips.js';
import { initPayments, isPayKey } from './payments.js';
import { initTaskFiles } from './taskfiles.js';
import { initGstr1 } from './gstr1.js';
import { initDirectors, COMPANYISH } from './directors.js';
import { initBooks } from './books.js';
import { initBooksStatus } from './booksstatus.js';
import { updateExtension, newer, canUpdate, linkedFolder, permission } from './extupdate.js';
import { initDsc } from './dsc.js';
import { initDriveImport } from './drive-import.js';
import { initGstDesk } from './gstdesk.js';

// Local mode (no login, data in this browser) until firebase-config.js has real keys.
const LOCAL = !firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('PASTE');
const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
const M = LOCAL ? await import('./local-db.js')
  : Object.assign({}, ...(await Promise.all(['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(f => import(FB + f)))));
const {
  initializeApp, getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  createUserWithEmailAndPassword, sendPasswordResetEmail,
  getFirestore, getDoc, deleteDoc, where, serverTimestamp, arrayUnion
} = M;

/* ================= firms (multi-firm) =================
   SM Consultancy's data stays where it always was (clients, tasks, meta at the top). Every other CA firm gets its own
   space under firms/{firmId}/…; its users carry firmId. All reads/writes go through these wrappers, so the rest of the
   app does not need to know which firm is signed in. */
let FID = '';
const TENANT = new Set(['clients', 'tasks', 'meta']);
const pre = segs => FID && TENANT.has(segs[0]) ? ['firms', FID, ...segs] : segs;
const doc = (base, ...s) => (s.length && typeof s[0] === 'string' && !base?.path) ? M.doc(base, ...pre(s)) : M.doc(base, ...s);
const collection = (base, ...s) => (!base?.path) ? M.collection(base, ...pre(s)) : M.collection(base, ...s);
// collection-group reads (filings, logins): a firm sees only its own (those rows carry firmId)
const HOSTGROUP = new WeakSet();
// another firm: read each of its clients' sub-collection instead (no extra Firebase index needed)
const collectionGroup = (d, name) => { if (FID) return { __fanout: name }; const q = M.collectionGroup(d, name); try { HOSTGROUP.add(q); } catch { /* local mode */ } return q; };
const query = (q, ...f) => { const r = M.query(q, ...f); try { if (HOSTGROUP.has(q)) HOSTGROUP.add(r); } catch { /* local mode */ } return r; };
// the host firm's collection-group reads leave out other firms' rows
const getDocs = async q => {
  if (q && q.__fanout) {
    const ids = (await M.getDocs(collection(db, 'clients'))).docs.map(d => d.id), docs = [];
    for (let i = 0; i < ids.length; i += 20) (await Promise.all(ids.slice(i, i + 20).map(id => M.getDocs(collection(db, 'clients', id, q.__fanout))))).forEach(s => docs.push(...s.docs));
    return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn) };
  }
  const s = await M.getDocs(q); let tagged = false; try { tagged = HOSTGROUP.has(q); } catch { /* local mode */ }
  if (!tagged) return s; const docs = s.docs.filter(d => !d.ref.path.startsWith('firms/'));
  return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn) }; };
const stamp = (path, data) => FID && /\/(credentials|filings)(\/|$)/.test(path || '') && data && typeof data === 'object' ? { ...data, firmId: FID } : data;
const setDoc = (ref, data, o) => o ? M.setDoc(ref, stamp(ref.path, data), o) : M.setDoc(ref, stamp(ref.path, data));
const addDoc = (ref, data) => M.addDoc(ref, stamp(ref.path, data));
const updateDoc = (ref, ...a) => M.updateDoc(ref, ...a);
const writeBatch = d => { const b = M.writeBatch(d); const set = b.set.bind(b); b.set = (ref, data, o) => o ? set(ref, stamp(ref.path, data), o) : set(ref, stamp(ref.path, data)); return b; };

/* ================= setup ================= */
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);
let secApp; // second app instance so creating a login doesn't sign the CA out
const secAuth = () => getAuth(secApp ||= initializeApp(firebaseConfig, 'secondary'));

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayISO = () => new Date().toISOString().slice(0, 10);
const isoToDisp = s => s ? s.split('-').reverse().join('-') : '';

const CONSTS = ['Proprietorship', 'Individual', 'HUF', 'Partnership Firm', 'LLP', 'Private Ltd', 'Public Ltd', 'OPC', 'Trust', 'Society', 'AOP/BOI'];
const DOC_CATS = ['GST Certificate', 'PAN Card', 'TAN Allotment', 'Aadhaar', 'Certificate of Incorporation', 'LLP Incorporation',
  'Partnership Deed / LLP Agreement', 'MOA / AOA', 'GST Return', 'ITR / Acknowledgement', 'Audit Report', 'Financial Statements',
  'TDS Return', 'ROC Filing', 'Other'];
const FIELDS = [
  ['code', 'Client code'], ['name', 'Legal name'], ['tradeName', 'Trade name'], ['constitution', 'Constitution', 'select', CONSTS],
  ['pan', 'PAN'], ['gstin', 'GSTIN'], ['tan', 'TAN'], ['cin', 'CIN / LLPIN'],
  ['doi', 'Date of birth / incorporation', 'date'], ['gstRegDate', 'GST registration date', 'date'],
  ['aadhaar', 'Aadhaar (proprietor)'], ['email', 'Email'], ['mobile', 'Mobile'],
  ['address', 'Address', 'textarea'], ['state', 'State'], ['pincode', 'PIN code'],
  ['gstFreq', 'GST filing', 'select', ['Monthly', 'QRMP', 'Composition', 'Not registered']],
  ['tds', 'TDS / TCS applicable', 'bool'], ['epf', 'EPF applicable', 'bool'], ['esic', 'ESIC applicable', 'bool'], ['pt', 'Professional tax (PT)', 'bool'], ['lwf', 'Labour welfare fund (LWF)', 'bool'],
  ['audit', 'Tax audit applicable', 'bool'], ['advTax', 'Advance tax applicable', 'bool'],
  ['people', 'Partners / directors (name, DIN)', 'textarea'], ['notes', 'Notes', 'textarea'],
];
// Which master fields apply to each constitution, and what they are called there.
// Fields not listed in `hide` are shown; `name` overrides the label.
const CONS_FORM = {
  'Individual': { hide: ['cin', 'people', 'tan'], name: { doi: 'Date of birth', aadhaar: 'Aadhaar' } },
  'Proprietorship': { hide: ['cin', 'people'], name: { doi: 'Date of birth (proprietor)', aadhaar: 'Aadhaar (proprietor)', name: 'Legal name (proprietor)' } },
  'HUF': { hide: ['cin'], name: { doi: 'Date of creation', aadhaar: 'Aadhaar (Karta)', people: 'Karta & coparceners' } },
  'Partnership Firm': { hide: ['cin', 'aadhaar'], name: { doi: 'Date of partnership deed', people: 'Partners (name, PAN, share %)' } },
  'LLP': { hide: ['aadhaar', 'people'], name: { cin: 'LLPIN', doi: 'Date of incorporation', people: 'Designated partners (name, DPIN)' } },
  'Private Ltd': { hide: ['aadhaar', 'people'], name: { cin: 'CIN', doi: 'Date of incorporation', people: 'Directors (name, DIN)' } },
  'Public Ltd': { hide: ['aadhaar', 'people'], name: { cin: 'CIN', doi: 'Date of incorporation', people: 'Directors (name, DIN)' } },
  'OPC': { hide: ['aadhaar', 'people'], name: { cin: 'CIN', doi: 'Date of incorporation', people: 'Director & nominee (name, DIN)' } },
  'Trust': { hide: ['aadhaar'], name: { cin: 'Registration no.', doi: 'Date of registration', people: 'Trustees' } },
  'Society': { hide: ['aadhaar'], name: { cin: 'Registration no.', doi: 'Date of registration', people: 'Governing body members' } },
  'AOP/BOI': { hide: ['aadhaar', 'cin'], name: { doi: 'Date of formation', people: 'Members' } },
};
const formFields = cons => {
  const r = CONS_FORM[cons]; if (!r) return FIELDS;
  return FIELDS.filter(f => !r.hide.includes(f[0])).map(f => r.name[f[0]] ? [f[0], r.name[f[0]], ...f.slice(2)] : f);
};
const label = k => (FIELDS.find(f => f[0] === k) || [k, k])[1];
const UPPER = new Set(['pan', 'gstin', 'tan', 'cin']);
// GST details live in the client's registrations list (one entry per GSTIN), not in the master form
const GST_KEYS = new Set(['gstin', 'gstRegDate', 'gstFreq']);
const GST_PORTALS = new Set(['gst', 'ewb', 'einv']);
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const stateOf = g => STATE_CODES[(g || '').slice(0, 2)] || '';
const regLabel = r => r ? `${r.state || stateOf(r.gstin) || 'GSTIN'} · ${r.gstin}` : '';
const newRegId = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
// fields stored on the client so lists/search work without opening each record
const regMirror = regs => {
  const act = regs.filter(r => r.gstin && r.status !== 'Cancelled');
  return { gstRegs: regs, gstins: regs.map(r => r.gstin).filter(Boolean), gstin: (act[0] || regs[0])?.gstin || '' };
};
function mergeReg(regs, r) {
  const i = regs.findIndex(x => x.gstin === r.gstin);
  if (i < 0) return [...regs, { id: newRegId(), status: 'Active', gstFreq: 'Monthly', ...r }];
  const out = [...regs]; const cur = out[i];
  for (const [k, v] of Object.entries(r)) if (v && !cur[k]) cur[k] = v; // fill blanks only
  return out;
}

const S = {
  setup: true, firm: '', profile: null, clients: [], view: 'dashboard', cid: null, client: null, tab: 'master',
  creds: [], docs: [], filings: {}, allFilings: {}, search: '', reveal: new Set(), pending: null, importRows: null,
  dashDays: 45,
};
const isAdmin = () => S.profile?.role === 'admin';
const extOn = () => document.documentElement.dataset.capmExt === '1';

function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}
function modal(html) { $('#modalBox').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBox').innerHTML = ''; S.pending = null; }
function busy(on, msg = 'Working…') { const b = $('#busy'); b.textContent = msg; b.classList.toggle('show', on); }
async function guard(fn, okMsg) {
  try { busy(true); await fn(); if (okMsg) toast(okMsg); }
  catch (e) { console.error(e); toast(niceErr(e), 6000); }
  finally { busy(false); }
}
function niceErr(e) {
  const c = e?.code || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found')) return 'Email or password is incorrect.';
  if (c.includes('email-already-in-use')) return 'This email already has a login. Use another email, or restore access from the list below.';
  if (c.includes('invalid-email')) return 'That email address is not complete — check it (for example name@gmail.com).';
  if (c.includes('weak-password')) return 'Password must be at least 6 characters.';
  if (c.includes('permission-denied')) return 'You do not have permission for this.';
  if (c.includes('too-many-requests')) return 'Too many attempts. Wait a few minutes and try again.';
  return e?.message || String(e);
}

/* ================= auth & boot ================= */
let settingUp = false;
onAuthStateChanged(auth, async u => { if (!settingUp) await boot(u); });

// check the linked extension folder; update silently when Chrome already allows editing it
async function extAutoUpdate() {
  return; // the old separate CA Desk Helper is no longer updated: CA Desk Suite (GST Desk) is kept up to date by GD.autoUpdate
  try {
    const h = await linkedFolder(); S.extLinked = !!h;
    if (!h) return;
    S.extAuto = await permission(h, false) === 'granted';
    const v = extVer();
    if (S.extAuto && v && newer(EXT_VER, v) && !newer('1.5.0', v) && !sessionStorage.extTried) {
      sessionStorage.extTried = '1';
      await updateExtension({});
      toast(`CA Desk Helper updated to v${EXT_VER}`, 4000); setTimeout(() => location.reload(), 2500);
    }
  } catch { /* stays manual */ }
}
// compliances / work added on the Compliances page (meta/comps)
async function loadCustomComps() {
  try { const d = await getDoc(doc(db, 'meta', 'comps')); S.customComps = d.exists() ? d.data().items || [] : []; } catch { S.customComps = []; }
  setCustomComps(S.customComps);
}
async function saveCustomComps(items) {
  S.customComps = items; setCustomComps(items);
  await setDoc(doc(db, 'meta', 'comps'), { items, updatedAt: serverTimestamp() });
}
async function boot(u) {
  FID = '';
  try {
    const s = await getDoc(doc(db, 'meta', 'setup'));
    S.setup = s.exists(); S.firm = s.exists() ? s.data().firmName || '' : ''; S.trackFrom = s.exists() ? s.data().trackFrom || '' : ''; setBooksDay(s.exists() ? s.data().booksDay : 10);
  } catch { S.setup = true; }
  document.title = S.firm ? `${S.firm} · CA Desk` : 'CA Desk';
  if (!u) { S.profile = null; return renderLogin(); }
  let p = await getDoc(doc(db, 'users', u.uid)).catch(() => null);
  if (!p?.exists() && u.email && !LOCAL) {   // first sign-in of someone you gave access to by email (another firm's CA, or staff)
    const inv = await getDoc(doc(db, 'invites', u.email.toLowerCase())).catch(() => null);
    if (inv?.exists()) {
      const x = inv.data();
      await setDoc(doc(db, 'users', u.uid), { role: x.role || 'admin', ...(x.firmId ? { firmId: x.firmId } : {}), name: x.name || u.displayName || '', email: u.email, createdAt: serverTimestamp() }).catch(e => console.warn('invite', e));
      p = await getDoc(doc(db, 'users', u.uid)).catch(() => null);
    }
  }
  const role = p?.exists() ? p.data().role : null;
  if (role !== 'admin' && role !== 'client') return renderNoAccess(u);
  S.profile = { uid: u.uid, email: u.email, ...p.data() };
  FID = S.profile.firmId || '';
  if (FID) {   // another firm: its name and settings live in its own space
    const f = await getDoc(M.doc(db, 'firms', FID)).catch(() => null);
    const ms = await getDoc(doc(db, 'meta', 'setup')).catch(() => null);
    S.firm = ms?.exists() && ms.data().firmName || (f?.exists() ? f.data().name : '') || 'CA Desk';
    S.trackFrom = ms?.exists() ? ms.data().trackFrom || '' : ''; setBooksDay(ms?.exists() ? ms.data().booksDay : 10);
    if (!ms?.exists() && isAdmin()) await setDoc(doc(db, 'meta', 'setup'), { firmName: S.firm, createdAt: serverTimestamp() }).catch(() => {});
    document.title = `${S.firm} · CA Desk`;
  }
  if (isAdmin()) {
    if (!S.trackFrom) { S.trackFrom = todayISO(); updateDoc(doc(db, 'meta', 'setup'), { trackFrom: S.trackFrom }).catch(() => {}); }
    await loadCustomComps(); await loadClients(); await loadAllFilings(); await T.load(); loadGstLoginFlags(); S.view = 'dashboard'; if (isAdmin()) GD.fromHash(); autoTasks(); setTimeout(extAutoUpdate, 3000); setTimeout(() => GD.autoUpdate(), 5000); setTimeout(() => GD.sync(), 4000); setTimeout(() => GD.checkDup(), 2500);
  }
  else { await openClient(S.profile.clientId, 'master'); await T.loadForClient(S.profile.clientId).catch(() => {}); }
  render();
}

function renderLogin() {
  $('#app').innerHTML = `
  <div class="auth-wrap"><div class="auth card">
    <div class="logo">₹</div>
    <h1>${esc(S.firm || 'CA Desk')}</h1>
    <p class="muted">Client compliance portal</p>
    <form data-form="login">
      <label>Email<input name="email" type="email" required autocomplete="username"></label>
      <label>Password<input name="pw" type="password" required autocomplete="current-password"></label>
      <button class="primary wide">Sign in</button>
    </form>
    <button class="wide gbtn" data-act="googleLogin"><svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg> Sign in with Google</button>
    <button class="link" data-act="forgot">Forgot password?</button>
    ${S.setup ? '' : `
    <hr><h3>First-time setup</h3>
    <p class="muted small">No firm is set up yet. Create the CA (owner) login. This can be done only once.</p>
    <form data-form="setup">
      <label>Firm name<input name="firm" required placeholder="e.g. Mishra & Associates"></label>
      <label>Your name<input name="name" required></label>
      <label>Email<input name="email" type="email" required></label>
      <label>Password<input name="pw" type="password" minlength="8" required></label>
      <button class="primary wide">Create owner login</button>
    </form>`}
  </div></div>`;
}
function renderNoAccess(u) {
  $('#app').innerHTML = `<div class="auth-wrap"><div class="auth card"><h1>No access</h1>
  <p>${esc(u.email)} is signed in but has no access to this portal. Contact your CA.</p>
  <button class="primary wide" data-act="logout">Sign out</button></div></div>`;
}

/* ================= data loading ================= */
async function loadClients() {
  const snap = await getDocs(collection(db, 'clients'));
  const all = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => dispName(a).localeCompare(dispName(b)));
  // ex-clients are kept with all their data but left out of the calendar, tasks, dashboard and lists
  S.clients = all.filter(c => !c.exClient); S.exClients = all.filter(c => c.exClient);
}
async function loadGstLoginFlags() {
  try {
    const snap = await getDocs(collectionGroup(db, 'credentials'));
    const has = new Set(); S.credIdx = [];
    snap.forEach(d => { const x = d.data(), cid = d.ref.parent.parent.id; if (x.portal === 'gst') has.add(cid); if (x.username) S.credIdx.push({ cid, portal: x.portal, label: x.label || '', username: x.username }); });
    for (const c of S.clients) c._hasGstLogin = has.has(c.id);
  } catch {}
}
async function loadAllFilings() {
  S.allFilings = {};
  try {
    const snap = await getDocs(collectionGroup(db, 'filings'));
    snap.forEach(d => { S.allFilings[`${d.ref.parent.parent.id}|${d.id}`] = d.data(); });
  } catch (e) { console.warn('filings', e); }
}
async function openClient(cid, tab) {
  S.cid = cid; if (tab) S.tab = tab; S.reveal = new Set();
  const [c, cr, dc, fl] = await Promise.all([
    getDoc(doc(db, 'clients', cid)),
    getDocs(collection(db, 'clients', cid, 'credentials')),
    getDocs(collection(db, 'clients', cid, 'docs')),
    getDocs(collection(db, 'clients', cid, 'filings')),
  ]);
  S.client = c.exists() ? { id: c.id, ...c.data() } : { id: cid };
  S.creds = cr.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => PORTALS.findIndex(p => p.key === a.portal) - PORTALS.findIndex(p => p.key === b.portal) || (a.gstin || '').localeCompare(b.gstin || ''));
  S.docs = dc.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.uploadedAt?.seconds || 0) - (a.uploadedAt?.seconds || 0));
  S.filings = {}; fl.forEach(d => S.filings[d.id] = d.data());
  S.view = 'client';
}

/* ================= rendering ================= */
const NAV_ICON = {
  dashboard: '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 4v4h6V4z"/>',
  payroll: '<rect x="3.5" y="6" width="17" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9v6M17.5 9v6"/>',
  bstat: '<path d="M4 5h7a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4zM20 5h-7a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h7z"/><path d="M15 11l1.5 1.5L19 10"/>',
  due: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
  clients: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2.2.6 3.5 2.7 3.5 6"/>',
  comps: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13l2 2 4-4"/>',
  books: '<path d="M4 5a2 2 0 0 1 2-2h12v15H6a2 2 0 0 0-2 2z"/><path d="M4 20a2 2 0 0 0 2 1h12v-3M8 7h6M8 11h6"/>',
  dsc: '<rect x="7" y="2.5" width="10" height="14" rx="2"/><path d="M10 16.5v3.5a2 2 0 0 0 4 0v-3.5M10 7h4M10 10h4"/>',
  import: '<path d="M12 3v12M7 10l5 5 5-5M4 19h16"/>',
  gstdesk: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6M15 15.5l1.5 1.5 3-3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
// Verticals: CA Desk (CRM) · GST Desk – each with its own menu (Books and Vetan Payroll removed on request; Vetan Payroll is a separate app)
const VERTS = [
  ['crm', 'CA Desk (CRM)', '', ['dashboard', 'clients', 'due', 'tasks', 'comps', 'dsc', 'import'], 'dashboard'],
  ['gst', 'GST Desk', '', ['gstdesk'], 'gstdesk'],
  // Books (bookkeeping, books status) removed from the menu on request – its data stays saved
];
const NAV_LABEL = { dashboard: 'Dashboard', clients: 'Masters', due: 'To-do list', tasks: 'Tasks', comps: 'Compliances', dsc: 'DSC register', import: 'Excel import', gstdesk: 'GST Desk', books: 'Bookkeeping', bstat: 'Books status' };
const VIEW_VERT = v => (VERTS.find(x => x[3].includes(v) || (v === 'client' && x[0] === 'crm') || (['task', 'workflow'].includes(v) && x[0] === 'crm')) || [])[0];
const curVert = () => {
  if (!S.vertInit) { S.vertInit = true; let sv = ''; try { sv = localStorage.getItem('cad-vert') || ''; } catch { /* private mode */ }
    const x = VERTS.find(v => v[0] === sv); if (x && S.view === 'dashboard' && sv !== 'crm') S.view = x[4]; }
  const v = VIEW_VERT(S.view); if (v) S.vert = v; if (!S.vert) { try { S.vert = localStorage.getItem('cad-vert') || 'crm'; } catch { S.vert = 'crm'; } } if (!VERTS.some(x => x[0] === S.vert)) S.vert = 'crm'; try { localStorage.setItem('cad-vert', S.vert); } catch { /* private mode */ } return S.vert; };
const PAGE_TITLE = { dashboard: 'Dashboard', due: 'To-do list', tasks: 'Tasks', task: 'Task', workflow: 'Work categories', clients: 'Masters', client: 'Master', books: 'Bookkeeping', bstat: 'Books status', comps: 'Compliances', dsc: 'DSC register', gstdesk: 'GST Desk', import: 'Excel import', settings: 'Settings' };
function render() {
  if (!S.profile) return;
  const vert = curVert();
  const items = isAdmin() ? VERTS.find(x => x[0] === vert)[3].map(v => [v, NAV_LABEL[v]]) : [];
  const active = v => S.view === v || (v === 'tasks' && ['task', 'workflow'].includes(S.view)) || (v === 'clients' && S.view === 'client');
  const navBtn = ([v, l]) => `<button class="nav ${active(v) ? 'on' : ''}" data-act="go" data-v="${v}"><svg viewBox="0 0 24 24" aria-hidden="true">${NAV_ICON[v]}</svg><span>${l}</span></button>`;
  const verts = `<label class="vsel"><span class="vsel-ic"><svg viewBox="0 0 24 24" aria-hidden="true">${NAV_ICON[VERTS.find(x => x[0] === vert)[4]]}</svg></span><select data-change="vertSel" aria-label="Switch app">${VERTS.map(([id, name, sub]) => `<option value="${id}" ${id === vert ? 'selected' : ''}>${esc(name)}${sub ? ' — ' + esc(sub) : ''}</option>`).join('')}</select><span class="vsel-car">▾</span></label>`;
  const nav = verts + items.map(navBtn).join('') + `<div class="nav-sp"></div>` + (isAdmin() ? navBtn(['settings', 'Settings']) : '');
  const who = S.profile.name || S.profile.email || '';
  const ini = who.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  $('#app').innerHTML = `
  <div class="shell ${isAdmin() ? '' : 'noside'}">
    ${isAdmin() ? `<aside class="side">
      <div class="brand"><span class="logo sm">₹</span><span class="firm">${esc(S.firm || 'CA Desk')}</span></div>
      <nav>${nav}</nav>
      <div class="side-foot">${LOCAL ? '<span class="tag amber">Local mode</span>' : `<span class="avatar lg">${esc(ini)}</span><span class="side-who"><b>${esc(S.profile.name || 'Owner')}</b><small>${esc(S.profile.email)}</small></span><button class="ghost signout" data-act="logout" title="Sign out" aria-label="Sign out"><svg viewBox="0 0 24 24"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/></svg></button>`}</div>
    </aside>` : ''}
    <div class="work">
      <header class="topbar">
        <h1 class="ptitle">${isAdmin() ? PAGE_TITLE[S.view] || '' : esc(S.firm || 'CA Desk')}</h1>
        ${isAdmin() ? `<div class="gsearch"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="gq" placeholder="Search anything — client, PAN, GSTIN, task, compliance, login" title="Ctrl+K" autocomplete="off" value="${esc(S.gq || '')}"><div id="gqres" class="gqres"></div></div>
          <button class="primary" data-act="fromDoc" data-mode="new">New client</button>`
          : `<button class="ghost" data-act="logout">Sign out</button>`}
      </header>
      ${LOCAL ? `<div class="localbar">Data is saved in this browser on this computer only. Take a backup from <a href="#" data-act="go" data-v="settings">Settings</a> regularly. Client and staff logins switch on once Firebase is connected.</div>` : ''}
      <main class="v-${S.view}">${body()}</main>
    </div>
  </div>
  ${isAdmin() ? `<div class="fab ${S.fab ? 'open' : ''}">
    ${S.fab ? `<div class="fab-menu" role="menu">
      <button role="menuitem" data-act="fabGo" data-to="task"><i>${ICON.task}</i><span>New task</span></button>
      <button role="menuitem" data-act="fabGo" data-to="client"><i>${ICON.users}</i><span>New client</span></button>
      <button role="menuitem" data-act="fabGo" data-to="reminder"><i>${ICON.clock}</i><span>Add a reminder</span></button>
      <button role="menuitem" data-act="fabGo" data-to="remind"><i class="wa">${WA_ICON}</i><span>Remind a client</span></button>
      <button role="menuitem" data-act="go" data-v="comps"><i>${ICON.gst}</i><span>Assign compliance / work to clients</span></button>
    </div>` : ''}
    <button class="fab-btn" data-act="fabToggle" aria-label="${S.fab ? 'Close menu' : 'Add task, client or reminder'}" aria-expanded="${!!S.fab}"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
  </div>` : ''}`;
}
// "Search anything": pages & actions, compliances, clients, portal logins (usernames only) and tasks
const GO = [
  ['Dashboard', 'go', 'dashboard', 'home overview'], ['To-do list', 'go', 'due', 'due dates pending returns calendar to-do todo adhoc work'], ['Tasks', 'go', 'tasks', 'register board work'],
  ['Masters', 'go', 'clients', 'clients list business itr masters'], ['Compliances — tick clients for each compliance or work', 'go', 'comps', 'compliances applicable assign multiple clients select tick applicability work'],
  ['DSC register — digital signatures', 'go', 'dsc', 'dsc digital signature token expiry class 3'],
  ['GST Desk — GST portal extension: download GSTR-1 / 2B / 3B, import from GST portal, registration, Tally', 'go', 'gstdesk', 'gst desk extension returns download gstr1 gstr2b gstr3b portal import registration reconciliation'],
  ['Excel import', 'go', 'import', 'upload excel bulk'], ['Settings', 'go', 'settings', 'firm backup drive staff logins'], ['Work categories & staff', 'go', 'workflow', 'departments checklist staff automatic tasks'],
  ['New task', 'newTask', '', 'add create task'], ['New client', 'fabGo', 'client', 'add create client'], ['Add a reminder', 'fabGo', 'reminder', 'add create reminder note follow up'],
  ['Remind a client on WhatsApp / email', 'fabGo', 'remind', 'whatsapp email reminder send message'],
];
function gqResults() {
  const box = $('#gqres'); if (!box) return;
  const raw = (S.gq || '').trim(), q = raw.toLowerCase(), qn = q.replace(/[^a-z0-9]/g, '');
  if (q.length < 2) { box.innerHTML = ''; box.classList.remove('show'); return; }
  const has = (...v) => v.some(x => { const s = String(x || '').toLowerCase(); return s.includes(q) || (qn.length > 2 && s.replace(/[^a-z0-9]/g, '').includes(qn)); });
  const groups = [];
  const go = GO.filter(([l, , , k]) => has(l, k)).slice(0, 4);
  if (go.length) groups.push(['Go to', go.map(([l, act, v]) => `<button data-act="gqDo" data-a="${act}" data-v="${v}"><b>${esc(l)}</b></button>`)]);
  const comps = COMPS.filter(cp => has(cp.name, cp.id, cp.grp)).slice(0, 4);
  if (comps.length) groups.push(['Compliances & work', comps.map(cp => `<button data-act="gqComp" data-id="${esc(cp.id)}"><b>${esc(cp.name)}</b><span>${S.clients.filter(c => compOn(cp, c)).length} client(s) · tick clients, see due dates</span></button>`)]);
  const cl = [...S.clients, ...(S.exClients || [])].filter(c => has(c.name, c.tradeName, c.pan, c.code, c.tan, c.cin, c.mobile, c.email, ...(c.gstins || []))).slice(0, 6);
  if (cl.length) groups.push(['Clients', cl.map(c => `<button data-act="gqOpen" data-id="${c.id}"><b>${esc(dispName(c))}</b><span>${subName(c) ? esc(subName(c)) + ' · ' : ''}${esc(c.constitution || '')}${c.pan ? ` · <code>${esc(c.pan)}</code>` : ''}${regsOf(c)[0] ? ` · <code>${esc(regsOf(c)[0].gstin)}</code>` : ''}${c.exClient ? ' · Ex-client' : isItrOnly(c) ? ' · ITR only' : ''}</span></button>`)]);
  const lg = (S.credIdx || []).filter(x => has(x.username, x.label)).slice(0, 4);
  if (lg.length) groups.push(['Portal logins', lg.map(x => { const c = S.clients.find(y => y.id === x.cid); return `<button data-act="gqLogin" data-id="${x.cid}"><b>${esc(x.username)}</b><span>${esc((x.portal || '').toUpperCase())} login · ${esc(c?.name || '')}</span></button>`; })]);
  const tk = (S.tasks || []).filter(t => has('T-' + String(t.no || 0).padStart(4, '0'), t.title, t.clientName, t.period)).sort((a, b) => (a.status === 'Completed') - (b.status === 'Completed') || (a.due || '9').localeCompare(b.due || '9')).slice(0, 5);
  if (tk.length) groups.push(['Tasks', tk.map(t => `<button data-act="gqTask" data-id="${t.id}"><b><code>T-${String(t.no || 0).padStart(4, '0')}</code> ${esc(t.title)}${t.period ? ' · ' + esc(t.period) : ''}</b><span>${esc(t.clientName || '')} · ${esc(t.status)}${t.due ? ' · due ' + isoToDisp(t.due) : ''}</span></button>`)]);
  box.innerHTML = groups.map(([h, items]) => `<div class="gq-h">${h}</div>${items.join('')}`).join('') || `<p class="muted small">Nothing matches "${esc(raw)}".</p>`;
  box.querySelector('button')?.classList.add('active');
  box.classList.add('show');
}
function body() {
  switch (S.view) {
    case 'dashboard': return vDashboard();
    case 'due': return vDue();
    case 'clients': return vClients();
    case 'client': return vClient();
    case 'import': return vImport();
    case 'settings': return vSettings();
    case 'comps': return vComps();
    case 'dsc': return DSC.view();
    case 'gstdesk': return GD.view();
    case 'books': return BK.view();
    case 'bstat': return BS.view();
    case 'tasks': return T.vTasks();
    case 'task': return T.vTask();
    case 'workflow': return T.vWorkflow();
  }
  return '';
}

/* ---------- dashboard ---------- */
// Due items across all clients. Items due before the "track from" date are history (filed before CA Desk)
// and only appear on the Due dates page when "include history" is ticked.
const dayStart = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
function trackFrom() { return S.trackFrom ? new Date(S.trackFrom + 'T00:00') : dayStart(new Date()); }
function dueRows({ back = 0, ahead = 45, history = false } = {}) {
  const today = dayStart(new Date());
  const from = new Date(today); from.setDate(from.getDate() - back);
  const tf = trackFrom(); const start = history ? from : (from > tf ? from : tf);
  const to = new Date(today); to.setDate(to.getDate() + ahead);
  const rows = [];
  if (start > to) return rows;
  for (const c of S.clients) for (const it of dueItems(c, start, to)) {
    const f = filingFor(S.allFilings, it, `${c.id}|`);
    if (f?.status in DONE_ST) continue;
    if (it.note === 'Optional' && it.due < today) continue;
    rows.push({ ...it, c, overdue: it.due < today });
  }
  return rows.sort((a, b) => a.due - b.due || (a.c.name || '').localeCompare(b.c.name || ''));
}
// returns already filed / paid / marked not required in a window (the "Work done" view)
function doneRows({ back = 0, ahead = 45, history = false } = {}) {
  const today = dayStart(new Date());
  const from = new Date(today); from.setDate(from.getDate() - back);
  const tf = trackFrom(); const start = history ? from : (from > tf ? from : tf);
  const to = new Date(today); to.setDate(to.getDate() + ahead);
  const rows = [];
  if (start > to) return rows;
  for (const c of S.clients) for (const it of dueItems(c, start, to)) {
    const f = filingFor(S.allFilings, it, `${c.id}|`);
    if (!(f?.status in DONE_ST)) continue;
    rows.push({ ...it, c, f, overdue: false });
  }
  return rows.sort((a, b) => a.due - b.due || (a.c.name || '').localeCompare(b.c.name || ''));
}
// GST returns worked in GST Desk (Tally & GST work): a click on them opens GST Desk, not the client list
const isGstForm = k => /^(GSTR|IFF|PMT-06|CMP-08)/i.test(k || '');
const perYm = p => { const m = /^([A-Z][a-z]{2})[a-z]* (\d{4})$/.exec(String(p || '').trim()); if (!m) return ''; const i = MONS.indexOf(m[1]); return i < 0 ? '' : `${m[2]}-${String(i + 1).padStart(2, '0')}`; };
const dashRows = () => dueRows({ back: 365, ahead: 0, history: true }); // used by bulk "mark filed"
const DONE_ST = { filed: 1, na: 1 }; // a due date is closed when filed / paid, or marked not required
const isoLocalD = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const baseForm = f => f.replace(/ — .*$/, '').replace(/ \(QRMP\)$/, '');
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ICON = {
  users: '<svg viewBox="0 0 24 24"><path d="M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0Zm-12 9c0-3 3.6-5 8-5s8 2 8 5"/></svg>',
  gst: '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 3 2 21h20L12 3Zm0 7v5m0 3v.01"/></svg>',
  task: '<svg viewBox="0 0 24 24"><path d="M9 11l2 2 4-4M5 4h14v16H5z"/></svg>',
};

function vDashboard() {
  const today = dayStart(new Date());
  const week = dueRows({ ahead: 7 }).filter(r => !r.overdue);
  const overdue = dueRows({ back: 365, ahead: 0 }).filter(r => r.overdue);
  const biz = S.clients.filter(c => c.constitution !== 'Individual');
  const regs = S.clients.flatMap(c => regsOf(c).filter(r => r.status !== 'Cancelled').map(r => ({ ...r, c })));
  const states = new Set(regs.map(r => r.state).filter(Boolean));
  const openTasks = S.tasks.filter(t => !['Completed', 'Not required', 'Cancelled'].includes(t.status));
  const hr = new Date().getHours();
  const hello = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const who = (S.profile.name || '').split(' ')[0];

  // this month's GST filing progress (returns due in the current calendar month)
  const mStart = new Date(today.getFullYear(), today.getMonth(), 1), mEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const prog = {};
  // every compliance due this month (GST, TDS, PF/ESIC, income tax, ROC…), plus earlier ones still pending since tracking began
  const tf = dayStart(new Date(S.trackFrom || mStart)), back = tf < mStart ? tf : mStart;
  for (const c of S.clients) for (const it of dueItems(c, back, mEnd)) {
    if (it.note === 'Optional') continue;
    const filed = filingFor(S.allFilings, it, `${c.id}|`)?.status in DONE_ST;
    if (it.due < mStart && filed) continue; // earlier months: only what is still pending
    const k = baseForm(it.form); const p = prog[k] ||= { total: 0, filed: 0, due: it.due, period: it.period, periods: new Set() };
    p.total++; if (filed) p.filed++; p.periods.add(it.period); if (it.due < p.due) p.due = it.due;
  }
  const doneAll = Object.entries(prog).filter(([, p]) => p.total && p.filed === p.total).sort((a, b) => a[1].due - b[1].due);
  const doneHtml = doneAll.length ? `<div class="prog-done small"><span class="ok">✓ All done:</span> ${doneAll.map(([k, p]) => `<a href="#" data-act="dueDone" data-k="${esc(k)}">${esc(k)}</a> <span class="muted">${p.filed}/${p.total}</span>`).join(' · ')} <a href="#" data-act="dueDone" data-k="" class="muted">— see work done</a></div>` : '';
  const progHtml = Object.entries(prog).sort((a, b) => a[1].due - b[1].due).filter(([, p]) => p.total && p.filed < p.total).map(([k, p]) => {
    const pct = Math.round(p.filed / p.total * 100), late = p.due < today && p.filed < p.total;
    const left = p.total - p.filed;
    return `<div class="prog click" data-act="dueOpenForm" data-k="${esc(k)}" title="Show pending ${esc(k)}${isGstForm(k) ? ' – click a client there to open it in GST Desk' : ''}"><div class="prog-h"><b>${esc(k)}</b><span class="muted small">${p.periods.size > 1 ? p.periods.size + ' periods' : esc(p.period)} · due ${p.due.getDate()} ${MONS[p.due.getMonth()]}${p.due.getFullYear() !== today.getFullYear() ? ' ' + p.due.getFullYear() : ''}</span>
      <span class="prog-n ${late ? 'red' : ''}">${left ? `<span class="${late ? 'red' : ''}">${left} pending</span>` : '<span class="ok">All filed</span>'}<small class="muted"> ${p.filed}/${p.total}</small></span></div>
      <div class="bar big"><i style="width:${pct}%" class="${pct === 100 ? 'done' : late ? 'late' : ''}"></i></div></div>`;
  }).join('') + doneHtml || '<p class="muted small">Nothing due this month. 🎉</p>';

  // next 7 days grouped by date
  const byDay = {};
  for (const r of week) (byDay[r.due.toDateString()] ||= { d: r.due, forms: {} }).forms[baseForm(r.form)] = [...(byDay[r.due.toDateString()].forms[baseForm(r.form)] || []), r];
  const weekHtml = Object.values(byDay).map(({ d, forms }) => `<div class="day">
      <div class="day-date ${d - today === 0 ? 'today' : ''}"><b>${d.getDate()}</b><span>${MONS[d.getMonth()]}</span></div>
      <div class="day-body">${Object.entries(forms).map(([f, rs]) => `<div class="day-row"><span class="form-pill">${esc(f)}</span>
        <span class="small">${rs.slice(0, 4).map(r => `<a href="#" data-act="open" data-id="${r.c.id}" data-tab="compliance">${esc(r.c.tradeName || r.c.name)}</a>`).join(', ')}${rs.length > 4 ? ` <a href="#" data-act="go" data-v="due" class="muted">+${rs.length - 4} more</a>` : ''}</span></div>`).join('')}</div></div>`).join('')
    || '<div class="empty-state">🎉 Nothing due in the next 7 days.</div>';

  // clients mix
  const mix = {}; for (const c of S.clients) mix[c.constitution || 'Not set'] = (mix[c.constitution || 'Not set'] || 0) + 1;
  const mixMax = Math.max(...Object.values(mix), 1);
  const mixHtml = Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([k, n]) =>
    `<div class="hbar click" data-act="mixOpen" data-k="${esc(k)}" title="Show ${esc(k)} clients"><span>${esc(k)}</span><div><i style="width:${Math.max(4, n / mixMax * 100)}%"></i></div><b>${n}</b></div>`).join('');

  // needs attention
  const noPan = S.clients.filter(c => !c.pan).length;
  const noLogin = regs.filter(r => !r.c._hasGstLogin).length;
  const remDue = S.tasks.filter(t => t.kind === 'reminder' && !['Completed', 'Not required', 'Cancelled'].includes(t.status) && t.due && t.due <= todayISO());
  const dscA = DSC.alerts();
  const attn = [
    dscA.length && [`${dscA.length} DSC${dscA.length === 1 ? '' : 's'} expired or expiring within 30 days`, 'dscSoon', 'amber'],
    remDue.length && [`${remDue.length} reminder${remDue.length === 1 ? '' : 's'} for today: ${remDue.slice(0, 2).map(t => t.title).join('; ')}${remDue.length > 2 ? '…' : ''}`, 'remToday', 'amber'],
    overdue.length && [`${overdue.length} return(s) overdue since ${isoToDisp(S.trackFrom)}`, 'go" data-v="due', 'red'],
    noPan && [`${noPan} client(s) without PAN`, 'cliShow" data-v="nopan', 'amber'],
    openTasks.filter(t => t.due && t.due < todayISO()).length && [`${openTasks.filter(t => t.due && t.due < todayISO()).length} task(s) past due date`, 'go" data-v="tasks', 'red'],
  ].filter(Boolean);

  // the month at a glance: every day, with what falls due and how much is still open
  const mDays = mEnd.getDate(), dayMap = {};
  for (const c of S.clients) for (const it of dueItems(c, mStart, mEnd)) {
    if (it.note === 'Optional') continue;
    const d = it.due.getDate(), m = dayMap[d] ||= { total: 0, filed: 0, forms: {} };
    const filed = it.due < dayStart(new Date(S.trackFrom || mStart)) || filingFor(S.allFilings, it, `${c.id}|`)?.status in DONE_ST;
    m.total++; if (filed) m.filed++;
    const f = baseForm(it.form); m.forms[f] = (m.forms[f] || 0) + (filed ? 0 : 1);
  }
  const SHORT = f => ({ 'GSTR-1': 'R1', 'GSTR-3B': '3B', 'TDS/TCS payment': 'TDS', 'TDS/TCS returns': 'TDS-R', 'PMT-06 tax payment': 'PMT', 'EPF ECR & payment': 'PF', 'ESIC contribution': 'ESI',
    'Income tax return': 'ITR', 'MGT-7 / 7A (annual return)': 'MGT7', 'AOC-4 (financials)': 'AOC4', 'GSTR-9 annual return': 'R9', 'DIR-3 KYC (directors)': 'KYC', 'CMP-08': 'CMP8',
    'Tax audit report': '3CD', 'DPT-3': 'DPT3', 'LLP Form 8': 'LLP8', 'LLP Form 11': 'LLP11' })[f] || f.split(/[\s(]/)[0];
  const dTxt = n => `${n} ${MONS[today.getMonth()]}`;
  const strip = Array.from({ length: mDays }, (_, i) => {
    const d = i + 1, m = dayMap[d], dt = new Date(today.getFullYear(), today.getMonth(), d);
    const isT = d === today.getDate(), past = dt < today, wd = dt.getDay();
    const open = m ? m.total - m.filed : 0;
    const st = !m ? '' : open === 0 ? 'done' : past ? 'late' : 'due';
    const tip = m ? `${dTxt(d)}: ${Object.entries(m.forms).map(([f, n]) => `${f}${n ? ` (${n} pending)` : ' (all filed)'}`).join(', ')}` : dTxt(d);
    return `<button class="sday ${st} ${isT ? 'today' : ''} ${wd === 0 ? 'sun' : ''}" ${m ? `data-act="dueDay" data-d="${isoLocalD(dt)}"` : 'disabled'} title="${esc(tip)}">
      <span class="sd-w">${'SMTWTFS'[wd]}</span><b>${d}</b>${m ? `<span class="sd-f">${Object.keys(m.forms).slice(0, 2).map(SHORT).join(' ')}</span><span class="sd-n">${open || '✓'}</span>` : ''}</button>`;
  }).join('');
  const monthOpen = Object.values(dayMap).reduce((a, m) => a + m.total - m.filed, 0);
  const monthAll = Object.values(dayMap).reduce((a, m) => a + m.total, 0);
  const nextDue = week[0];
  const lead = overdue.length ? `${overdue.length} return${overdue.length === 1 ? '' : 's'} overdue. Clear these first.`
    : nextDue ? `Next up: ${baseForm(nextDue.form)} on ${dTxt(nextDue.due.getDate())} for ${new Set(week.filter(r => +r.due === +nextDue.due).map(r => r.c.id)).size} client(s).`
    : 'Nothing falls due in the next seven days.';

  const extNote = isAdmin() && extVer() && document.documentElement.dataset.capmSuite !== '1' ? `<div class="extnote"><span>CA Desk Helper and GST Desk are now one extension — <b>CA Desk Suite</b>.</span><button class="sm primary" data-act="gdToSettings">Set it up</button></div>`
    : isAdmin() && S.gdDup ? `<div class="extnote"><span>Two copies of the portal helper are installed. Remove the old <b>CA Desk Helper</b> in chrome://extensions (keep CA Desk Suite).</span><a href="#" data-act="gdToSettings">Details</a></div>` : '';
  return `${extNote}
  <section class="hero2">
    <div class="h2-top">
      <div><p class="h2-date">${today.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        <h2 class="h2-hello">${hello}${who ? ', ' + esc(who) : ''}</h2><p class="h2-lead">${esc(lead)}</p></div>
      <div class="h2-meter"><b>${monthAll - monthOpen}<small>/${monthAll}</small></b><span>returns filed in ${MONS[today.getMonth()]}</span>
        <div class="bar"><i style="width:${monthAll ? Math.round((monthAll - monthOpen) / monthAll * 100) : 0}%"></i></div></div>
    </div>
    <div class="strip" role="list" aria-label="Due dates this month" style="grid-template-columns:repeat(${mDays},minmax(30px,1fr))">${strip}</div>
    <div class="h2-key"><span><i class="k-due"></i>Due, open</span><span><i class="k-late"></i>Missed</span><span><i class="k-done"></i>All filed</span><span><i class="k-today"></i>Today</span><span class="muted">Click a date to see who is pending.</span></div>
  </section>
  <div class="kpis">
    <a href="#" class="kpi" data-act="go" data-v="clients"><i class="ic blue">${ICON.users}</i><div><b>${S.clients.length}</b><span>Clients</span><small>${biz.length} businesses, ${S.clients.length - biz.length} individuals</small></div></a>
    <a href="#" class="kpi" data-act="go" data-v="comps"><i class="ic green">${ICON.gst}</i><div><b>${regs.length}</b><span>Active GSTINs</span><small>across ${states.size} state${states.size === 1 ? '' : 's'}</small></div></a>
    <a href="#" class="kpi" data-act="go" data-v="due"><i class="ic amber">${ICON.clock}</i><div><b>${week.length}</b><span>Due in 7 days</span><small>for ${new Set(week.map(r => r.c.id)).size} client(s)</small></div></a>
    <a href="#" class="kpi ${overdue.length ? 'alert' : ''}" data-act="dueOverdue"><i class="ic ${overdue.length ? 'red' : 'green'}">${ICON.alert}</i><div><b>${overdue.length}</b><span>Overdue</span><small>since ${isoToDisp(S.trackFrom)}</small></div></a>
    <a href="#" class="kpi" data-act="go" data-v="tasks"><i class="ic violet">${ICON.task}</i><div><b>${openTasks.length}</b><span>Open tasks</span><small>${openTasks.filter(t => t.status === 'Waiting on client').length} waiting on client</small></div></a>
  </div>
  <div class="dash-grid">
    <div>
      <section class="card"><div class="row-between"><h2>Due this month</h2><div class="btns"><button class="sm" data-act="dueDone" data-k="">✓ Work done</button><button class="sm" data-act="go" data-v="due">Open due dates</button></div></div>${progHtml}</section>
      <section class="card"><div class="row-between"><h2>Next 7 days</h2></div><div class="days">${weekHtml}</div></section>
    </div>
    <div>
      ${attn.length ? `<section class="card attn"><h2>Needs attention</h2>${attn.map(([t, act, cls]) => `<a href="#" class="attn-row ${cls}" data-act="${act}">${esc(t)} <span>→</span></a>`).join('')}</section>` : ''}
      ${T.dashCard()}
      <section class="card"><h2>Client mix</h2>${mixHtml}</section>
    </div>
  </div>`;
}

/* ---------- due dates page ---------- */
// Due dates period: "This month" by default; the last relative choice sticks and "This month" rolls over to the new month by itself.
const thisMonthKey = () => { const d = new Date(); return `m:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
function dueDefault() {
  let v = 'this'; try { v = localStorage.getItem('cad-due-range') || 'this'; } catch { /* private mode */ }
  return ['overdue', '7', '30', '90'].includes(v) ? v : thisMonthKey();
}
function rememberDueRange(v) { try { localStorage.setItem('cad-due-range', ['overdue', '7', '30', '90'].includes(v) ? v : 'this'); } catch { /* ignore */ } }
function vDue() {
  const f = S.dueF ||= { range: dueDefault(), form: '', q: '', history: false };
  const open = S.dueOpen ||= new Set();
  if (f.form) { open.add(f.form); f.form = ''; } // links from the dashboard open that compliance
  // calendar month ("m:2026-11"): everything falling due inside that month
  const mm = String(f.range).startsWith('m:') ? f.range.slice(2) : '';
  const mS = mm ? new Date(+mm.slice(0, 4), +mm.slice(5, 7) - 1, 1) : null, mE = mm ? new Date(+mm.slice(0, 4), +mm.slice(5, 7), 0) : null;
  const t0 = dayStart(new Date()), dd = (a, b) => Math.ceil((a - b) / 864e5);
  const ahead = mm ? Math.max(0, dd(mE, t0)) : f.range === 'overdue' ? 0 : +f.range;
  const W = f.done ? doneRows : dueRows;
  let rows = W({ back: mm ? Math.max(0, dd(t0, mS)) : f.done ? 90 : 365, ahead: S.dueDay ? 62 : f.done && f.range === 'overdue' ? 0 : ahead, history: f.history });
  if (mm) rows = rows.filter(r => r.due >= mS && r.due <= mE);
  if (S.dueDay) rows = rows.filter(r => isoLocalD(r.due) === S.dueDay);
  else if (f.range === 'overdue' && !f.done) rows = rows.filter(r => r.overdue);
  const allOpen = open.has('*');
  const q = f.q.toLowerCase(); if (q) rows = rows.filter(r => [r.c.name, r.c.tradeName, r.gstin, r.form].some(v => (v || '').toLowerCase().includes(q)));
  const consList = [...new Set(rows.map(r => r.c.constitution || 'Not set'))].sort();
  if (f.ctype) rows = rows.filter(r => f.ctype === 'itr' ? isItrOnly(r.c) : !isItrOnly(r.c));
  if (f.cons) rows = rows.filter(r => (r.c.constitution || 'Not set') === f.cons);
  // ad-hoc work (not a return): open tasks without a filing behind them – to-dos, reminders, one-off jobs
  const CLOSED_T = ['Completed', 'Not required', 'Cancelled'];
  const winEnd = mm ? isoLocalD(mE) : (() => { const d = new Date(t0); d.setDate(d.getDate() + (S.dueDay ? 62 : ahead)); return isoLocalD(d); })();
  const winStart = mm ? isoLocalD(mS) : '';
  let todo = (S.tasks || []).filter(x => !x.filingKey && (f.done ? CLOSED_T.includes(x.status) && x.status !== 'Cancelled' : !CLOSED_T.includes(x.status)));
  todo = todo.filter(x => S.dueDay ? x.due === S.dueDay : f.done ? (!winStart || (x.due || '') >= winStart) && (x.due || '') <= winEnd && x.due : f.range === 'overdue' ? x.due && x.due < isoLocalD(t0) : !x.due || (x.due <= winEnd && (!winStart || x.due >= winStart || x.due < isoLocalD(t0))));
  if (q) todo = todo.filter(x => [x.title, x.clientName, (S.clients.find(c => c.id === x.clientId) || {}).name].some(v => (v || '').toLowerCase().includes(q)));
  if (f.ctype || f.cons) todo = todo.filter(x => { const c = S.clients.find(c => c.id === x.clientId); return c && (!f.ctype || (f.ctype === 'itr' ? isItrOnly(c) : !isItrOnly(c))) && (!f.cons || (c.constitution || 'Not set') === f.cons); });
  todo.sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
  const todoHtml = !todo.length ? '' : `<div class="citem open todo"><div class="chead"><span class="cname">To-do</span><span class="ccount"><b>${todo.length}</b> ${f.done ? 'done' : 'open'} — ad-hoc work, reminders, one-off jobs</span><span class="cdue">${todo.some(x => x.due && x.due < isoLocalD(t0)) && !f.done ? `<span class="tag red">${todo.filter(x => x.due && x.due < isoLocalD(t0)).length} overdue</span>` : ''}</span></div>
    <div class="cpanel"><table class="tbl"><thead><tr><th></th><th>Work</th><th>Client</th><th>Due</th><th>For</th><th></th></tr></thead><tbody>
    ${todo.map(x => { const c = S.clients.find(c => c.id === x.clientId), late = !f.done && x.due && x.due < isoLocalD(t0); return `<tr class="${late ? 'od' : ''}">
      <td>${isAdmin() && !f.done ? `<input type="checkbox" class="todo-chk" data-change="todoDone" data-id="${x.id}" title="Mark done">` : f.done ? '✓' : ''}</td>
      <td><a href="#" data-act="openTask" data-id="${x.id}">${esc(x.title || '')}</a>${x.kind === 'reminder' ? ' <span class="tag">Reminder</span>' : ''}${x.priority && x.priority !== 'Normal' ? ` <span class="tag ${/Urgent|High/.test(x.priority) ? 'red' : ''}">${esc(x.priority)}</span>` : ''}</td>
      <td>${c ? `<a href="#" data-act="open" data-id="${c.id}">${esc(dispName(c))}</a>` : '<span class="muted">—</span>'}</td>
      <td class="nowrap">${x.due ? isoToDisp(x.due) : '<span class="muted">No date</span>'}${x.remindTime ? ` <span class="muted tiny">${esc(x.remindTime)}</span>` : ''}${late ? '<div class="tiny red">overdue</div>' : ''}</td>
      <td class="small">${esc(x.assignee || 'Me')}</td><td class="nowrap small muted">${f.done ? esc(x.status) : esc(x.status === 'Not started' ? '' : x.status || '')}</td></tr>`; }).join('')}
    </tbody></table></div></div>`;
  // one button per compliance, ordered by its earliest due date
  const groups = new Map();
  for (const r of rows) { const k = baseForm(r.form); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const list = [...groups.entries()].map(([name, rs]) => ({ name, rs, clients: new Set(rs.map(r => r.c.id)).size, od: rs.filter(r => r.overdue).length, first: rs[0].due }))
    .sort((x, y) => x.first - y.first || x.name.localeCompare(y.name));
  const today = dayStart(new Date());
  const days = d => { const n = Math.round((d - today) / 864e5); return n < 0 ? `${-n} day${n === -1 ? '' : 's'} overdue` : n === 0 ? 'due today' : `in ${n} day${n === 1 ? '' : 's'}`; };
  // Excel-style header filter + sort (shared by every compliance panel)
  const dc = S.dueCol ||= { sort: null, f: {} };
  const val = (r, k) => k === 'client' ? dispName(r.c) : k === 'period' ? r.period : k === 'due' ? (r.overdue ? 'Overdue' : isoLocalD(r.due) === isoLocalD(today) ? 'Due today' : 'Upcoming') : (T.taskFor(r.c.id, r.key, r.altKey)?.status || 'Not started');
  const colRows = rs => {
    let out = rs.filter(r => Object.entries(dc.f).every(([k, set]) => !set || set.has(val(r, k))));
    if (dc.sort) { const { k, dir } = dc.sort, m = dir === 'desc' ? -1 : 1; out = out.slice().sort((a, b) => m * (k === 'due' ? a.due - b.due : k === 'period' ? (a.due - b.due) || val(a, k).localeCompare(val(b, k)) : val(a, k).localeCompare(val(b, k)))); }
    return out;
  };
  const hcell = (k, label) => { const on = dc.f[k] || dc.sort?.k === k; return `<th><button class="hbtn ${on ? 'on' : ''}" data-act="dueHead" data-k="${k}">${label}${dc.sort?.k === k ? (dc.sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}${dc.f[k] ? ' ⏷' : ' ▾'}</button></th>`; };
  const dragOk = g => isAdmin() && /^(GSTR-1|IFF)$/.test(g.name);
  const fst = r => r.f.status === 'na' ? '<span class="tag">Not required</span>' : `<span class="tag green">${isPayKey(r.key) ? 'Paid' : 'Filed'}</span>`;
  const donePanel = g => `<div class="cpanel"><table class="tbl"><thead><tr><th>Client</th><th>Period</th><th>Due</th><th>Done on</th><th>Ack / remarks</th><th>By</th></tr></thead><tbody>
    ${g.rs.map(r => `<tr><td><a href="#" data-act="open" data-id="${r.c.id}" data-tab="compliance">${esc(dispName(r.c))}</a>${r.gstin ? `<div class="muted tiny"><span class="mono">${esc(r.gstin)}</span></div>` : ''}</td>
      <td>${esc(r.period)}</td><td class="nowrap">${fmtDate(r.due)}</td>
      <td class="nowrap">${fst(r)} ${r.f.filedOn ? isoToDisp(r.f.filedOn) : ''}${r.f.filedOn && r.f.filedOn > isoLocalD(r.due) && r.f.status !== 'na' ? ' <span class="tiny red">late</span>' : ''}</td>
      <td class="small">${esc(r.f.ack || '')}${r.f.ack && r.f.remarks ? '<br>' : ''}<span class="muted">${esc(r.f.remarks || '')}</span></td><td class="small muted">${esc(r.f.by || '')}</td></tr>`).join('')}
    </tbody></table></div>`;
  const panel = g => { if (f.done) return donePanel(g); const rs = colRows(g.rs); return `<div class="cpanel">${isAdmin() ? `<div class="cp-bar">${dragOk(g) ? `<span class="muted tiny">Drag a client by ⠿ to switch between Monthly and QRMP (IFF), or <a href="#" data-act="freqCheck" data-group="${esc(g.name)}">check filing frequency on the portal</a>.</span>` : ''}<button class="sm" data-act="remindAll" data-k="${esc(g.name)}">${WA_ICON} Remind all ${g.clients} pending client${g.clients === 1 ? '' : 's'}</button></div>` : ''}
    ${rs.length < g.rs.length ? `<div class="fchip">Showing ${rs.length} of ${g.rs.length} — filtered by column <a href="#" data-act="dueColClear">✕ clear filters</a></div>` : ''}
    <table class="tbl"><thead><tr>${hcell('client', 'Client')}${hcell('period', 'Period')}${hcell('due', 'Due')}${isAdmin() ? hcell('status', 'Task status') : ''}<th></th></tr></thead><tbody>
    ${rs.map(r => `<tr class="${r.overdue ? 'od' : ''}" ${dragOk(g) && r.gstin ? `draggable="true" data-drag-cid="${r.c.id}" data-drag-gstin="${esc(r.gstin)}" data-drag-from="${esc(g.name)}"` : ''}>
      <td>${dragOk(g) && r.gstin ? '<span class="grip" title="Drag to IFF / Monthly">⠿</span>' : ''}${isGstForm(g.name) && r.gstin ? `<a href="#" data-act="gstClient" data-id="${r.c.id}" data-g="${esc(r.gstin)}" data-m="${perYm(r.period)}" title="Open ${esc(g.name)} ${esc(r.period)} for this client in GST Desk">${esc(dispName(r.c))}</a> <a href="#" class="tiny muted" data-act="open" data-id="${r.c.id}" data-tab="compliance" title="Client page in CA Desk">client ↗</a>` : `<a href="#" data-act="open" data-id="${r.c.id}" data-tab="compliance">${esc(dispName(r.c))}</a>`}${r.gstin ? `<div class="muted tiny"><span class="mono">${esc(r.gstin)}</span>${subName(r.c) ? ' · ' + esc(subName(r.c)) : ''}</div>` : subName(r.c) ? `<div class="muted tiny">${esc(subName(r.c))}</div>` : ''}${r.note ? ` <span class="tag">${esc(r.note)}</span>` : ''}</td>
      <td>${esc(r.period)}</td><td class="nowrap">${fmtDate(r.due)}<div class="tiny ${r.overdue ? 'red' : 'muted'}">${days(r.due)}</div></td>
      ${isAdmin() ? `<td class="nowrap tstat">${T.statusSelect(r)}</td>` : ''}
      <td class="nowrap">${isAdmin() ? `${remindBtns(r.c.id, r.key)} ${G1.button(r)}<button class="sm" data-act="markFiled" data-cid="${r.c.id}" data-key="${r.key}">${isPayKey(r.key) ? 'Mark paid' : 'Mark filed'}</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`; };
  const menu = S.dueMenu ? (() => {
    const k = S.dueMenu.k, vals = [...new Set(rows.map(r => val(r, k)))].sort((a, b) => a.localeCompare(b)), set = dc.f[k];
    const lbl = { client: ['A → Z', 'Z → A'], period: ['Oldest first', 'Newest first'], due: ['Earliest first', 'Latest first'], status: ['A → Z', 'Z → A'] }[k];
    return `<div class="hmenu" style="left:${S.dueMenu.x}px;top:${S.dueMenu.y}px">
      <button data-act="dueSort" data-k="${k}" data-dir="asc">↑ Sort ${lbl[0]}</button><button data-act="dueSort" data-k="${k}" data-dir="desc">↓ Sort ${lbl[1]}</button>
      <hr><div class="hm-list">${vals.map(v => `<label><input type="checkbox" data-change="dueColF" data-k="${k}" value="${esc(v)}" ${!set || set.has(v) ? 'checked' : ''}> ${esc(v)}</label>`).join('')}</div>
      <div class="btns"><button class="sm" data-act="dueColAll" data-k="${k}">Select all</button><button class="sm" data-act="dueMenuClose">Done</button></div></div>`; })() : '';
  return `${menu}
  <section class="card">
    <div class="row-between wrap"><h2>To-do list <span class="muted">(${rows.length + todo.length} ${f.done ? 'done' : 'pending'} · ${list.length} compliance${list.length === 1 ? '' : 's'}${todo.length ? ` · ${todo.length} to-do` : ''})</span></h2>
      <div class="tabs seg" style="margin:0"><button class="${f.done ? '' : 'on'}" data-act="dueMode" data-v="">Pending</button><button class="${f.done ? 'on' : ''}" data-act="dueMode" data-v="1">✓ Work done</button></div>
      <div class="btns">${isAdmin() ? '<button class="sm primary" data-act="todoAdd">+ Add to-do</button>' : ''}<button class="sm" data-act="dueRefresh" title="Reload clients, filings and tasks">⟳ Refresh</button>${list.length ? `<button class="sm" data-act="dueAll" data-v="${open.size ? '' : '1'}">${open.size ? 'Collapse all' : 'Expand all'}</button>` : ''}${isAdmin() ? '<button class="sm" data-act="bulkFiled">Mark past returns as filed…</button>' : ''}</div></div>
    <div class="filters">
      <select data-change="dueRange">${(() => {
        const mo = k => { const d = new Date(t0.getFullYear(), t0.getMonth() + k, 1); return [`m:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, `${MONS[d.getMonth()]} ${d.getFullYear()}`]; };
        const months = [[...mo(0)], [...mo(1)], [...mo(-1)]]; months[0][1] = `This month — ${months[0][1]}`; months[1][1] = `Next month — ${months[1][1]}`; months[2][1] = `Last month — ${months[2][1]}`;
        if (mm && !months.some(x => x[0] === f.range)) months.push([f.range, `${MONS[mS.getMonth()]} ${mS.getFullYear()}`]);
        const o = ([v, l]) => `<option value="${v}" ${v === f.range ? 'selected' : ''}>${l}</option>`;
        return `<optgroup label="From today">${[['overdue', 'Overdue only'], ['7', 'Next 7 days'], ['30', 'Next 30 days'], ['90', 'Next 90 days']].map(o).join('')}</optgroup>
          <optgroup label="Calendar month">${months.map(o).join('')}<option value="pick">Choose a month…</option></optgroup>`; })()}</select>
      ${f.pick || (mm && ![0, 1, -1].some(k => { const d = new Date(t0.getFullYear(), t0.getMonth() + k, 1); return mm === `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })) ? `<input type="month" class="mpick" data-change="dueMonth" value="${mm || isoLocalD(t0).slice(0, 7)}" aria-label="Month">` : ''}
      <input id="dueQ" placeholder="Search client or GSTIN…" value="${esc(f.q)}">
      <select data-change="dueF" data-k="ctype"><option value="">All clients</option><option value="business" ${f.ctype === 'business' ? 'selected' : ''}>Business clients</option><option value="itr" ${f.ctype === 'itr' ? 'selected' : ''}>Individual – ITR only</option></select>
      <select data-change="dueF" data-k="cons"><option value="">All constitutions</option>${consList.map(k => `<option ${k === f.cons ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" data-change="dueF" data-k="history" ${f.history ? 'checked' : ''}> Include returns due before ${isoToDisp(S.trackFrom)}</label>
    </div>
    <p class="muted small">Tracking compliance from <b>${isoToDisp(S.trackFrom)}</b>. Returns due earlier are treated as filed before CA Desk. ${isAdmin() ? '<a href="#" data-act="setTrackFrom">Change</a>' : ''}</p>
    <div class="dropbar" id="dropbar"><div class="dz" data-drop="QRMP"><b>QRMP</b> — IFF in months 1–2, quarterly GSTR-1</div><div class="dz" data-drop="Monthly"><b>Monthly</b> — GSTR-1 every month</div></div>
    <div class="clist">
    ${S.dueDay ? `<div class="fchip">Showing returns due on <b>${isoToDisp(S.dueDay)}</b> <a href="#" data-act="dueDayClear">✕ show all</a></div>` : ''}
    ${todoHtml}${list.map(g => `<div class="citem ${open.has(g.name) || allOpen ? 'open' : ''} ${g.od ? 'has-od' : ''}">
      <button class="chead" data-act="dueToggle" data-k="${esc(g.name)}">
        <span class="cname">${esc(g.name)}</span>
        <span class="ccount"><b>${g.clients}</b> client${g.clients === 1 ? '' : 's'} ${f.done ? 'done' : 'pending'}${g.rs.length > g.clients ? ` <span class="muted">(${g.rs.length} returns)</span>` : ''}</span>
        <span class="cdue">${f.done ? `due ${fmtDate(g.first)}` : g.od ? `<span class="tag red">${g.od} overdue</span>` : `next ${fmtDate(g.first)}`}</span>
        <span class="chev">▾</span>
      </button>
      ${open.has(g.name) || allOpen ? panel(g) : ''}
    </div>`).join('') || (todo.length ? '' : f.done ? '<p class="muted empty">Nothing done in this period yet.</p>' : '<p class="muted empty">Nothing pending. 🎉</p>')}
    </div>
    <p class="muted small">Statutory due dates. Check CBIC / CBDT / MCA notifications for extensions.</p>
  </section>`;
}

/* ---------- clients list ---------- */
const itrFy = () => { const t = new Date(); return t.getMonth() >= 3 ? t.getFullYear() - 1 : t.getFullYear() - 2; }; // FY of the latest ITR due
function vClients() {
  const tab = S.clientTab ||= 'business';
  const q = S.search.toLowerCase();
  const itr = S.clients.filter(isItrOnly), biz = S.clients.filter(c => !isItrOnly(c));
  const cf = S.consF; // set from the dashboard's client mix: one constitution, across both tabs
  if (tab === 'ex') return vExClients();
  let base = cf ? S.clients.filter(c => (c.constitution || 'Not set') === cf) : tab === 'itr' ? itr : biz;
  const stF = S.stateF || '', shF = S.showF || '';
  const statesAll = [...new Set(base.flatMap(c => [c.state, ...regsOf(c).map(r => r.state)]).filter(Boolean))].sort();
  if (stF) base = base.filter(c => c.state === stF || regsOf(c).some(r => r.state === stF));
  if (shF) base = base.filter(c => ({ gst: regsOf(c).length > 0, nogst: !regsOf(c).length, nopan: !c.pan, nocontact: !c.mobile && !c.email, nologin: !(c.portalUsers || []).some(p => !p.revoked) })[shF]);
  const list = base.filter(c => !q || [c.name, c.tradeName, c.pan, c.gstin, c.code, c.mobile, c.email, ...(c.gstins || []), ...regsOf(c).map(r => r.state)].some(v => (v || '').toLowerCase().includes(q)));
  const sel = S.sel ||= new Set();
  const fy = itrFy(), fyL = `FY ${fy}-${String(fy + 1).slice(2)}`;
  const itrStatus = c => { const f = S.allFilings[`${c.id}|ITR-${fy}`]; return f?.status in DONE_ST ? `<span class="tag green">Filed${f.filedOn ? ' ' + isoToDisp(f.filedOn) : ''}</span>` : '<span class="tag amber">Pending</span>'; };
  const cb = c => isAdmin() ? `<td class="cbx" data-stop="1"><input type="checkbox" data-change="selClient" value="${c.id}" ${sel.has(c.id) ? 'checked' : ''}></td>` : '';
  const filedCount = itr.filter(c => S.allFilings[`${c.id}|ITR-${fy}`]?.status in DONE_ST).length;
  const tv = cf ? 'business' : tab;
  const head = tv === 'itr'
    ? `<tr>${isAdmin() ? '<th class="cbx"><input type="checkbox" data-change="selAll"></th>' : ''}<th class="srn">Sr.</th><th>Name</th><th>PAN</th><th>Date of birth</th><th>Mobile / email</th><th>ITR ${fyL}</th><th></th></tr>`
    : `<tr>${isAdmin() ? '<th class="cbx"><input type="checkbox" data-change="selAll"></th>' : ''}<th class="srn">Sr.</th><th>Code</th><th>Name</th><th>Constitution</th><th>PAN</th><th>GSTIN</th><th>Client login</th></tr>`;
  const row = (c, i) => tv === 'itr'
    ? `<tr class="click" data-act="open" data-id="${c.id}">${cb(c)}<td class="srn">${i + 1}</td><td><b>${esc(c.name || '—')}</b></td><td class="mono">${esc(c.pan) || '<span class="tag amber">No PAN</span>'}</td>
        <td class="nowrap">${isoToDisp(c.doi)}</td><td class="small">${esc(c.mobile)}${c.email ? `<div class="muted tiny">${esc(c.email)}</div>` : ''}</td><td>${itrStatus(c)}</td>
        <td class="nowrap" data-stop="1">${isAdmin() && S.allFilings[`${c.id}|ITR-${fy}`]?.status !== 'filed' ? `<button class="sm" data-act="markFiled" data-cid="${c.id}" data-key="ITR-${fy}">Mark filed</button>` : ''}</td></tr>`
    : `<tr class="click" data-act="open" data-id="${c.id}">${cb(c)}<td class="srn">${i + 1}</td><td>${esc(c.code)}</td>
        <td><b>${esc(dispName(c) || '—')}</b>${cf && isItrOnly(c) ? ' <span class="tag">ITR only</span>' : ''}${subName(c) ? `<div class="muted small">${esc(subName(c))}</div>` : ''}</td>
        <td>${esc(c.constitution)}</td><td class="mono">${esc(c.pan)}</td><td class="mono">${esc(regsOf(c)[0]?.gstin || '')}${regsOf(c).length > 1 ? ` <span class="tag blue">+${regsOf(c).length - 1} more</span>` : ''}</td>
        <td>${(c.portalUsers || []).filter(p => !p.revoked).length ? '<span class="tag green">Active</span>' : '<span class="tag">—</span>'}</td></tr>`;
  const nSel = [...sel].filter(id => base.some(c => c.id === id)).length;
  return `
  <section class="card">
    <div class="row-between wrap">
      <h2>Clients <span class="muted">(${S.clients.length})</span></h2>
      <div class="btns">
        <button class="primary" data-act="fromDoc" data-mode="new">+ New client from documents</button>
        <button data-act="newClient" data-cat="${tab}">+ Blank client</button>
        <button data-act="driveOpen">Import from Google Drive</button>
        ${LOCAL ? '' : '<label class="filebtn ghostbtn">Attach documents from folder<input type="file" webkitdirectory multiple data-change="folderAttach"></label>'}
        <button data-act="exportAll">Export all (Excel)</button>
      </div>
    </div>
    <div class="tabs inner seg">
      <button class="${tab === 'business' && !cf ? 'on' : ''}" data-act="clientTab" data-t="business">Business clients <span class="cnt">${biz.length}</span></button>
      <button class="${tab === 'itr' && !cf ? 'on' : ''}" data-act="clientTab" data-t="itr">Individual – ITR only <span class="cnt">${itr.length}</span></button>
      <button data-act="clientTab" data-t="ex">Ex-clients <span class="cnt">${(S.exClients || []).length}</span></button>
    </div>
    <div class="consbar"><label class="small muted">Constitution
      <select data-change="consF"><option value="">All</option>${[...new Set(S.clients.map(c => c.constitution || 'Not set'))].sort().map(k => `<option ${k === cf ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
      <label class="small muted">State<select data-change="stateF"><option value="">All</option>${statesAll.map(k => `<option ${k === stF ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
      <label class="small muted">Show<select data-change="showF">${[['', 'Everyone'], ['gst', 'With GSTIN'], ['nogst', 'Without GSTIN'], ['nopan', 'PAN missing'], ['nocontact', 'No mobile or email'], ['nologin', 'No client login']].map(([v, l]) => `<option value="${v}" ${v === shF ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${stF || shF ? `<a href="#" data-act="cliFClear" class="small">Clear filters</a>` : ''}
      ${cf ? `<span class="fchip">${esc(cf)}: <b>${base.length}</b> client${base.length === 1 ? '' : 's'} (Business + ITR) <a href="#" data-act="consClear">✕ clear</a></span>` : ''}</div>
    ${tab === 'itr' && !cf ? `<p class="muted small">Clients here get only the yearly income tax return in their compliance calendar (plus advance tax if ticked). ITR ${fyL}: <b>${filedCount}</b> of ${itr.length} filed.</p>` : ''}
    <input id="search" class="search" placeholder="${tab === 'itr' ? 'Search name, PAN, mobile, email…' : 'Search name, PAN, any GSTIN, state, code, mobile…'}" value="${esc(S.search)}">
    ${isAdmin() && nSel ? `<div class="selbar"><b>${nSel} selected</b>
      ${cf ? `<button class="sm primary" data-act="moveSel" data-to="itr">Move to Individual – ITR only</button><button class="sm" data-act="moveSel" data-to="business">Move to Business clients</button>`
        : `<button class="sm primary" data-act="moveSel" data-to="${tab === 'itr' ? 'business' : 'itr'}">Move to ${tab === 'itr' ? 'Business clients' : 'Individual – ITR only'}</button>`}
      ${tab !== 'itr' ? '<button class="sm" data-act="freqCheck" data-sel="1">Check GST filing frequency</button>' : ''}
      <button class="sm danger" data-act="exBulk">Move to ex-clients</button>
      <button class="sm" data-act="selClear">Clear</button></div>` : ''}
    <table class="tbl"><thead>${head}</thead><tbody>
    ${list.map(row).join('') || `<tr><td colspan="8" class="muted empty">${q ? 'No match.' : tab === 'itr' ? 'No ITR-only clients. Move individuals here from Business clients.' : 'No clients yet.'}</td></tr>`}
    </tbody></table>
  </section>`;
}
function vExClients() {
  const q = (S.search || '').toLowerCase();
  const list = (S.exClients || []).filter(c => !q || [c.name, c.tradeName, c.pan, c.gstin, c.code].some(v => (v || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.exOn || '').localeCompare(a.exOn || ''));
  return `<section class="card">
    <div class="row-between wrap"><h2>Clients <span class="muted">(${S.clients.length} active)</span></h2></div>
    <div class="tabs inner seg">
      <button data-act="clientTab" data-t="business">Business clients <span class="cnt">${S.clients.filter(c => !isItrOnly(c)).length}</span></button>
      <button data-act="clientTab" data-t="itr">Individual – ITR only <span class="cnt">${S.clients.filter(isItrOnly).length}</span></button>
      <button class="on" data-act="clientTab" data-t="ex">Ex-clients <span class="cnt">${(S.exClients || []).length}</span></button>
    </div>
    <p class="muted small">Clients who have left. All their master data, logins, documents and filing history are kept, but they don't appear in due dates, tasks or the dashboard. Restore a client to make them active again.</p>
    <input id="search" class="search" placeholder="Search ex-clients…" value="${esc(S.search)}">
    <table class="tbl"><thead><tr><th class="srn">Sr.</th><th>Name</th><th>Constitution</th><th>PAN / GSTIN</th><th>Left on</th><th>Reason</th><th></th></tr></thead><tbody>
    ${list.map((c, i) => `<tr class="click" data-act="open" data-id="${c.id}"><td class="srn">${i + 1}</td><td><b>${esc(c.name)}</b>${c.tradeName ? `<div class="muted small">${esc(c.tradeName)}</div>` : ''}</td>
      <td>${esc(c.constitution || '')}</td><td class="mono small">${esc(c.pan || '')}${regsOf(c)[0] ? `<div>${esc(regsOf(c)[0].gstin)}</div>` : ''}</td>
      <td class="nowrap">${isoToDisp(c.exOn) || '—'}</td><td class="small">${esc(c.exReason || '')}${c.exNote ? `<div class="muted">${esc(c.exNote)}</div>` : ''}</td>
      <td data-stop="1"><button class="sm" data-act="exRestore" data-id="${c.id}">Restore</button></td></tr>`).join('')
      || `<tr><td colspan="7" class="muted empty">${q ? 'No match.' : 'No ex-clients. Use "Move to ex-clients" on a client instead of deleting it.'}</td></tr>`}
    </tbody></table></section>`;
}
async function exMove(cid, data, cancelTasks, revokeLogins) {
  const c = S.clients.find(x => x.id === cid) || S.client;
  await updateDoc(doc(db, 'clients', cid), { exClient: true, exOn: data.exOn, exReason: data.exReason, exNote: data.exNote, updatedAt: serverTimestamp() });
  if (cancelTasks) await T.cancelForClient(cid, `Cancelled — client moved to ex-clients (${data.exReason})`);
  if (revokeLogins) {
    const users = (c.portalUsers || []).map(u => ({ ...u, revoked: true }));
    for (const u of users) await updateDoc(doc(db, 'users', u.uid), { role: 'revoked' }).catch(() => {});
    if (users.length) await updateDoc(doc(db, 'clients', cid), { portalUsers: users });
  }
  await loadClients();
}
async function moveClients(ids, to) {
  let b = writeBatch(db), n = 0;
  for (const id of ids) { b.update(doc(db, 'clients', id), { category: to, updatedAt: serverTimestamp() }); if (++n % 400 === 0) { await b.commit(); b = writeBatch(db); } }
  await b.commit();
  for (const c of S.clients) if (ids.includes(c.id)) c.category = to;
  if (S.client && ids.includes(S.client.id)) S.client.category = to;
}

/* ---------- single client ---------- */
function vClient() {
  const c = S.client || {};
  const tabs = [['master', 'Master data'], ['gst', `GST registrations${regsOf(c).length ? ` (${regsOf(c).length})` : ''}`], ['logins', 'Portal logins'], ['docs', 'Documents'], ['compliance', 'Compliance'], ['tasks', 'Tasks'], ['dsc', 'DSC'], ...(isAdmin() ? [['access', 'Client access']] : [])];
  return `
  ${isAdmin() ? `<button class="link back" data-act="${S.client?.exClient ? 'clientTab" data-t="ex' : 'go" data-v="clients'}">← ${S.client?.exClient ? 'Ex-clients' : isItrOnly(S.client || {}) && S.cid ? 'ITR clients' : 'All clients'}</button>` : ''}
  <section class="card head">
    <div class="row-between wrap">
      <div><h1>${esc(dispName(c) || 'New client')}</h1>
        <div class="chips">${S.cid && subName(c) && /^Prop\. /.test(subName(c)) ? `<span><b>${esc(subName(c))}</b></span>` : ''}${S.cid && c.exClient ? `<span class="cat ex">Ex-client since ${isoToDisp(c.exOn) || '—'}${c.exReason ? ' · ' + esc(c.exReason) : ''}</span>` : S.cid ? (isItrOnly(c) ? '<span class="cat itr">Individual – ITR only</span>' : '<span class="cat biz">Business client</span>') : ''}${c.tradeName && dispName(c) !== c.tradeName ? `<span>${esc(c.tradeName)}</span>` : ''}${c.constitution ? `<span>${esc(c.constitution)}</span>` : ''}
        ${c.pan ? `<span class="mono">PAN ${esc(c.pan)}</span>` : ''}${regsOf(c).length === 1 ? `<span class="mono">GSTIN ${esc(regsOf(c)[0].gstin)}</span>` : regsOf(c).length > 1 ? `<span>${regsOf(c).length} GSTINs · ${esc([...new Set(regsOf(c).map(r => r.state).filter(Boolean))].join(', '))}</span>` : ''}</div></div>
      <div class="btns">
        ${isAdmin() && S.cid && c.exClient ? `<button class="primary" data-act="exRestore" data-id="${S.cid}">Restore as active client</button>` : ''}
        ${isAdmin() && S.cid && !c.exClient ? `<button data-act="moveOne" data-to="${isItrOnly(c) ? 'business' : 'itr'}">Move to ${isItrOnly(c) ? 'Business clients' : 'ITR only'}</button>` : ''}
        ${isAdmin() && S.cid ? `<button class="primary wa" data-act="sendOpen">Send to client</button>` : ''}
        ${isAdmin() ? `<button class="primary" data-act="fromDoc" data-mode="update">Fill from document</button>` : ''}
        <button data-act="downloadClient">Download my data (Excel)</button>
      </div>
    </div>
    ${S.creds.length ? `<div class="quick"><span class="muted small">Quick login:</span>
      ${S.creds.map(cr => `<button class="sm pill" data-act="login" data-id="${cr.id}">${esc(portalByKey(cr.portal).short)}${cr.gstin && regsOf(c).length > 1 ? ' ' + esc(stateOf(cr.gstin) || cr.gstin.slice(0, 2)) : ''} ↗</button>`).join('')}</div>` : ''}
  </section>
  <div class="tabs">${tabs.map(([t, l]) => `<button class="${S.tab === t ? 'on' : ''}" data-act="tab" data-t="${t}">${l}</button>`).join('')}</div>
  <section class="card">${({ master: tMaster, logins: tLogins, docs: tDocs, compliance: tCompliance, access: tAccess, tasks: T.tClientTasks, gst: tGst, dsc: () => DSC.clientTab() })[S.tab]?.() || ''}</section>`;
}

function fieldInput([k, l, type, opts], v) {
  if (type === 'bool') return `<label class="chk"><input type="checkbox" name="${k}" ${v ? 'checked' : ''}> ${l}</label>`;
  let inp;
  if (type === 'select') inp = `<select name="${k}" ${k === 'constitution' ? 'data-change="consChange"' : ''}><option value=""></option>${opts.map(o => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  else if (type === 'textarea') inp = `<textarea name="${k}" rows="3">${esc(v)}</textarea>`;
  else if (type === 'date') inp = `<input type="date" name="${k}" value="${esc(v)}">`;
  else inp = `<input name="${k}" value="${esc(v)}" ${UPPER.has(k) ? 'class="mono up"' : ''}>`;
  return `<label class="${type === 'textarea' ? 'span2' : ''}">${l}${inp}</label>`;
}
function tMaster() {
  const c = S.client || {};
  if (!isAdmin()) {
    return `<dl class="dl">${formFields(c.constitution).filter(f => c[f[0]] !== undefined && c[f[0]] !== '' && f[0] !== 'notes' && !GST_KEYS.has(f[0])).map(([k, l, t]) => `<dt>${l}</dt><dd>${
      t === 'bool' ? (flagOn(c, k) ? 'Yes' : 'No') : t === 'date' ? isoToDisp(c[k]) : k === 'aadhaar' ? 'XXXX XXXX ' + esc(String(c[k]).slice(-4)) : esc(c[k]).replace(/\n/g, '<br>')}</dd>`).join('')}</dl>${DR.section()}`;
  }
  return `<form data-form="master" class="grid">
    ${formFields(c.constitution).filter(f => f[2] !== 'bool' && !GST_KEYS.has(f[0])).map(f => fieldInput(f, c[f[0]])).join('')}
    ${FIELDS.filter(f => f[2] !== 'bool' && !GST_KEYS.has(f[0]) && !formFields(c.constitution).some(x => x[0] === f[0]) && c[f[0]]).map(f => `<input type="hidden" name="${f[0]}" value="${esc(c[f[0]])}">`).join('')}
    <p class="span2 muted small">GSTINs are managed in the <a href="#" data-act="tab" data-t="gst">GST registrations</a> tab — add one per state.</p>
    <div class="span2 bools">${FIELDS.filter(f => f[2] === 'bool').map(f => fieldInput(f, flagOn(c, f[0]))).join('')}</div>
    <div class="span2 btns"><button class="primary">Save master data</button>
      ${S.cid && !S.client?.exClient ? `<button type="button" class="danger" data-act="exAsk">Move to ex-clients</button>` : ''}
      ${S.client?.exClient ? `<button type="button" class="danger" data-act="delClient">Delete permanently</button>` : ''}</div>
  </form>${DR.section()}`;
}

function tGst() {
  const regs = regsOf(S.client), adm = isAdmin();
  const creds = g => S.creds.filter(cr => cr.gstin === g || (!cr.gstin && cr.portal === 'gst' && regs.length === 1 && !S.creds.some(x => x.gstin)));
  return `
  <div class="row-between wrap"><h2>GST registrations</h2>
    ${adm ? `<div class="btns">${regs.some(r => r.gstin && r.status !== 'Cancelled') ? `<button data-act="freqCheck" data-cid="${S.cid}">Check filing frequency</button>${S.cid && GD.installed() ? `<button data-act="gdClient" data-id="${S.cid}" data-gstin="${esc(regs.find(r => r.gstin && r.status !== 'Cancelled').gstin)}" title="Sends this client's GSTINs and GST login to GST Desk and opens it">Open in GST Desk</button>` : ''}` : ''}<button class="primary" data-act="editReg">+ Add GSTIN</button><button data-act="fromDoc" data-mode="update">Add from GST certificate</button></div>` : ''}</div>
  <p class="muted small">One entry per GSTIN (state / branch). Each gets its own GSTR-1, GSTR-3B and annual return in the compliance calendar, and its own portal login.</p>
  ${S.cid ? '' : '<p class="warn">Save the master data first, then add registrations.</p>'}
  <table class="tbl"><thead><tr><th>State</th><th>GSTIN</th><th>Trade name / address</th><th>Filing</th><th>Since</th><th>Status</th><th>Logins</th>${adm ? '<th></th>' : ''}</tr></thead><tbody>
  ${regs.map(r => `<tr><td><b>${esc(r.state || stateOf(r.gstin))}</b>${r.label ? `<div class="muted tiny">${esc(r.label)}</div>` : ''}</td>
    <td class="mono nowrap">${esc(r.gstin)}</td>
    <td>${esc(r.tradeName)}<div class="muted tiny">${esc(r.address)}</div></td>
    <td>${esc(r.gstFreq || 'Monthly')}${r.freqChecked ? `<div class="muted tiny" title="${esc((r.freqTable || []).map(x => `${x.fy} Q${x.q}: ${x.freq}`).join('\n'))}">✓ portal ${isoToDisp(r.freqChecked)}</div>` : adm && r.gstin && r.status !== 'Cancelled' ? `<div><a href="#" class="tiny" data-act="freqCheck" data-cid="${S.cid}" data-gstin="${esc(r.gstin)}">Check on portal</a></div>` : ''}</td><td class="nowrap">${isoToDisp(r.regDate)}</td>
    <td>${r.status === 'Cancelled' ? '<span class="tag red">Cancelled</span>' : '<span class="tag green">Active</span>'}</td>
    <td class="nowrap">${creds(r.gstin).map(cr => `<button class="sm pill" data-act="login" data-id="${cr.id}">${esc(portalByKey(cr.portal).short)} ↗</button>`).join(' ') || (adm ? `<button class="sm" data-act="editCred" data-gstin="${esc(r.gstin)}">+ Login</button>` : '—')}</td>
    ${adm ? `<td class="nowrap"><button class="sm" data-act="editReg" data-id="${r.id}">Edit</button> <button class="sm danger" data-act="delReg" data-id="${r.id}">Delete</button></td>` : ''}</tr>`).join('')
    || `<tr><td colspan="8" class="muted empty">No GST registration.${adm ? ' Add a GSTIN or upload a GST certificate.' : ''}</td></tr>`}
  </tbody></table>`;
}
// an older single-GSTIN client: link its existing GST / E-Way Bill / E-Invoice logins to that GSTIN
async function tagLegacyCreds(cid, base) {
  if (!base || Array.isArray(base.gstRegs) || !base.gstin) return;
  for (const d of (await getDocs(collection(db, 'clients', cid, 'credentials'))).docs) {
    const c = d.data();
    if (GST_PORTALS.has(c.portal) && !c.gstin) await updateDoc(d.ref, { gstin: base.gstin });
  }
}
async function saveRegs(regs) {
  await tagLegacyCreds(S.cid, S.client);
  await updateDoc(doc(db, 'clients', S.cid), { ...regMirror(regs), updatedAt: serverTimestamp() });
  await loadClients(); await openClient(S.cid, 'gst'); render();
}

function tLogins() {
  const rows = S.creds.map(cr => {
    const p = portalByKey(cr.portal), shown = S.reveal.has(cr.id);
    return `<div class="cred">
      <div class="cred-h"><div><b>${esc(cr.label || p.name)}</b>${cr.gstin ? `<div class="muted tiny mono">${esc(regLabel(regsOf(S.client).find(r => r.gstin === cr.gstin) || { gstin: cr.gstin, state: stateOf(cr.gstin) }))}</div>` : ''}</div>
        <button class="primary sm" data-act="login" data-id="${cr.id}">Login ↗</button></div>
      <div class="kv"><span>User ID</span><code>${esc(cr.username)}</code><button class="icon" title="Copy" data-act="copy" data-v="u" data-id="${cr.id}">⧉</button></div>
      <div class="kv"><span>Password</span><code>${shown ? esc(cr.password) : '••••••••'}</code>
        <button class="icon" title="Show" data-act="reveal" data-id="${cr.id}">${shown ? '🙈' : '👁'}</button>
        <button class="icon" title="Copy" data-act="copy" data-v="p" data-id="${cr.id}">⧉</button></div>
      ${cr.notes ? `<div class="muted small">${esc(cr.notes)}</div>` : ''}
      ${cr.updatedAt ? `<div class="muted tiny">Updated ${fmtDate(cr.updatedAt.toDate?.())}</div>` : ''}
      ${isAdmin() ? `<div class="btns"><button class="sm" data-act="editCred" data-id="${cr.id}">Edit</button>
        <button class="sm danger" data-act="delCred" data-id="${cr.id}">Delete</button></div>` : ''}
    </div>`;
  }).join('');
  return `
  <div class="row-between wrap"><h2>Portal logins</h2>${isAdmin() ? `<button class="primary" data-act="editCred">+ Add login</button>` : ''}</div>
  ${extOn() ? '<p class="ok small">Autofill extension active — Login fills the user ID and password; you enter CAPTCHA/OTP.</p>'
    : `<p class="muted small">Login opens the portal and copies the password. Install the extension to fill both fields automatically.</p>${extCard(true)}`}
  <div class="creds">${rows || '<p class="muted empty">No logins saved.</p>'}</div>`;
}

function tDocs() {
  return `
  <div class="row-between wrap"><h2>Documents</h2>${isAdmin() && S.docs.length ? '<button class="wa primary" data-act="sendSelected">Send selected on WhatsApp / Email</button>' : ''}</div>
  ${isAdmin() ? `<div class="upload">
    <select id="docCat">${DOC_CATS.map(c => `<option>${c}</option>`).join('')}</select>
    <label class="filebtn">Upload files<input type="file" multiple data-change="uploadDocs" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.doc,.docx,.zip,.json"></label>
    <span class="muted small">Max 10 MB per file.</span></div>` : ''}
  <table class="tbl"><thead><tr>${isAdmin() ? '<th><input type="checkbox" data-change="docpickAll" title="Select all"></th>' : ''}<th>Document</th><th>Category</th><th>Size</th><th>Uploaded</th><th></th></tr></thead><tbody>
  ${S.docs.map(d => `<tr>${isAdmin() ? `<td><input type="checkbox" class="docpick" value="${d.id}"></td>` : ''}<td>${esc(d.name)}</td><td>${esc(d.category)}</td><td class="nowrap">${(d.size / 1024).toFixed(0)} KB</td>
    <td class="nowrap">${d.uploadedAt ? fmtDate(d.uploadedAt.toDate()) : ''}</td>
    <td class="nowrap"><button class="sm" data-act="dlDoc" data-id="${d.id}">Download</button>
    ${isAdmin() ? `<button class="sm danger" data-act="delDoc" data-id="${d.id}">Delete</button>` : ''}</td></tr>`).join('')
    || '<tr><td colspan="5" class="muted empty">No documents yet.</td></tr>'}
  </tbody></table>`;
}

function complianceRows() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const from = new Date(today.getFullYear(), today.getMonth() - 6, 1);
  const to = new Date(today.getFullYear(), today.getMonth() + 4, 0);
  return dueItems(S.client || {}, from, to).map(it => ({ ...it, f: filingFor(S.filings, it), overdue: it.due < today }));
}
function tCompliance() {
  const rows = complianceRows();
  return `
  <div class="row-between wrap"><h2>Compliance calendar</h2><span class="muted small">Last 6 months and next 3 months, based on master data</span></div>
  <table class="tbl"><thead><tr><th>Due</th><th>Return / form</th><th>Period</th><th>Status</th><th></th></tr></thead><tbody>
  ${rows.map(r => {
    const filed = r.f?.status in DONE_ST;
    const st = filed ? (r.f.status === 'na' ? '<span class="tag">Not required</span>' : `<span class="tag green">${r.f.paid ? 'Paid' : 'Filed'} ${r.f.filedOn ? isoToDisp(r.f.filedOn) : ''}</span>${r.f.amount ? `<div class="muted tiny">₹${(+r.f.amount).toLocaleString('en-IN')}</div>` : ''}${r.f.ack ? `<div class="muted tiny mono">${esc(r.f.ack)}</div>` : ''}`)
      : r.overdue ? (r.note === 'Optional' ? '<span class="tag">Not filed</span>' : '<span class="tag red">Overdue</span>') : '<span class="tag amber">Pending</span>';
    return `<tr><td class="nowrap">${fmtDate(r.due)}</td><td>${esc(r.form)}${r.note ? ` <span class="tag">${esc(r.note)}</span>` : ''}</td>
      <td>${esc(r.period)}</td><td>${st}</td>
      <td>${isAdmin() ? (filed ? `<button class="sm" data-act="unfile" data-key="${r.key}" data-alt="${r.altKey || ''}">Undo</button>`
        : `${G1.button({ ...r, c: { ...S.client, id: S.cid } })} <button class="sm" data-act="markFiled" data-cid="${S.cid}" data-key="${r.key}">${isPayKey(r.key) ? 'Mark paid' : 'Mark filed'}</button>`) : (!filed && isPayKey(r.key) ? `<button class="sm primary" data-act="markFiled" data-cid="${S.cid}" data-key="${r.key}">Upload challan</button>` : '')}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="muted empty">Add GST registrations, constitution and the applicability ticks in master data to see due dates.</td></tr>'}
  </tbody></table>
  <p class="muted small">Statutory due dates; government extensions are not applied automatically.</p>`;
}

function tAccess() {
  if (LOCAL) return `<h2>Client access</h2><p class="muted">Client logins switch on once the app is connected to Firebase. Until then, use “Download my data (Excel)” to send a client their master data, portal logins and compliance status.</p>`;
  const users = S.client?.portalUsers || [];
  return `
  <h2>Client access</h2>
  <p class="muted small">Give the client a login to this portal. They will see only their own master data, portal logins, documents and compliance status (read-only) and can download them.</p>
  <table class="tbl"><thead><tr><th>Login email</th><th>Status</th><th></th></tr></thead><tbody>
  ${users.map(u => `<tr><td>${esc(u.email)}</td><td>${u.revoked ? '<span class="tag red">Revoked</span>' : '<span class="tag green">Active</span>'}</td>
    <td class="nowrap">${u.revoked ? `<button class="sm" data-act="restoreAccess" data-uid="${u.uid}">Restore</button>`
      : `<button class="sm" data-act="resetPw" data-email="${esc(u.email)}">Send password reset</button>
         <button class="sm danger" data-act="revoke" data-uid="${u.uid}">Revoke</button>`}</td></tr>`).join('')
    || '<tr><td colspan="3" class="muted empty">No client login yet.</td></tr>'}
  </tbody></table>
  <form data-form="newClientLogin" class="grid narrow">
    <label>Client email<input name="email" type="email" required value="${esc(S.client?.email || '')}"></label>
    <label>Temporary password<input name="pw" required minlength="8" value="${genPw()}"></label>
    <div class="span2"><button class="primary">Create client login</button>
    <span class="muted small">Share the email and temporary password with the client; they can change it with “Forgot password”.</span></div>
  </form>`;
}
function genPw() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#';
  return Array.from(crypto.getRandomValues(new Uint32Array(10)), x => a[x % a.length]).join('');
}

/* ---------- excel import ---------- */
const XL_FIELDS = [
  ['Client Code', 'code'], ['Legal Name', 'name'], ['Trade Name', 'tradeName'], ['Constitution', 'constitution'],
  ['PAN', 'pan'], ['GSTIN', 'gstin'], ['TAN', 'tan'], ['CIN/LLPIN', 'cin'], ['DOB/DOI (DD-MM-YYYY)', 'doi'],
  ['GST Reg Date (DD-MM-YYYY)', 'gstRegDate'], ['Aadhaar', 'aadhaar'], ['Email', 'email'], ['Mobile', 'mobile'],
  ['Address', 'address'], ['State', 'state'], ['PIN', 'pincode'],
  ['GST Filing (Monthly/QRMP/Composition/Not registered)', 'gstFreq'],
  ['TDS (Y/N)', 'tds'], ['EPF (Y/N)', 'epf'], ['ESIC (Y/N)', 'esic'], ['PT (Y/N)', 'pt'], ['LWF (Y/N)', 'lwf'], ['Tax Audit (Y/N)', 'audit'], ['Advance Tax (Y/N)', 'advTax'],
  ['Partners/Directors', 'people'], ['Notes', 'notes'],
];
const XL_PORTALS = PORTALS.filter(p => p.key !== 'other');
const xlHeaders = () => [...XL_FIELDS.map(x => x[0]), ...XL_PORTALS.flatMap(p => [`${p.short} User`, `${p.short} Password`])];
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BOOLS = new Set(['tds', 'epf', 'esic', 'pt', 'lwf', 'audit', 'advTax']);

function vImport() {
  const r = S.importRows;
  return `${DR.bulkCard()}
  <section class="card">
    <h2>Import clients from Excel</h2>
    <ol class="steps">
      <li><button data-act="xlTemplate">Download the template</button> — one row per GSTIN. For a client with several states, add one row per GSTIN with the same PAN; they are combined into one client.</li>
      <li>Fill master data and the user ID / password columns for each portal. Leave blanks where not applicable.</li>
      <li>Upload it below. Existing clients are matched by PAN, then GSTIN, then client code, and updated (new GSTINs are added); others are created.</li>
    </ol>
    <label class="filebtn">Choose Excel file<input type="file" accept=".xlsx,.xls,.csv" data-change="xlFile"></label>
    <p class="muted small">Tip: “Export all” on the Clients page produces the same format — use it as a backup or to bulk-edit and re-import.</p>
    ${r ? `<hr><p><b>${r.length}</b> client(s) found: <b>${r.filter(x => x._match).length}</b> will update existing clients, <b>${r.filter(x => !x._match).length}</b> will be new. Rows with the same PAN are combined into one client with several GSTINs.</p>
      <table class="tbl"><thead><tr><th>Name</th><th>PAN</th><th>GSTINs</th><th>Logins</th><th>Action</th></tr></thead><tbody>
      ${r.slice(0, 300).map(x => `<tr><td>${esc(x.f.name)}</td><td class="mono">${esc(x.f.pan)}</td>
        <td>${x.regs.map(g => `<div class="mono small">${esc(g.gstin)} <span class="muted">${esc(g.state)}</span></div>`).join('') || '—'}</td>
        <td>${x.creds.map(c => portalByKey(c.portal).short + (c.gstin && x.regs.length > 1 ? ' ' + esc(stateOf(c.gstin) || '') : '')).join(', ')}</td><td>${x._match ? 'Update' : 'New'}</td></tr>`).join('')}
      </tbody></table>
      <button class="primary" data-act="xlImport">Import ${r.length} client(s)</button>` : ''}
  </section>`;
}

// create tasks for due returns that don't have one yet (runs in the background, then refreshes the screen)
function autoTasks() {
  setTimeout(() => DSC.loadAll().then(() => { if (S.view === 'dashboard') render(); }).catch(() => {}), 1500);
  setTimeout(() => T.autoSync().then(n => { if (n) { render(); toast(`${n} new task(s) created for returns falling due`); } }).catch(e => console.warn('autoTasks', e)), 300);
}
/* ---------- reminders to clients on WhatsApp / email ---------- */
const WA_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2A9.7 9.7 0 0 0 3.6 16.8L2.3 21.7l5-1.3A9.7 9.7 0 1 0 12 2.2Zm0 17.7a8 8 0 0 1-4.1-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8 8 0 1 1 12 19.9Zm4.4-6c-.2-.1-1.4-.7-1.7-.8-.2-.1-.4-.1-.5.1l-.8 1c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.5-.4h-.5a.9.9 0 0 0-.7.3 2.8 2.8 0 0 0-.9 2.1 4.9 4.9 0 0 0 1 2.6 11.2 11.2 0 0 0 4.3 3.8c1.6.7 2.2.7 3 .6a2.5 2.5 0 0 0 1.7-1.2 2 2 0 0 0 .1-1.2c0-.1-.2-.2-.4-.3Z"/></svg>';
const MAIL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/></svg>';
const waNum = s => { const d = String(s || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d.replace(/^0+/, ''); };
// Open a portal with a saved login: the extension fills ID + password, otherwise the password is copied.
function loginWith(c) {
  const url = c.url || portalByKey(c.portal).url;
  if (!url) return toast('No login URL saved for this portal. Edit the login and add one.');
  if (extOn()) {
    window.postMessage({ type: 'CAPM_LOGIN', url, username: c.username || '', password: c.password || '', extra: { tan: S.client?.tan || '' } }, location.origin);
    toast('Opening portal — user ID and password will fill. Enter CAPTCHA/OTP to sign in.', 5000);
  } else {
    navigator.clipboard.writeText(c.password || '').catch(() => {});
    window.open(url, '_blank', 'noopener');
    toast(`Password copied. User ID: ${c.username || '—'}`, 6000);
  }
}
// GST login of a client for one GSTIN (falls back to the only GST login, then to the plain portal page)
async function gstCred(cid, gstin) {
  const list = (await getDocs(collection(db, 'clients', cid, 'credentials'))).docs.map(d => ({ id: d.id, ...d.data() })).filter(x => x.portal === 'gst');
  return list.find(x => x.gstin === gstin) || (list.length === 1 ? list[0] : list.find(x => !x.gstin)) || null;
}
async function gstLogin(cid, gstin) {
  const c = await gstCred(cid, gstin);
  if (c) return loginWith(c);
  window.open(portalByKey('gst').url, '_blank', 'noopener');
  toast('No GST login saved for this GSTIN — sign in on the portal yourself.', 6000);
}
function remindBtns(cid, key) {
  const c = S.clients.find(x => x.id === cid) || {};
  const last = (c.reminders || []).filter(r => (r.keys || []).includes(key)).pop();
  return `<span class="rbtns"><button class="rb wa ${c.mobile ? '' : 'off'}" data-act="remind" data-cid="${cid}" data-keys="${esc(key)}" data-via="wa" title="${c.mobile ? 'WhatsApp ' + esc(c.mobile) : 'No mobile saved — add one when sending'}">${WA_ICON}</button><button class="rb em ${c.email ? '' : 'off'}" data-act="remind" data-cid="${cid}" data-keys="${esc(key)}" data-via="mail" title="${c.email ? 'Email ' + esc(c.email) : 'No email saved — add one when sending'}">${MAIL_ICON}</button></span>${last ? `<span class="rlast" title="Last reminder">${isoToDisp(isoLocalD(new Date(last.at)))} · ${last.via === 'wa' ? 'WhatsApp' : 'Email'}</span>` : ''}`;
}
// pending returns for a client, by key (works for GST "@GSTIN" keys too)
function pendingFor(cid, keys) {
  const c = S.clients.find(x => x.id === cid); const y = new Date().getFullYear();
  return dueItems(c, new Date(y - 2, 0, 1), new Date(y + 1, 11, 31)).filter(it => keys.includes(it.key) || (it.altKey && keys.includes(it.altKey)));
}
function reminderText(c, items, dataReq) {
  const need = BS.dataLines(c);
  const L = [`Dear ${c.name || 'Sir/Madam'},`, '', dataReq && need.length ? 'To keep your accounts and returns up to date, please share the following:' : !items.length ? 'Gentle reminder from our side regarding your pending work.' : items.length > 1 ? 'Gentle reminder — the following are due:' : 'Gentle reminder — the following is due:', ''];
  if (dataReq && need.length) { for (const n of need) L.push(`• ${n}`); if (items.length) L.push('', items.length > 1 ? 'Also due:' : 'Also due:'); }
  const docs = new Set();
  for (const it of items) {
    const late = it.due < dayStart(new Date());
    L.push(`• ${it.form}${it.gstin ? ` (GSTIN ${it.gstin})` : ''} for ${it.period} — due ${fmtDate(it.due)}${late ? ' (overdue)' : ''}`);
    for (const d of T.docsFor(c.id, it.key)) docs.add(d);
  }
  if (docs.size) { L.push('', 'Please share the following at the earliest:'); for (const d of docs) L.push(`  – ${d}`); }
  if (!dataReq && need.length) { L.push('', 'Data pending for your books:'); for (const n of need) L.push(`  – ${n}`); }
  L.push('', 'If already shared, kindly ignore this message.', '', 'Regards,', S.firm || '', S.profile?.name && S.profile.name !== S.firm ? S.profile.name : '');
  return L.filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n').trim();
}
function openReminder(cid, keys, via, dataReq) {
  const c = S.clients.find(x => x.id === cid); const items = pendingFor(cid, keys);
  S.remind = { cid, keys };
  modal(`<h2>${dataReq ? 'Request data' : 'Send reminder'} — ${esc(c.name)}</h2>${(() => { const r = lastReminder(c); return r ? `<p class="muted small">Last reminder: ${isoToDisp(r.at.slice(0, 10))} on ${r.via === 'wa' ? 'WhatsApp' : 'email'}${r.to ? ' to ' + esc(r.to) : ''}</p>` : '<p class="muted small">No reminder sent to this client yet.</p>'; })()}
    <div class="grid">
      <label>WhatsApp number<input id="rPhone" value="${esc(c.mobile || '')}" placeholder="10-digit mobile"></label>
      <label>Email<input id="rEmail" type="email" value="${esc(c.email || '')}" placeholder="client@example.com"></label>
      ${!c.mobile || !c.email ? '<label class="chk span2"><input type="checkbox" id="rSave" checked> Save the number / email to this client</label>' : ''}
      <label class="span2">Message<textarea id="rMsg" rows="12">${esc(reminderText(c, items, dataReq))}</textarea></label>
    </div>
    <div class="btns mt"><button class="primary wa" data-act="remindSend" data-via="wa">${WA_ICON} Send on WhatsApp</button>
      <button data-act="remindSend" data-via="gmail">${MAIL_ICON} Send with Gmail</button><button data-act="remindSend" data-via="mail">Email app</button>
      <button data-act="remindCopy">Copy message</button><button data-act="closeModal">Cancel</button></div>`);
  setTimeout(() => document.querySelector(via === 'mail' ? '#rEmail' : '#rPhone')?.focus(), 50);
}
async function remindSend(via) {
  const { cid, keys } = S.remind, c = S.clients.find(x => x.id === cid);
  const phone = $('#rPhone').value.trim(), email = $('#rEmail').value.trim(), text = $('#rMsg').value;
  const subject = `Reminder: ${[...new Set(pendingFor(cid, keys).map(i => `${baseForm(i.form)} ${i.period}`))].join(', ')} — ${S.firm || ''}`;
  if (via === 'wa') { if (waNum(phone).length < 11) throw new Error('Enter the client\'s WhatsApp number.'); window.open(`https://wa.me/${waNum(phone)}?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); }
  else { if (!email) throw new Error('Enter the client\'s email.');
    if (via === 'gmail') window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`, '_blank', 'noopener');
    else location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`; }
  const rec = { at: new Date().toISOString(), by: S.profile?.email || '', via: via === 'wa' ? 'wa' : 'mail', to: via === 'wa' ? phone : email, keys };
  const upd = { reminders: arrayUnion(rec) };
  if ($('#rSave')?.checked) { if (phone && !c.mobile) upd.mobile = phone; if (email && !c.email) upd.email = email; }
  await updateDoc(doc(db, 'clients', cid), upd);
  c.reminders = [...(c.reminders || []), rec]; if (upd.mobile) c.mobile = upd.mobile; if (upd.email) c.email = upd.email;
  for (const k of keys) await T.logReminder(cid, k, `Reminder sent on ${via === 'wa' ? 'WhatsApp' : 'email'} to ${rec.to}`);
  closeModal(); render();
}
// a whole compliance group: one row per client, each with its own WhatsApp / email button
function openBulkRemind(name) {
  const rows = dueRows({ back: 365, ahead: 62, history: S.dueF?.history }).filter(r => baseForm(r.form) === name);
  const by = new Map(); for (const r of rows) (by.get(r.c.id) || by.set(r.c.id, []).get(r.c.id)).push(r.key);
  S.bulkRem = [...by.entries()];
  modal(`<h2>Remind everyone pending — ${esc(name)}</h2>
    <p class="muted small">WhatsApp can't send in bulk from a website, so each button opens WhatsApp (or email) with that client's message ready. Rows turn green once sent.</p>
    <div class="bulkrem">${S.bulkRem.map(([cid, keys]) => { const c = S.clients.find(x => x.id === cid); return `<div class="br-row" id="br_${cid}"><span><b>${esc(c.name)}</b><small>${esc(c.mobile || 'no mobile')} · ${esc(c.email || 'no email')}</small></span>
      <span class="rbtns"><button class="rb wa ${c.mobile ? '' : 'off'}" data-act="remindQuick" data-cid="${cid}" data-via="wa" title="WhatsApp">${WA_ICON}</button><button class="rb em ${c.email ? '' : 'off'}" data-act="remindQuick" data-cid="${cid}" data-via="gmail" title="Gmail">${MAIL_ICON}</button><button class="sm" data-act="remind" data-cid="${cid}" data-keys="${esc(keys.join(','))}" data-via="wa">Edit…</button></span></div>`; }).join('')}</div>
    <div class="btns mt"><button data-act="closeModal">Done</button></div>`);
}

// personal reminders ("call X about pending bills on 10 Nov 4 pm") are kept as tasks of kind 'reminder'
function todoForm() {
  modal(`<h2>Add a to-do</h2><form data-form="todoSave" class="grid">
    <label class="span2">Work<input name="title" required placeholder="e.g. Collect October bank statement, file ROC change, prepare CMA data"></label>
    <label class="span2">Client (optional)<input name="c" list="todoClients" placeholder="Type a name, PAN or GSTIN" autocomplete="off"></label>
    <datalist id="todoClients">${S.clients.map(c => `<option value="${esc(c.name)}${c.pan ? ' · ' + esc(c.pan) : ''}">`).join('')}</datalist>
    <label>Due date<input type="date" name="due" value="${todayISO()}"></label>
    <label>For<select name="assignee"><option value="">Me</option>${(S.wf?.staff || []).map(x => `<option>${esc(x)}</option>`).join('')}</select></label>
    <label>Priority<select name="priority"><option>Normal</option><option>High</option><option>Urgent</option><option>Low</option></select></label>
    <label class="span2">Note<textarea name="note" rows="2" placeholder="Details (optional)"></textarea></label>
    <div class="span2 btns"><button class="primary">Save to-do</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
  setTimeout(() => document.querySelector('[name=title]')?.focus(), 50);
}
function reminderForm() {
  const tm = new Date(); tm.setDate(tm.getDate() + 1);
  modal(`<h2>Add a reminder</h2><form data-form="fabReminder" class="grid">
    <label class="span2">Remind me to<input name="title" required placeholder="e.g. Call for October purchase bills, collect DSC, follow up on fees"></label>
    <label class="span2">Client (optional)<input name="c" list="remClients" placeholder="Type a name, PAN or GSTIN" autocomplete="off"></label>
    <datalist id="remClients">${S.clients.map(c => `<option value="${esc(c.name)}${c.pan ? ' · ' + esc(c.pan) : ''}">`).join('')}</datalist>
    <label>Date<input type="date" name="due" value="${isoLocalD(tm)}" required></label>
    <label>Time<input type="time" name="time" value="10:00"></label>
    <label>For<select name="assignee"><option value="">Me</option>${(S.wf?.staff || []).map(x => `<option>${esc(x)}</option>`).join('')}</select></label>
    <label>Priority<select name="priority"><option>Normal</option><option>High</option><option>Urgent</option><option>Low</option></select></label>
    <label class="span2">Note<textarea name="note" rows="2" placeholder="Anything to remember"></textarea></label>
    <div class="span2 btns"><button class="primary">Save reminder</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
}
const pickClient = v => { const s = (v || '').trim().toLowerCase(); if (!s) return null; const nm = s.split(' · ')[0];
  return S.clients.find(c => c.name?.toLowerCase() === nm) || S.clients.find(c => [c.pan, c.gstin, ...(c.gstins || [])].some(x => x && s.includes(x.toLowerCase()))) || S.clients.find(c => c.name?.toLowerCase().includes(nm)); };

/* ---------- compliances: pick a compliance / task, tick the clients it applies to ---------- */
// type 'flag' = client opt-in flag (drives the calendar); 'auto' = applies by law (GSTIN / constitution), can be switched off per client;
// 'service' = work you do that has no statutory due date (stored in client.services)
const COMPS = [
  { id: 'GSTR1', name: 'GSTR-1 / IFF', type: 'auto', codes: ['GSTR1', 'IFF'], grp: 'GST' },
  { id: 'GSTR3B', name: 'GSTR-3B (incl. tax payment)', type: 'auto', codes: ['GSTR3B', 'PMT06'], grp: 'GST' },
  { id: 'CMP08', name: 'CMP-08 (composition)', type: 'auto', codes: ['CMP08'], grp: 'GST' },
  { id: 'GSTR9', name: 'GSTR-9 annual return', type: 'auto', codes: ['GSTR9'], grp: 'GST' },
  { id: 'GSTR4', name: 'GSTR-4 annual return', type: 'auto', codes: ['GSTR4'], grp: 'GST' },
  { id: 'ITR', name: 'Income tax return', type: 'auto', codes: ['ITR'], grp: 'Income tax' },
  { id: 'audit', name: 'Tax audit (3CD)', type: 'flag', flag: 'audit', grp: 'Income tax' },
  { id: 'advTax', name: 'Advance tax', type: 'flag', flag: 'advTax', grp: 'Income tax' },
  { id: 'tds', name: 'TDS / TCS (payment & returns)', type: 'flag', flag: 'tds', grp: 'TDS' },
  { id: 'epf', name: 'EPF (ECR & payment)', type: 'flag', flag: 'epf', grp: 'Labour law' },
  { id: 'esic', name: 'ESIC contribution', type: 'flag', flag: 'esic', grp: 'Labour law' },
  { id: 'pt', name: 'Professional tax (PT)', type: 'flag', flag: 'pt', grp: 'Labour law' },
  { id: 'lwf', name: 'Labour welfare fund (LWF)', type: 'flag', flag: 'lwf', grp: 'Labour law' },
  { id: 'PAYROLL', name: 'Monthly payroll processing', type: 'service', grp: 'Labour law' },
  { id: 'SHOPS', name: 'Shops & Establishment registration / renewal', type: 'service', grp: 'Labour law' },
  { id: 'CLRA', name: 'Contract Labour (CLRA) returns', type: 'service', grp: 'Labour law' },
  { id: 'AOC4', name: 'AOC-4 (financials)', type: 'auto', codes: ['AOC4'], grp: 'ROC' },
  { id: 'MGT7', name: 'MGT-7 / 7A', type: 'auto', codes: ['MGT7'], grp: 'ROC' },
  { id: 'DPT3', name: 'DPT-3', type: 'auto', codes: ['DPT3'], grp: 'ROC' },
  { id: 'DIR3', name: 'DIR-3 KYC', type: 'auto', codes: ['DIR3'], grp: 'ROC' },
  { id: 'MSME1', name: 'MSME-1', type: 'auto', codes: ['MSME1'], grp: 'ROC' },
  { id: 'LLP11', name: 'LLP Form 11', type: 'auto', codes: ['LLP11'], grp: 'ROC' },
  { id: 'LLP8', name: 'LLP Form 8', type: 'auto', codes: ['LLP8'], grp: 'ROC' },
  { id: 'BOOKS', name: 'Monthly accounting', type: 'service', grp: 'Other work' },
  { id: 'FS', name: 'Finalisation of accounts', type: 'service', grp: 'Other work' },
  { id: 'GEN', name: 'General work', type: 'service', grp: 'Other work' },
];
const compById = id => COMPS.find(x => x.id === id) || ((x => x && { ...x, type: 'service', custom: true })((S.customComps || []).find(x => x.id === id))) || (id.startsWith('svc:') ? { id, name: id.slice(4), type: 'service', grp: 'Other work' } : null);
// clients the law makes it possible for (ignoring this client's own switch-offs)
const compEligible = (cp, c) => {
  if (cp.type !== 'auto') return true;
  const y = new Date().getFullYear(), its = dueItems({ ...c, off: [] }, new Date(y - 1, 0, 1), new Date(y + 1, 11, 31));
  return its.some(i => cp.codes.includes(codeOf(i.key)));
};
const compOn = (cp, c) => cp.type === 'flag' ? flagOn(c, cp.flag) && !isItrOnly(c)
  : cp.type === 'service' ? (c.services || []).includes(cp.id)
  : compEligible(cp, c) && !cp.codes.some(k => (c.off || []).includes(k));
function vComps() {
  const custom = (S.customComps || []).map(x => ({ ...x, type: 'service', custom: true }));
  const svcExtra = [...new Set(S.clients.flatMap(c => c.services || []).filter(x => x.startsWith('svc:') && !custom.some(k => k.id === x)))].map(compById);
  const all = [...COMPS, ...custom, ...svcExtra];
  const cnt = cp => S.clients.filter(c => compOn(cp, c)).length;
  const groups = [...new Set(all.map(x => x.grp))];
  const sel = S.compSel && compById(S.compSel);
  return `
  <section class="card">
    <div class="row-between wrap"><h2>Compliances &amp; work</h2><button class="sm" data-act="compNew" data-grp="">+ New group / compliance</button></div>
    <p class="muted small">Click a compliance or task to see and tick the clients it applies to. The due-dates calendar and task generation follow these ticks.</p>
    ${groups.map(g => `<h3 class="cgrp">${esc(g)}</h3><div class="cbtns">${all.filter(x => x.grp === g).map(cp => `
      <button class="compbtn ${S.compSel === cp.id ? 'on' : ''} ${cp.custom ? 'custom' : ''}" data-act="compOpen" data-id="${esc(cp.id)}" title="${cp.custom ? esc(freqText(cp)) : ''}"><span>${esc(cp.name)}</span><b>${cnt(cp)}</b></button>`).join('')}
      <button class="compadd" data-act="compNew" data-grp="${esc(g)}" title="Add a compliance or work under ${esc(g)}">+ Add</button></div>`).join('')}
  </section>
  ${sel ? compPanel(sel) : ''}`;
}
function compPanel(cp) {
  const q = (S.compQ || '').toLowerCase(), cf = Array.isArray(S.compCons) ? S.compCons : [];
  const elig = S.clients.filter(c => !c.exClient && compEligible(cp, c) && !(cp.type === 'flag' && isItrOnly(c)));
  const pick = S.compPick ||= new Set(elig.filter(c => compOn(cp, c)).map(c => c.id));
  const shown = elig.filter(c => (!cf.length || cf.includes(c.constitution || 'Not set')) && (!q || [c.name, c.tradeName, c.pan, c.gstin].some(v => (v || '').toLowerCase().includes(q))))
    .sort((a, b) => dispName(a).localeCompare(dispName(b)));
  const notElig = S.clients.length - elig.length;
  const why = cp.type === 'auto' ? `Only clients for whom ${esc(cp.name)} can arise are listed (GSTIN / filing type / constitution)${notElig ? ` — ${notElig} others don't qualify` : ''}.`
    : cp.type === 'flag' ? `Ticking switches on ${esc(cp.name)} in the client's compliance calendar.${cp.id === 'pt' ? ' Due dates follow the state in the client\'s address; states without PT (e.g. UP, Delhi, Haryana, Rajasthan) get no PT dates.' : cp.id === 'lwf' ? ' Monthly, half-yearly or annual depending on the client\'s state.' : ''}${notElig ? ` ITR-only clients (${notElig}) are excluded.` : ''}`
    : cp.custom && cp.freq && cp.freq !== 'none' ? `${esc(freqText(cp))}. Ticked clients get it in their compliance calendar, on Due dates and as tasks.`
    : 'Work without a statutory due date. Use "Create tasks" to raise a task for every ticked client.';
  return `<section class="card" id="compPanel">
    <div class="row-between wrap"><h2>${esc(cp.name)} <span class="muted">(${pick.size} of ${elig.length} ticked)</span></h2>
      <div class="btns"><button class="primary" data-act="compSave">Save</button>
        <button data-act="compTasks">Create tasks for ticked clients…</button>${cp.custom ? `<button data-act="compNew" data-edit="${esc(cp.id)}">Edit</button><button class="danger" data-act="compDel" data-id="${esc(cp.id)}">Delete</button>` : ''}<button data-act="compClose">Close</button></div></div>
    <p class="muted small">${why}</p>
    <div class="filters">
      <input id="compQ" placeholder="Search client, PAN, GSTIN…" value="${esc(S.compQ || '')}">
      ${(() => { const kinds = [...new Set(elig.map(c => c.constitution || 'Not set'))].sort(), n = k => elig.filter(c => (c.constitution || 'Not set') === k).length;
        return `<details class="msel" ${S.compConsOpen ? 'open' : ''}><summary>${cf.length ? `Constitution: <b>${esc(cf.length > 2 ? `${cf.length} selected` : cf.join(', '))}</b>` : 'All constitutions'}</summary>
          <div class="msel-pop"><label class="msel-all"><input type="checkbox" data-change="compConsT" value="__all" ${!cf.length ? 'checked' : ''}> All constitutions</label>
          ${kinds.map(k => `<label><input type="checkbox" data-change="compConsT" value="${esc(k)}" ${cf.includes(k) ? 'checked' : ''}> ${esc(k)} <span class="muted">${n(k)}</span></label>`).join('')}</div></details>`; })()}
      <button class="sm" data-act="compAll" data-v="1">Tick all shown</button><button class="sm" data-act="compAll" data-v="">Untick all shown</button>
    </div>
    <div class="cgrid">${shown.map(c => `<label class="cpick ${pick.has(c.id) ? 'on' : ''}"><input type="checkbox" data-change="compPick" value="${c.id}" ${pick.has(c.id) ? 'checked' : ''}>
      <span><b>${esc(c.name)}</b><span class="muted tiny">${esc(c.constitution || '')}${c.pan ? ' · ' + esc(c.pan) : ''}${regsOf(c).length ? ' · ' + regsOf(c).length + ' GSTIN' : ''}</span></span></label>`).join('') || '<p class="muted">No clients match.</p>'}</div>
  </section>`;
}
const freqText = cp => !cp.freq || cp.freq === 'none' ? 'No due date' : cp.freq === 'annual' ? `Yearly, due ${cp.day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][(+cp.month || 4) - 1]}`
  : `${({ monthly: 'Monthly', quarterly: 'Quarterly', halfyearly: 'Half-yearly' })[cp.freq]}, due on the ${cp.day}${['th', 'st', 'nd', 'rd'][(cp.day % 10 > 3 || [11, 12, 13].includes(+cp.day)) ? 0 : cp.day % 10]} of the ${+cp.lag ? `${+cp.lag + 1}${+cp.lag === 1 ? 'nd' : 'rd'} month` : 'month'} after the period`;
async function compSave(cp) {
  const pick = S.compPick; let b = writeBatch(db), n = 0, changed = 0;
  for (const c of S.clients) {
    if (!compEligible(cp, c) || (cp.type === 'flag' && isItrOnly(c))) continue;
    const want = pick.has(c.id); if (want === compOn(cp, c)) continue;
    let upd;
    if (cp.type === 'flag') upd = { [cp.flag]: want };
    else if (cp.type === 'service') { const sv = new Set(c.services || []); want ? sv.add(cp.id) : sv.delete(cp.id); upd = { services: [...sv] }; }
    else { const off = new Set(c.off || []); for (const k of cp.codes) want ? off.delete(k) : off.add(k); upd = { off: [...off] }; }
    b.update(doc(db, 'clients', c.id), { ...upd, updatedAt: serverTimestamp() }); Object.assign(c, upd); changed++;
    if (S.client?.id === c.id) Object.assign(S.client, upd);
    if (++n % 400 === 0) { await b.commit(); b = writeBatch(db); }
  }
  await b.commit(); return changed;
}

/* ---------- settings ---------- */
// CA Desk Helper Chrome extension: download + install steps, shown in Settings and wherever a feature needs it
const EXT_VER = '1.7.0';
const extAtLeast = v => { const x = extVer(); return !!x && !newer(v, x); };
const extVer = () => document.documentElement.dataset.capmVer || (document.documentElement.dataset.capmTally === '1' ? '1.1.0' : extOn() ? '1.0.0' : '');
const extCard = (compact = false) => {
  // One combined extension now: "CA Desk Suite" = GST Desk + the CA Desk portal helper (login autofill, Tally link, GSTR-1 autopilot, filing frequency)
  const v = extVer(), suite = document.documentElement.dataset.capmSuite === '1';
  const status = suite ? `<span class="tag green">Installed · v${esc(v)}</span>` : v ? `<span class="tag amber">Old CA Desk Helper v${esc(v)} – replace with CA Desk Suite</span>` : '<span class="tag">Not installed</span>';
  if (compact) return `<div class="ext-card compact"><div class="row-between wrap"><div><b>CA Desk Suite</b> — Chrome extension ${status}</div>
    <div class="btns"><button class="sm ${suite ? '' : 'primary'}" data-act="gdToSettings">${suite ? 'Details' : v ? 'Replace in Settings' : 'Install in Settings'}</button></div></div></div>`;
  return `${v && !suite ? `<p class="warn small">You have the older, separate <b>CA Desk Helper</b> (v${esc(v)}). Its features are now inside <b>CA Desk Suite</b>. Set up CA Desk Suite below, then remove <b>CA Desk Helper</b> in chrome://extensions.</p>` : ''}
    ${GD.installCard()}
    <p class="muted small mt">One Chrome extension for everything – nothing to install on the computer. <b>GST Desk</b> (client master linked with your Masters, GST registration filling, bulk GSTR-1/2B/3B downloads, import from GST portal, Tally &amp; GST work, GSTR-1 upload) and the <b>portal helper</b> – fills the user ID and password on GST, Income Tax, TRACES, MCA, EPFO and ESIC when you click Login (you type the CAPTCHA/OTP), lets CA Desk read from Tally and checks filing frequency. It only runs on CA Desk and those portals and never changes Tally data unless you approve entries in CA Desk.</p>`;
};
// Settings: one page with a tab per module – opens on the module you are in; every module's settings reachable from anywhere
const SET_TABS = [['general', 'General'], ['crm', 'CA Desk (CRM)'], ['gst', 'GST Desk']];
const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
// Other CA firms using CA Desk on your Firebase (only you, the host, see this). Each firm sees only its own data.
function firmsCard() {
  if (!S.firms) { S.firms = []; getDocs(M.collection(db, 'firms')).then(q => { S.firms = q.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || '').localeCompare(b.name || '')); if (S.view === 'settings') render(); }).catch(e => { S.firmsErr = e.message; render(); }); }
  return `<section class="card"><h2>Other CA firms</h2>
    <p class="muted small">Give another CA firm its own CA Desk on your Firebase. They sign in with the email you enter here (Google or email + password) and see only their own clients – never yours, and you work only in yours.</p>
    ${S.firmsErr ? `<p class="warn small">${esc(S.firmsErr)} – publish the latest firestore.rules in the Firebase console (Firestore → Rules).</p>` : ''}
    ${S.firms.length ? `<table class="tbl"><thead><tr><th>Firm</th><th>Owner login</th><th>Added</th><th></th></tr></thead><tbody>${S.firms.map(f => `<tr class="${f.disabled ? 'muted' : ''}"><td><b>${esc(f.name)}</b></td><td>${esc(f.ownerName || '')}<div class="small muted">${esc(f.ownerEmail || '')}</div></td><td class="small">${f.createdAt?.toDate ? isoToDisp(f.createdAt.toDate().toISOString().slice(0, 10)) : ''}</td>
      <td>${f.disabled ? `<button class="sm" data-act="firmOn" data-id="${f.id}">Give access again</button>` : `<button class="sm danger" data-act="firmOff" data-id="${f.id}">Stop access</button>`}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No other firm yet.</p>'}
    <form data-form="firmAdd" class="grid narrow mt"><label>Firm name<input name="name" required placeholder="e.g. Gupta &amp; Associates"></label><label>Owner's name<input name="owner" required></label>
      <label class="span2">Owner's email (the one they sign in with)<input name="email" type="email" required placeholder="e.g. saurabh@fincomindia.in"></label>
      <div class="span2"><button class="primary">Add firm</button></div></form></section>`;
}
function vSettings() {
  const tab = S.setTab || ({ gst: 'gst' }[S.vert] || 'general');
  const tabs = `<div class="set-tabs">${SET_TABS.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="setTab" data-t="${k}">${l}</button>`).join('')}</div>`;
  const body = {
    general: `
  ${!LOCAL && !FID && isAdmin() ? firmsCard() : ''}
  <section class="card">
    <h2>Firm</h2>
    <form data-form="firm" class="grid narrow"><label>Firm name<input name="firm" value="${esc(S.firm)}" required></label>
      <label>Monthly accounting due on<span class="row" style="gap:6px;align-items:center"><input name="booksDay" type="number" min="1" max="28" value="${booksDay()}" style="width:80px"> of the next month</span></label>
      <div class="span2"><button class="primary">Save</button></div></form>
  </section>
  <section class="card">
    <h2>Backup &amp; restore</h2>
    ${LOCAL ? '<p class="muted small">In local mode everything lives in this browser. Download a backup regularly and keep it safe — clearing browser data deletes it. The backup also moves your data to another computer or into Firebase later.</p>'
      : '<p class="muted small">Your data is stored in Firebase. A backup file is still useful as an offline copy.</p>'}
    <div class="btns"><button class="primary" data-act="backup">Download full backup</button>
    ${LOCAL ? '<label class="filebtn ghostbtn">Restore from backup<input type="file" accept=".json" data-change="restore"></label>'
      : `<label class="filebtn ghostbtn">Import backup file into cloud<input type="file" accept=".json" data-change="cloudImport"></label>
         <button data-act="importLocal">Move this browser's local data to cloud</button>`}</div>
    ${LOCAL ? '' : '<p class="muted small">Import adds or overwrites clients, logins, documents, tasks and workflow from the backup. Logins and firm settings are not changed.</p>'}
  </section>
  ${LOCAL ? '' : `<section class="card">
    <h2>Staff logins</h2>
    <p class="muted small">Staff get full access to all clients (same as you).</p>
    <div id="staffList" class="muted small">Loading…</div>
    <form data-form="newStaff" class="grid narrow">
      <label>Staff name<input name="name" required></label>
      <label>Email<input name="email" type="email" required></label>
      <label>Temporary password<input name="pw" required minlength="8" value="${genPw()}"></label>
      <div class="span2"><button class="primary">Create staff login</button></div>
    </form>
    <h3 class="mt">Or allow a Google account</h3>
    <p class="muted small">For someone who signs in with Google (or already has a login with that email). They get full access to this firm the first time they sign in.</p>
    <form data-form="inviteStaff" class="grid narrow"><label>Name<input name="name" required></label><label>Google email<input name="email" type="email" required></label>
      <div class="span2"><button class="primary">Allow this account</button></div></form>
  </section>`}`,
    crm: `
  <section class="card">
    <h2>Attach documents from your computer</h2>
    <p class="muted small">Choose your <b>DATA MANAGEMENT</b> folder. PAN, Aadhaar, incorporation certificates, MOA/AOA, GST registration certificates, TAN, Udyam and other certificates are attached to the right client's Documents tab. Files already attached are skipped, so it is safe to run again.</p>
    <label class="filebtn primarybtn">Choose DATA MANAGEMENT folder<input type="file" webkitdirectory multiple data-change="folderAttach"></label>
    ${S.attachReport || ''}
  </section>
  <section class="card">
    <h2>Google Drive</h2>
    <p class="muted small">Fill master data from a Drive folder that has one sub-folder per client (GST certificate, PAN, TAN, incorporation, deed). Read-only access; re-running only fills blanks and adds new documents.</p>
    <button class="primary" data-act="driveOpen">Import from Google Drive</button>
  </section>
  <section class="card"><h2>Clients from Excel</h2><p class="muted small">Add or update many clients at once from an Excel sheet.</p><button data-act="go" data-v="import">Open Excel import</button></section>`,
    gst: `
  <section class="card" id="gdext">
    <h2>CA Desk Suite — Chrome extension</h2>
    ${extCard()}
  </section>`,
    books: `
  <section class="card"><h2>Tally connection &amp; AI</h2>
    <form data-form="setBooks" class="grid narrow"><label>Tally port<input name="port" inputmode="numeric" value="${esc(lsGet('tallyPort') || '9000')}"></label><label></label>
      <p class="span2 muted small">TallyPrime: F1 Help → Settings → Connectivity → Client/Server configuration – TallyPrime acts as “Both”, Enable ODBC “Yes”, port as above. CA Desk reads and posts through the CA Desk Suite extension.</p>
      <label class="span2">Anthropic API key (reading photos / handwriting, Ask AI)<input name="key" type="password" value="${esc(lsGet('cadesk.aiKey'))}" placeholder="sk-ant-…" autocomplete="off"></label>
      <label>Model<input name="model" value="${esc(lsGet('cadesk.aiModel') || 'claude-sonnet-5-5')}"></label>
      <label>Reading documents<select name="mode">${[['both', 'Free reader for printed PDFs, AI for photos'], ['free', 'Free reader only'], ['ai', 'AI for everything']].map(([v, l]) => `<option value="${v}" ${(lsGet('cadesk.readMode') || 'both') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="span2 muted small">The key is kept only in this browser on this computer; Anthropic bills its use to you.</p>
      <div class="span2"><button class="primary">Save</button></div></form></section>
  <section class="card"><h2>Bank rules &amp; Zoho Books</h2><p class="muted small">Kept per client: Books → Bookkeeping → pick the client → 🏦 Bank import → Rules, or Zoho Books → ⚙.</p><button data-act="go" data-v="books">Open Bookkeeping</button></section>`,
  }[tab];
  return tabs + body;
}
async function loadStaff() {
  const el = $('#staffList'); if (!el || LOCAL) return;
  const snap = await getDocs(FID ? query(collection(db, 'users'), where('firmId', '==', FID), where('role', '==', 'admin')) : query(collection(db, 'users'), where('role', '==', 'admin')));
  el.innerHTML = snap.docs.filter(d => FID || !d.data().firmId).map(d => `<div>${esc(d.data().name || '')} — ${esc(d.data().email)}${d.id === S.profile.uid ? ' (you)' : ''}</div>`).join('');
}

/* ================= actions ================= */
const A = {
  logout: () => signOut(auth),
  googleLogin: () => {
    const p = new M.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    M.signInWithPopup(auth, p).catch(e => { if (!/popup-closed|cancelled-popup/.test(e.code || '')) toast(niceErr(e), 6000); });
  },
  importLocal: () => guard(async () => {
    const docs = await readLocalIDB();
    const keys = Object.keys(docs).filter(k => k.startsWith('clients/') || k.startsWith('tasks/') || k === 'meta/workflow' || k === 'meta/counters');
    if (!keys.length) throw new Error('No local data found in this browser.');
    if (!confirm(`Move ${Object.keys(docs).filter(k => /^clients\/[^/]+$/.test(k)).length} client(s) and ${keys.filter(k => /^tasks\//.test(k)).length} task(s) from this browser into the cloud?`)) return;
    await afterImport(await importDocs(docs));
  }),
  backup: () => guard(async () => {
    let json;
    if (LOCAL) json = M.exportAll();
    else {
      const docs = {};
      const add = snap => snap.forEach(d => docs[d.ref.path] = d.data());
      add(await getDocs(collection(db, 'clients')));
      add(await getDocs(collection(db, 'tasks')));
      for (const m of ['workflow', 'counters']) { const d = await getDoc(doc(db, 'meta', m)); if (d.exists()) docs['meta/' + m] = d.data(); }
      for (const c of S.clients) for (const sub of ['credentials', 'filings', 'docs']) {
        const sn = await getDocs(collection(db, 'clients', c.id, sub)); add(sn);
        if (sub === 'docs') for (const d of sn.docs) add(await getDocs(collection(db, 'clients', c.id, 'docs', d.id, 'chunks')));
      }
      json = JSON.stringify({ app: 'ca-desk', version: 1, exportedAt: new Date().toISOString(), docs });
    }
    saveBlob(new Blob([json], { type: 'application/json' }), `CA-Desk-backup-${todayISO()}.json`);
  }, 'Backup downloaded'),
  forgot: async () => {
    const email = prompt('Enter your login email. A password reset link will be sent.');
    if (email) guard(() => sendPasswordResetEmail(auth, email.trim()), 'Reset link sent — check your inbox.');
  },
  setTab: ({ t: tb }) => { S.setTab = tb; render(); if (tb === 'general') loadStaff(); },
  firmOff: ({ id }) => { const f = S.firms.find(x => x.id === id); if (!confirm(`Stop access for ${f.name}? Their logins stop working; their data stays and access can be given again.`)) return;
    guard(async () => {
      await M.updateDoc(M.doc(db, 'firms', id), { disabled: true });
      await M.deleteDoc(M.doc(db, 'invites', (f.ownerEmail || '').toLowerCase())).catch(() => {});
      const us = await getDocs(query(M.collection(db, 'users'), where('firmId', '==', id)));
      for (const u of us.docs) await M.updateDoc(u.ref, { role: 'revoked', was: u.data().role || '' });
      S.firms = null; render();
    }, 'Access stopped'); },
  firmOn: ({ id }) => guard(async () => {
    const f = S.firms.find(x => x.id === id);
    await M.updateDoc(M.doc(db, 'firms', id), { disabled: false });
    const us = await getDocs(query(M.collection(db, 'users'), where('firmId', '==', id)));
    for (const u of us.docs) await M.updateDoc(u.ref, { role: u.data().was || 'admin' });
    if (!us.docs.length && f.ownerEmail) await M.setDoc(M.doc(db, 'invites', f.ownerEmail.toLowerCase()), { role: 'admin', firmId: id, name: f.ownerName || '', firmName: f.name, createdAt: serverTimestamp() });
    S.firms = null; render();
  }, 'Access given again'),
  vert: ({ id }) => { const x = VERTS.find(v => v[0] === id); if (!x) return; S.vert = id; A.go({ v: x[4] }); },
  go: ({ v }) => { S.fab = false; if (v === 'due') { S.dueDay = ''; if (S.dueOpen?.has('*')) S.dueOpen = new Set(); } if (v === 'settings') S.setTab = null; S.view = v; window.scrollTo(0, 0); S.importRows = v === 'import' ? S.importRows : null; render(); if (v === 'settings') loadStaff(); },
  open: ({ id, tab }) => guard(async () => { await openClient(id, tab || 'master'); render(); }),
  tab: ({ t }) => { S.tab = t; render(); },
  extUpdate: ({ pick }) => GD.update({ pick: !!pick }),   // CA Desk Suite (one extension)
  reloadPage: () => location.reload(),
  freqCheck: (d) => {
    let items = [];
    const add = (c, onlyGstin) => regsOf(c).filter(r => r.gstin && r.status !== 'Cancelled' && (!onlyGstin || r.gstin === onlyGstin)).forEach(r => items.push({ cid: c.id, gstin: r.gstin, name: dispName(c) }));
    if (d.sel) [...S.sel].forEach(id => { const c = S.clients.find(x => x.id === id); if (c) add(c); });
    else if (d.group) { const seen = new Set(); dueRows({ back: 365, ahead: 90 }).filter(r => baseForm(r.form) === d.group && r.gstin).forEach(r => { const k = r.c.id + r.gstin; if (!seen.has(k)) { seen.add(k); items.push({ cid: r.c.id, gstin: r.gstin, name: dispName(r.c) }); } }); }
    else { const c = S.clients.find(x => x.id === d.cid) || S.client; if (c) add({ ...c, id: d.cid || S.cid }, d.gstin); }
    if (!items.length) return toast('No active GSTIN to check.');
    if (!extAtLeast('1.4.0')) return modal(`<h2>Check GST filing frequency</h2><p class="small">This needs the CA Desk Helper extension version 1.4. It opens the portal's Search Taxpayer page, fills each GSTIN, you type the CAPTCHA, and it reads Monthly / Quarterly and updates CA Desk.</p>${extCard(true)}<div class="btns mt"><button data-act="closeModal">Close</button></div>`);
    if (items.length > 1 && !confirm(`Check the filing frequency of ${items.length} GSTINs on the GST portal?\n\nA portal tab opens. For each GSTIN you only type the CAPTCHA — the rest is automatic, and CA Desk is updated as each result comes in.`)) return;
    window.postMessage({ type: 'CAPM_FREQ', queue: items }, location.origin);
    toast(`GST portal opened — type the CAPTCHA for ${items.length === 1 ? items[0].gstin : `each of the ${items.length} GSTINs`}.`, 6000);
  },
  dueRefresh: () => guard(async () => { busy(true, 'Refreshing…'); await loadClients(); await loadAllFilings(); await T.load(); autoTasks(); render(); }, 'Refreshed'),
  dueHead: ({ k }, el) => { const r = el.getBoundingClientRect(); S.dueMenu = S.dueMenu?.k === k ? null : { k, x: Math.min(r.left, innerWidth - 270), y: r.bottom + 4 }; render(); },
  dueMenuClose: () => { S.dueMenu = null; render(); },
  dueSort: ({ k, dir }) => { S.dueCol.sort = S.dueCol.sort?.k === k && S.dueCol.sort.dir === dir ? null : { k, dir }; S.dueMenu = null; render(); },
  dueColAll: ({ k }) => { delete S.dueCol.f[k]; render(); },
  dueColClear: () => { S.dueCol = { sort: S.dueCol?.sort || null, f: {} }; render(); },
  dueToggle: ({ k }) => { const o = S.dueOpen ||= new Set(); if (o.has('*')) { o.delete('*'); for (const b of document.querySelectorAll('[data-act=dueToggle]')) o.add(b.dataset.k); } o.has(k) ? o.delete(k) : o.add(k); render(); },
  dueDone: ({ k }) => { S.dueF ||= { range: dueDefault(), form: '', q: '', history: false }; S.dueF.done = true; S.dueF.range = thisMonthKey(); S.dueF.pick = false; S.dueDay = ''; S.dueOpen = new Set(k ? [k] : []); S.view = 'due'; render(); },
  gstClient: ({ id, g, m }) => {
    if (!GD.installed()) { toast('GST Desk is not added to this Chrome – opening the client page instead', 5000); return A.open({ id, tab: 'compliance' }); }
    GD.openClient(id, g, m);
  },
  gstWork: ({ k, m }) => { if (GD.installed()) GD.open('#work' + (m ? '=' + m : '')); else { toast(`${k}: GST Desk is not added to this Chrome yet – set it up here, or see the pending list in To-do list`, 7000); S.view = 'gstdesk'; render(); } },
  todoAdd: () => todoForm(),
  dueMode: ({ v }) => { S.dueF ||= { range: dueDefault(), form: '', q: '', history: false }; S.dueF.done = !!v; S.dueOpen = new Set(); S.dueDay = ''; render(); },
  dueAll: ({ v }) => { S.dueOpen = new Set(); if (v) for (const b of document.querySelectorAll('[data-act=dueToggle]')) S.dueOpen.add(b.dataset.k); render(); },
  mixOpen: ({ k }) => { S.consF = k; S.search = ''; S.sel = new Set(); S.view = 'clients'; render(); },
  cliShow: ({ v }) => { S.showF = v; S.stateF = ''; S.consF = ''; S.view = 'clients'; render(); },
  cliFClear: () => { S.stateF = ''; S.showF = ''; render(); },
  consClear: () => { S.consF = ''; render(); },
  compOpen: ({ id }) => { S.compSel = S.compSel === id ? null : id; S.compPick = null; S.compQ = ''; S.compCons = []; render(); if (S.compSel) setTimeout(() => document.getElementById('compPanel')?.scrollIntoView({ behavior: 'smooth' }), 50); },
  compClose: () => { S.compSel = null; S.compPick = null; render(); },
  compAll: ({ v }) => { for (const i of document.querySelectorAll('[data-change=compPick]')) v ? S.compPick.add(i.value) : S.compPick.delete(i.value); render(); },
  compSave: () => guard(async () => { const n = await compSave(compById(S.compSel)); S.compPick = null; render(); toast(n ? `Saved — ${n} client(s) updated` : 'No changes'); if (n) autoTasks(); }),
  compNew: ({ grp, edit }) => {
    const cur = edit ? (S.customComps || []).find(x => x.id === edit) || {} : {};
    const groups = [...new Set([...COMPS.map(x => x.grp), ...(S.customComps || []).map(x => x.grp)])];
    const g = cur.grp ?? grp ?? '';
    modal(`<h2>${edit ? 'Edit' : 'Add'} compliance / work${g && !edit ? ` under ${esc(g)}` : ''}</h2>
      <form data-form="compNewSave" class="grid"><input type="hidden" name="edit" value="${esc(edit || '')}">
        <label class="span2">Name<input name="name" value="${esc(cur.name || '')}" placeholder="e.g. Export of services: Monthly compliance, Trademark renewal, MIS report" required></label>
        <label>Group<select name="grp" data-change="compGrpSel">${groups.map(x => `<option ${x === (g || 'Other work') ? 'selected' : ''}>${esc(x)}</option>`).join('')}<option value="__new">New group…</option></select></label>
        <label id="newGrpBox" style="display:none">New group name<input name="newGrp" placeholder="e.g. FEMA / RBI"></label>
        <label>How often<select name="freq" data-change="compFreqSel">${[['none', 'No due date (one-off / as needed)'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['halfyearly', 'Half-yearly'], ['annual', 'Yearly']].map(([v, l]) => `<option value="${v}" ${(cur.freq || 'none') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <div id="dueBox" class="span2 grid" style="${!cur.freq || cur.freq === 'none' ? 'display:none' : ''}">
          <label>Due day<input type="number" name="day" min="1" max="28" value="${esc(cur.day || 15)}"></label>
          <label class="nofreqA">Due in<select name="lag"><option value="0" ${!+cur.lag ? 'selected' : ''}>the month after the period</option><option value="1" ${+cur.lag === 1 ? 'selected' : ''}>the 2nd month after the period</option><option value="2" ${+cur.lag === 2 ? 'selected' : ''}>the 3rd month after the period</option></select></label>
          <label class="freqA">Due month<select name="month">${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => `<option value="${i + 1}" ${(+cur.month || 9) === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
        </div>
        <p class="span2 muted small">With a frequency, it appears on Due dates and gets tasks automatically for the clients you tick. Without one, raise tasks when needed with “Create tasks”.</p>
        <div class="span2 btns"><button class="primary">${edit ? 'Save' : 'Add and pick clients'}</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
    const f = document.querySelector('[data-form=compNewSave]'); C.compFreqSel(f.elements.freq);
  },
  compDel: ({ id }) => {
    const cp = compById(id), users = S.clients.filter(c => (c.services || []).includes(id));
    if (!confirm(`Delete “${cp.name}”?${users.length ? `\n\nIt is ticked for ${users.length} client(s); it will be removed from them. Tasks already created stay.` : ''}`)) return;
    guard(async () => {
      let b = writeBatch(db), n = 0;
      for (const c of users) { const sv = (c.services || []).filter(x => x !== id); b.update(doc(db, 'clients', c.id), { services: sv, updatedAt: serverTimestamp() }); c.services = sv; if (++n % 400 === 0) { await b.commit(); b = writeBatch(db); } }
      await b.commit();
      await saveCustomComps((S.customComps || []).filter(x => x.id !== id));
      S.compSel = null; S.compPick = null; render();
    }, 'Deleted');
  },
  compTasks: () => {
    const cp = compById(S.compSel), ids = [...S.compPick];
    if (!ids.length) return toast('Tick at least one client first');
    guard(() => compSave(cp)); // keep the ticks as the clients this work applies to
    const catId = cp.type === 'flag' ? ({ tds: 'TDSRET', epf: 'EPF', esic: 'ESIC', pt: 'PT', lwf: 'LWF', audit: '3CD', advTax: 'ADV' })[cp.id] : cp.type === 'service' ? (cp.id.startsWith('svc:') ? 'GEN' : cp.id) : cp.id;
    A.newTask({ multi: ids, cat: catId, title: cp.id.startsWith('svc:') ? cp.name : '' });
  },
  dueOpenForm: ({ k }) => { S.dueF ||= { range: dueDefault(), form: '', q: '', history: false }; S.dueF.form = k; S.dueF.q = ''; S.dueF.done = false; S.view = 'due'; render(); },
  gqOpen: ({ id }) => { S.gq = ''; guard(async () => { await openClient(id, 'master'); render(); }); },
  gqLogin: ({ id }) => { S.gq = ''; guard(async () => { await openClient(id, 'logins'); render(); }); },
  gqTask: ({ id }) => { S.gq = ''; A.openTask({ id }); },
  gqComp: ({ id }) => { S.gq = ''; S.view = 'comps'; S.compSel = id; S.compPick = null; S.compQ = ''; S.compCons = []; render(); setTimeout(() => document.getElementById('compPanel')?.scrollIntoView({ behavior: 'smooth' }), 50); },
  gqDo: ({ a, v }) => { S.gq = ''; if (a === 'go') A.go({ v }); else if (a === 'newTask') { render(); A.newTask({}); } else A.fabGo({ to: v }); },
  dueDay: ({ d }) => { S.dueDay = d; S.dueF ||= { range: dueDefault(), form: '', q: '', history: false }; if (new Date(d) < dayStart(new Date())) S.dueF.history = false; S.dueOpen = new Set(['*']); S.view = 'due'; render(); },
  dueDayClear: () => { S.dueDay = ''; S.dueOpen = new Set(); render(); },
  dscSoon: () => { S.dscF = { q: '', show: 'soon', cust: '' }; S.view = 'dsc'; render(); },
  remToday: () => { Object.assign(S.tf, { q: '', status: 'open', due: '', kind: 'reminder', mode: 'list' }); S.view = 'tasks'; render(); },
  dueOverdue: () => { S.dueF ||= { range: dueDefault(), form: '', q: '', history: false }; S.dueF.range = 'overdue'; S.dueDay = ''; S.dueOpen = new Set(['*']); S.view = 'due'; render(); },
  remind: ({ cid, keys, via }) => openReminder(cid, keys.split(','), via),
  remindSend: ({ via }) => guard(() => remindSend(via), 'Reminder logged'),
  remindCopy: () => { navigator.clipboard?.writeText($('#rMsg').value); toast('Message copied'); },
  remindAll: ({ k }) => openBulkRemind(k),
  remindQuick: ({ cid, via }) => guard(async () => {
    const keys = S.bulkRem.find(x => x[0] === cid)[1], c = S.clients.find(x => x.id === cid), text = reminderText(c, pendingFor(cid, keys));
    if (via === 'wa') { if (!c.mobile) throw new Error('No mobile saved for this client — use Edit… to add one.'); window.open(`https://wa.me/${waNum(c.mobile)}?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); }
    else { if (!c.email) throw new Error('No email saved for this client — use Edit… to add one.'); window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(c.email)}&su=${encodeURIComponent('Reminder — ' + (S.firm || ''))}&body=${encodeURIComponent(text)}`, '_blank', 'noopener'); }
    const rec = { at: new Date().toISOString(), by: S.profile?.email || '', via: via === 'wa' ? 'wa' : 'mail', to: via === 'wa' ? c.mobile : c.email, keys };
    await updateDoc(doc(db, 'clients', cid), { reminders: arrayUnion(rec) }); c.reminders = [...(c.reminders || []), rec];
    for (const k of keys) await T.logReminder(cid, k, `Reminder sent on ${via === 'wa' ? 'WhatsApp' : 'email'} to ${rec.to}`);
    document.getElementById('br_' + cid)?.classList.add('sent');
  }),
  fabToggle: () => { S.fab = !S.fab; render(); },
  fabGo: ({ to }) => {
    S.fab = false; render();
    if (to === 'task') A.newTask({});
    else if (to === 'client') modal(`<h2>New client</h2><p class="muted small">Upload a GST certificate, PAN, incorporation certificate or deed and the details are filled in for you — or start with a blank form.</p>
      <div class="btns mt"><button class="primary" data-act="fabClient" data-m="doc">From documents</button><button data-act="fabClient" data-m="blank">Blank business client</button><button data-act="fabClient" data-m="itr">Blank ITR-only individual</button><button data-act="closeModal">Cancel</button></div>`);
    else if (to === 'reminder') reminderForm();
    else modal(`<h2>Remind a client</h2><form data-form="fabRemind" class="grid narrow"><label class="span2">Client<input name="c" list="fabClients" placeholder="Type a name, PAN or GSTIN" required autocomplete="off"></label>
      <datalist id="fabClients">${S.clients.map(c => `<option value="${esc(c.name)}${c.pan ? ' · ' + esc(c.pan) : ''}">`).join('')}</datalist>
      <p class="muted small span2">The message lists everything pending for this client in the next 30 days, with the documents needed.</p>
      <div class="span2 btns"><button class="primary">Continue</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
  },
  fabClient: ({ m }) => { closeModal(); if (m === 'doc') A.fromDoc({ mode: 'new' }); else A.newClient({ cat: m === 'itr' ? 'itr' : '' }); },
  clientTab: ({ t }) => { S.view = 'clients'; S.consF = ''; S.clientTab = t; S.sel = new Set(); render(); },
  selClear: () => { S.sel = new Set(); render(); },
  moveSel: ({ to }) => {
    const ids = [...S.sel]; if (!ids.length) return;
    guard(async () => { await moveClients(ids, to); S.sel = new Set(); render(); }, `${ids.length} client(s) moved to ${to === 'itr' ? 'Individual – ITR only' : 'Business clients'}`);
  },
  moveOne: ({ to }) => guard(async () => { await moveClients([S.cid], to); render(); }, `Moved to ${to === 'itr' ? 'Individual – ITR only' : 'Business clients'}`),
  newClient: ({ cat } = {}) => { S.client = { id: null, ...(cat === 'itr' ? { category: 'itr', constitution: 'Individual' } : {}) }; S.cid = null; S.creds = []; S.docs = []; S.filings = {}; S.tab = 'master'; S.view = 'client'; render(); },
  exAsk: () => {
    const c = S.client, open = S.tasks.filter(t => t.clientId === S.cid && !['Completed', 'Not required', 'Cancelled'].includes(t.status)).length;
    const logins = (c.portalUsers || []).filter(u => !u.revoked).length;
    modal(`<h2>Move ${esc(c.name)} to ex-clients</h2>
      <p class="muted small">Nothing is deleted — master data, portal logins, documents and filing history stay. The client just stops appearing in due dates, tasks and the dashboard. You can restore them any time.</p>
      <form data-form="exMove" class="grid">
        <label>Left on<input type="date" name="exOn" value="${todayISO()}" required></label>
        <label>Reason<select name="exReason"><option>Moved to another CA</option><option>Business closed</option><option>Fees not paid</option><option>Work completed</option><option>Other</option></select></label>
        <label class="span2">Note (optional)<input name="exNote" placeholder="e.g. NOC given on 05-11-2026; handed over DSC"></label>
        ${open ? `<label class="chk span2"><input type="checkbox" name="cancel" checked> Cancel the ${open} open task${open === 1 ? '' : 's'} for this client</label>` : ''}
        ${logins ? `<label class="chk span2"><input type="checkbox" name="revoke" checked> Turn off the client's login to this portal (${logins})</label>` : ''}
        <div class="span2 btns"><button class="primary">Move to ex-clients</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
  },
  exBulk: () => {
    const n = S.sel.size;
    modal(`<h2>Move ${n} client${n === 1 ? '' : 's'} to ex-clients</h2><p class="muted small">Nothing is deleted. Their open tasks are cancelled and their client logins turned off; restore any of them later from the Ex-clients tab.</p>
      <form data-form="exBulkMove" class="grid narrow"><label>Left on<input type="date" name="exOn" value="${todayISO()}" required></label>
      <label>Reason<select name="exReason"><option>Moved to another CA</option><option>Business closed</option><option>Fees not paid</option><option>Work completed</option><option>Other</option></select></label>
      <div class="span2 btns"><button class="primary">Move ${n} to ex-clients</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
  },
  exRestore: ({ id }) => guard(async () => {
    await updateDoc(doc(db, 'clients', id), { exClient: false, restoredOn: todayISO(), updatedAt: serverTimestamp() });
    await loadClients(); if (S.view === 'client' && S.cid === id) await openClient(id); render(); autoTasks();
  }, 'Restored as an active client'),
  delClient: () => {
    if (!confirm(`Delete ${S.client.name} with all logins, documents and filing records? This cannot be undone.`)) return;
    guard(async () => {
      const cid = S.cid;
      for (const sub of ['credentials', 'filings']) for (const d of (await getDocs(collection(db, 'clients', cid, sub))).docs) await deleteDoc(d.ref);
      for (const d of S.docs) await deleteDocFile(cid, d.id);
      for (const u of S.client.portalUsers || []) await updateDoc(doc(db, 'users', u.uid), { role: 'revoked' }).catch(() => {});
      await T.deleteForClient(cid);
      await deleteDoc(doc(db, 'clients', cid));
      await loadClients(); S.view = 'clients'; render();
    }, 'Client deleted');
  },

  /* logins */
  login: ({ id }) => { const c = S.creds.find(x => x.id === id); if (c) loginWith(c); },
  copy: ({ id, v }) => {
    const c = S.creds.find(x => x.id === id); if (!c) return;
    navigator.clipboard.writeText(v === 'p' ? c.password || '' : c.username || '').then(() => toast(v === 'p' ? 'Password copied' : 'User ID copied'));
  },
  reveal: ({ id }) => { S.reveal.has(id) ? S.reveal.delete(id) : S.reveal.add(id); render(); },
  editReg: ({ id }) => {
    if (!S.cid) return toast('Save the master data first.');
    const r = regsOf(S.client).find(x => x.id === id) || { gstFreq: 'Monthly', status: 'Active' };
    modal(`<h2>${id ? 'Edit' : 'Add'} GST registration</h2>
    <form data-form="saveReg" data-id="${id || ''}" class="grid">
      <label>GSTIN<input name="gstin" class="mono up" value="${esc(r.gstin)}" required maxlength="15" ${id ? '' : 'autofocus'}></label>
      <label>State<input name="state" value="${esc(r.state)}" placeholder="Filled from GSTIN if blank"></label>
      <label>Trade name<input name="tradeName" value="${esc(r.tradeName)}"></label>
      <label>Branch label (optional)<input name="label" value="${esc(r.label)}" placeholder="e.g. Head office, Warehouse"></label>
      <label class="span2">Principal place of business<textarea name="address" rows="2">${esc(r.address)}</textarea></label>
      <label>GST filing<select name="gstFreq">${['Monthly', 'QRMP', 'Composition', 'Not registered'].map(o => `<option ${o === r.gstFreq ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
      <label>Registration date<input type="date" name="regDate" value="${esc(r.regDate)}"></label>
      <label>Status<select name="status">${['Active', 'Cancelled'].map(o => `<option ${o === (r.status || 'Active') ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
      <div class="span2 btns"><button class="primary">Save</button><button type="button" data-act="closeModal">Cancel</button></div>
    </form>`);
  },
  delReg: ({ id }) => {
    const r = regsOf(S.client).find(x => x.id === id);
    if (!confirm(`Delete GSTIN ${r.gstin}? Filing records already marked are kept; its portal logins stay on the Portal logins tab.`)) return;
    guard(() => saveRegs(regsOf(S.client).filter(x => x.id !== id)), 'Registration deleted');
  },
  editCred: ({ id, gstin }) => {
    const c = S.creds.find(x => x.id === id) || { portal: 'gst', gstin: gstin || '' };
    modal(`<h2>${id ? 'Edit' : 'Add'} portal login</h2>
    <form data-form="cred" class="grid" data-id="${id || ''}">
      <label>Portal<select name="portal" data-change="portalPick">${PORTALS.map(p => `<option value="${p.key}" ${p.key === c.portal ? 'selected' : ''}>${p.name}</option>`).join('')}</select></label>
      <label>Label (optional)<input name="label" value="${esc(c.label)}" placeholder="e.g. GST – Delhi branch"></label>
      ${regsOf(S.client).length ? `<label class="span2">GST registration (for GST, E-Way Bill, E-Invoice)<select name="gstin"><option value="">— Not specific to a GSTIN —</option>
        ${regsOf(S.client).map(r => `<option value="${esc(r.gstin)}" ${r.gstin === (c.gstin || (!id && regsOf(S.client).length === 1 ? r.gstin : '')) ? 'selected' : ''}>${esc(regLabel(r))}</option>`).join('')}</select></label>` : ''}
      <label class="span2">Login URL<input name="url" value="${esc(c.url || portalByKey(c.portal).url)}"></label>
      <label>User ID<input name="username" value="${esc(c.username)}" required autocomplete="off"></label>
      <label>Password<input name="password" value="${esc(c.password)}" autocomplete="off"></label>
      <label class="span2">Notes<input name="notes" value="${esc(c.notes)}" placeholder="Registered mobile / email, security question, DSC holder…"></label>
      <div class="span2 btns"><button class="primary">Save</button><button type="button" data-act="closeModal">Cancel</button></div>
    </form>`);
  },
  delCred: ({ id }) => {
    if (!confirm('Delete this login?')) return;
    guard(async () => { await deleteDoc(doc(db, 'clients', S.cid, 'credentials', id)); await openClient(S.cid); render(); }, 'Deleted');
  },
  closeModal,

  /* documents */
  dlDoc: ({ id }) => guard(async () => {
    const meta = S.docs.find(d => d.id === id);
    const chunks = await getDocs(collection(db, 'clients', S.cid, 'docs', id, 'chunks'));
    const b64 = chunks.docs.sort((a, b) => a.id.localeCompare(b.id)).map(d => d.data().d).join('');
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    saveBlob(new Blob([u8], { type: meta.mime }), meta.name);
  }),
  delDoc: ({ id }) => {
    if (!confirm('Delete this document?')) return;
    guard(async () => { await deleteDocFile(S.cid, id); await openClient(S.cid); render(); }, 'Deleted');
  },

  setTrackFrom: () => {
    modal(`<h2>Track compliance from</h2>
      <p class="muted small">Returns due before this date are treated as already filed (before you started using CA Desk) and are not shown as overdue. Returns you marked filed are unaffected.</p>
      <form data-form="trackFrom" class="grid narrow"><label>Date<input type="date" name="d" value="${S.trackFrom}" required></label>
      <div class="span2 btns"><button class="primary">Save</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
  },
  /* compliance */
  bulkFiled: () => {
    const od = dashRows().filter(r => r.overdue);
    const kinds = [...new Set(od.map(r => r.form.replace(/ — .*$/, '')))].sort();
    modal(`<h2>Mark past returns as filed</h2>
      <p class="muted small">Use this once to clear returns you have already filed outside CA Desk. Only items listed under “Overdue returns” are affected; you can undo any single one from the client's Compliance tab.</p>
      <form data-form="bulkFiled" class="grid">
        <label>Due on or before<input type="date" name="upto" value="${todayISO()}" required></label>
        <label>Filed on (optional)<input type="date" name="filedOn"></label>
        <div class="span2"><h3>Return types</h3><div class="senddocs">${kinds.map(k => `<label class="chk"><input type="checkbox" name="k" value="${esc(k)}" checked> ${esc(k)} <span class="muted tiny">${od.filter(r => r.form.replace(/ — .*$/, '') === k).length}</span></label>`).join('')}</div></div>
        <div class="span2 btns"><button class="primary">Mark as filed</button><button type="button" data-act="closeModal">Cancel</button></div>
      </form>`);
  },
  markFiled: ({ cid, key }) => {
    if (isPayKey(key)) { // payments are closed with the challan and the date paid
      const t = T.taskFor(cid, key), y = new Date().getFullYear(), it = dueItems(S.clients.find(c => c.id === cid) || S.client, new Date(y - 2, 0, 1), new Date(y + 1, 11, 31)).find(i => i.key === key || i.altKey === key);
      return PAY.challanForm(t?.id, { cid, key, catId: '', title: it?.form || 'Payment', period: it?.period || '', due: it ? isoLocalD(it.due) : '' });
    }
    modal(`<h2>Mark as filed</h2><form data-form="filed" data-cid="${cid}" data-key="${key}" class="grid narrow">
      <label>Filed on<input type="date" name="filedOn" value="${todayISO()}" required></label>
      <label>ARN / acknowledgement no.<input name="ack"></label>
      <label class="span2">Remarks<input name="remarks"></label>
      <div class="span2 btns"><button class="primary">Save</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
  },
  unfile: ({ key, alt }) => guard(async () => {
    for (const k of [key, alt].filter(Boolean)) {
      await deleteDoc(doc(db, 'clients', S.cid, 'filings', k)); delete S.filings[k]; delete S.allFilings[`${S.cid}|${k}`];
    }
    render();
  }),

  /* access */
  resetPw: ({ email }) => guard(() => sendPasswordResetEmail(auth, email), `Reset link sent to ${email}`),
  revoke: ({ uid }) => { if (confirm('Revoke this client login?')) setAccess(uid, true); },
  restoreAccess: ({ uid }) => setAccess(uid, false),

  /* OCR */
  fromDoc: ({ mode }) => {
    S.pending = { mode };
    modal(`<h2>${mode === 'new' ? 'New client from documents' : 'Fill master data from a document'}</h2>
      <p class="muted small">Upload a GST certificate (REG-06), PAN, TAN letter, Aadhaar, Certificate of Incorporation, LLP deed or the MCA master data page — PDF or photo. Text is read on this computer; you review every field before it is saved.</p>
      <label class="filebtn">Choose document<input type="file" accept=".pdf,.html,.htm,.txt,image/*" data-change="ocrFile"></label>
      <div id="ocrStatus" class="muted small"></div><div id="ocrResult"></div>`);
  },

  /* excel */
  xlTemplate: () => {
    const ws = XLSX.utils.aoa_to_sheet([xlHeaders(),
      ['C001', 'ABC Traders', 'ABC', 'Proprietorship', 'ABCPE1234F', '09ABCPE1234F1Z5', '', '', '01-04-1985', '01-07-2017', '', 'abc@example.com', '9876543210', 'Shop 1, Main Road, Dadri', 'Uttar Pradesh', '203207', 'Monthly', 'N', 'N', 'N', 'Y', '', 'Head office'],
      ['C001', 'ABC Traders', 'ABC', 'Proprietorship', 'ABCPE1234F', '07ABCPE1234F1Z9', '', '', '01-04-1985', '15-08-2022', '', 'abc@example.com', '9876543210', 'Plot 4, Okhla Phase 2, New Delhi', 'Delhi', '110020', 'QRMP', 'N', 'N', 'N', 'Y', '', 'Delhi branch — same PAN, second GSTIN']]);
    ws['!cols'] = xlHeaders().map(h => ({ wch: Math.max(12, h.length + 2) }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Clients');
    XLSX.writeFile(wb, 'CA-Desk-client-import-template.xlsx');
  },
  xlImport: () => guard(async () => {
    let n = 0;
    for (const g of S.importRows) {
      busy(true, `Importing ${++n} of ${S.importRows.length}…`);
      let cid = g._match;
      if (cid) {
        const ex = S.clients.find(c => c.id === cid);
        let regs = regsOf(ex).map(r => ({ ...r }));
        for (const r of g.regs) { const e = regs.find(x => x.gstin === r.gstin); if (e) Object.assign(e, r); else regs = mergeReg(regs, r); }
        await tagLegacyCreds(cid, ex);
        await updateDoc(doc(db, 'clients', cid), { ...g.f, ...regMirror(regs), updatedAt: serverTimestamp() });
      } else {
        const regs = g.regs.map(r => ({ id: newRegId(), status: 'Active', ...r }));
        cid = (await addDoc(collection(db, 'clients'), { ...g.f, ...regMirror(regs), portalUsers: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp() })).id;
      }
      if (g.creds.length) {
        const b = writeBatch(db);
        for (const c of g.creds) b.set(doc(db, 'clients', cid, 'credentials', c.gstin ? `${c.portal}@${c.gstin}` : c.portal),
          { ...c, url: portalByKey(c.portal).url, updatedAt: serverTimestamp(), updatedBy: S.profile.email }, { merge: true });
        await b.commit();
      }
    }
    S.importRows = null; await loadClients(); S.view = 'clients'; render();
  }, 'Import complete'),
  exportAll: () => guard(async () => {
    const creds = await getDocs(collectionGroup(db, 'credentials'));
    const byClient = {};
    creds.forEach(d => { (byClient[d.ref.parent.parent.id] ||= []).push(d.data()); });
    const rows = [xlHeaders()];
    for (const c of S.clients) {
      const regs = regsOf(c), cl = byClient[c.id] || [];
      for (const r of regs.length ? regs : [null]) {
        const v = { ...c, ...(r ? { gstin: r.gstin, gstRegDate: r.regDate, gstFreq: r.gstFreq, state: r.state || c.state, address: r.address || c.address, tradeName: r.tradeName || c.tradeName } : { gstin: '', gstFreq: 'Not registered' }) };
        const row = XL_FIELDS.map(([, k]) => BOOLS.has(k) ? (v[k] ? 'Y' : 'N') : (k === 'doi' || k === 'gstRegDate') ? isoToDisp(v[k]) : v[k] || '');
        for (const p of XL_PORTALS) {
          const cr = GST_PORTALS.has(p.key)
            ? cl.find(x => x.portal === p.key && r && (x.gstin === r.gstin || (!x.gstin && regs.length === 1)))
            : cl.find(x => x.portal === p.key);
          row.push(cr?.username || '', cr?.password || '');
        }
        rows.push(row);
      }
    }
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Clients');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Client', 'CIN / LLPIN', 'PAN of company', 'Director / partner name', 'DIN / DPIN', 'PAN', 'Designation', 'Date of appointment', 'Date of cessation'],
      ...S.clients.flatMap(c => (c.directors || []).map(d => [c.name, c.cin || '', c.pan || '', d.name, d.din || '', d.pan || '', d.designation || '', isoToDisp(d.appointed), isoToDisp(d.ceased)]))]), 'Directors');
    XLSX.writeFile(wb, `CA-Desk-all-clients-${todayISO()}.xlsx`);
  }),
  downloadClient: () => {
    const c = S.client || {};
    const wb = XLSX.utils.book_new();
    const m = [['Field', 'Value'], ...FIELDS.filter(f => (f[0] !== 'notes' || isAdmin()) && !GST_KEYS.has(f[0]))
      .map(([k, l, t]) => [l, t === 'bool' ? (flagOn(c, k) ? 'Yes' : 'No') : t === 'date' ? isoToDisp(c[k]) : c[k] || ''])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(m), 'Master data');
    if ((c.directors || []).length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'DIN / DPIN', 'PAN', 'Designation', 'Date of appointment', 'Date of cessation'], ...c.directors.map(d => [d.name, d.din || '', d.pan || '', d.designation || '', isoToDisp(d.appointed), isoToDisp(d.ceased)])]), 'Directors');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['State', 'GSTIN', 'Trade name', 'Address', 'GST filing', 'Registration date', 'Status'],
      ...regsOf(c).map(r => [r.state || stateOf(r.gstin), r.gstin, r.tradeName || '', r.address || '', r.gstFreq || '', isoToDisp(r.regDate), r.status || 'Active'])]), 'GST registrations');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Portal', 'GSTIN', 'Login URL', 'User ID', 'Password', 'Notes'],
      ...S.creds.map(cr => [cr.label || portalByKey(cr.portal).name, cr.gstin || '', cr.url || portalByKey(cr.portal).url, cr.username || '', cr.password || '', cr.notes || ''])]), 'Portal logins');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Due date', 'Return / form', 'Period', 'Status', 'Filed on', 'ARN / Ack'],
      ...complianceRows().map(r => [fmtDate(r.due), r.form, r.period, r.f?.status in DONE_ST ? 'Filed' : r.overdue ? 'Overdue' : 'Pending', isoToDisp(r.f?.filedOn), r.f?.ack || ''])]), 'Compliance');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Document', 'Category', 'Uploaded'],
      ...S.docs.map(d => [d.name, d.category, d.uploadedAt ? fmtDate(d.uploadedAt.toDate()) : ''])]), 'Documents');
    XLSX.writeFile(wb, `${(c.name || 'client').replace(/[^\w ]+/g, '').trim()}-${todayISO()}.xlsx`);
  },
};

async function setAccess(uid, revoked) {
  await guard(async () => {
    await updateDoc(doc(db, 'users', uid), { role: revoked ? 'revoked' : 'client' });
    const users = (S.client.portalUsers || []).map(u => u.uid === uid ? { ...u, revoked } : u);
    await updateDoc(doc(db, 'clients', S.cid), { portalUsers: users });
    S.client.portalUsers = users; render();
  }, revoked ? 'Access revoked' : 'Access restored');
}

/* ================= forms ================= */
const F = {
  firmAdd: fd => guard(async () => {
    const name = String(fd.get('name')).trim(), email = String(fd.get('email')).trim().toLowerCase(), owner = String(fd.get('owner')).trim();
    const fid = 'f' + Date.now().toString(36);
    await M.setDoc(M.doc(db, 'firms', fid), { name, ownerName: owner, ownerEmail: email, createdAt: serverTimestamp(), by: S.profile.email });
    await M.setDoc(M.doc(db, 'invites', email), { role: 'admin', firmId: fid, name: owner, firmName: name, createdAt: serverTimestamp() });
    S.firms = null; render();
  }, 'Firm added – ask them to sign in at this same address'),
  inviteStaff: fd => guard(async () => {
    const email = String(fd.get('email')).trim().toLowerCase();
    await M.setDoc(M.doc(db, 'invites', email), { role: 'admin', ...(FID ? { firmId: FID } : {}), name: String(fd.get('name')).trim(), createdAt: serverTimestamp() });
    render();
  }, 'Allowed – they get access the first time they sign in'),
  setBooks: fd => { const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
    set('tallyPort', String(fd.get('port') || '').replace(/\D/g, '') || '9000'); set('cadesk.aiKey', String(fd.get('key') || '').trim()); set('cadesk.aiModel', String(fd.get('model') || '').trim() || 'claude-sonnet-5-5'); set('cadesk.readMode', fd.get('mode') || 'both');
    toast('Saved'); render(); },
  login: fd => guard(() => signInWithEmailAndPassword(auth, fd.get('email').trim(), fd.get('pw'))),
  setup: fd => guard(async () => {
    settingUp = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, fd.get('email').trim(), fd.get('pw'));
      const b = writeBatch(db);
      b.set(doc(db, 'users', cred.user.uid), { role: 'admin', name: fd.get('name'), email: cred.user.email, createdAt: serverTimestamp() });
      b.set(doc(db, 'meta', 'setup'), { firmName: fd.get('firm'), createdAt: serverTimestamp() });
      await b.commit();
      settingUp = false; await boot(cred.user);
    } finally { settingUp = false; }
  }, 'Firm set up. Welcome!'),
  master: (fd, form) => guard(async () => {
    const data = {};
    for (const [k, , t] of FIELDS) {
      if (GST_KEYS.has(k)) continue;
      if (t === 'bool') data[k] = form.elements[k].checked;
      else { let v = (fd.get(k) || '').trim(); if (UPPER.has(k)) v = v.toUpperCase(); data[k] = v; }
    }
    if (!data.name) throw new Error('Legal name is required.');
    if (data.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(data.pan)) throw new Error('PAN format looks wrong (e.g. ABCDE1234F).');
    data.updatedAt = serverTimestamp();
    if (S.cid) await updateDoc(doc(db, 'clients', S.cid), data);
    else { const itr = S.client?.category === 'itr'; S.cid = (await addDoc(collection(db, 'clients'), { ...data, ...regMirror([]), ...(S.client?.category ? { category: S.client.category } : {}), portalUsers: [], createdAt: serverTimestamp() })).id; S.tab = itr ? 'master' : 'gst'; }
    await loadClients(); await openClient(S.cid); render(); autoTasks(); GD.pushSoon(S.cid);
  }, 'Saved'),
  cred: (fd, form) => guard(async () => {
    if (!S.cid) throw new Error('Save the client master data first.');
    const data = Object.fromEntries(['portal', 'label', 'url', 'username', 'password', 'notes', 'gstin'].map(k => [k, (fd.get(k) || '').trim()]));
    if (!GST_PORTALS.has(data.portal)) data.gstin = '';
    data.updatedAt = serverTimestamp(); data.updatedBy = S.profile.email;
    const id = form.dataset.id;
    if (id) await setDoc(doc(db, 'clients', S.cid, 'credentials', id), data, { merge: true });
    else await addDoc(collection(db, 'clients', S.cid, 'credentials'), data);
    closeModal(); await openClient(S.cid); render(); GD.pushSoon(S.cid);
  }, 'Login saved'),
  saveReg: (fd, form) => guard(async () => {
    const id = form.dataset.id;
    const r = Object.fromEntries(['gstin', 'state', 'tradeName', 'label', 'address', 'gstFreq', 'regDate', 'status'].map(k => [k, (fd.get(k) || '').trim()]));
    r.gstin = r.gstin.toUpperCase().replace(/\s/g, '');
    if (!GSTIN_RE.test(r.gstin)) throw new Error('GSTIN format looks wrong (15 characters, e.g. 09ABCDE1234F1Z5).');
    if (S.client.pan && r.gstin.slice(2, 12) !== S.client.pan) { if (!confirm(`This GSTIN is for PAN ${r.gstin.slice(2, 12)}, but the client's PAN is ${S.client.pan}. Save anyway?`)) return; }
    if (!r.state) r.state = stateOf(r.gstin);
    const regs = regsOf(S.client).map(x => ({ ...x }));
    if (regs.some(x => x.gstin === r.gstin && x.id !== id)) throw new Error('This GSTIN is already added for this client.');
    if (id) Object.assign(regs.find(x => x.id === id), r); else regs.push({ id: newRegId(), ...r });
    closeModal(); await saveRegs(regs); GD.pushSoon(S.cid);
  }, 'GST registration saved'),
  trackFrom: fd => guard(async () => {
    S.trackFrom = fd.get('d'); await updateDoc(doc(db, 'meta', 'setup'), { trackFrom: S.trackFrom }); closeModal(); render();
  }, 'Saved'),
  bulkFiled: fd => guard(async () => {
    const upto = new Date(fd.get('upto') + 'T23:59'), kinds = new Set(fd.getAll('k'));
    const rows = dashRows().filter(r => r.overdue && r.due <= upto && kinds.has(r.form.replace(/ — .*$/, '')));
    if (!rows.length) throw new Error('Nothing matches.');
    if (!confirm(`Mark ${rows.length} return(s) as filed?`)) return;
    let b = writeBatch(db), n = 0;
    for (const r of rows) {
      const data = { status: 'filed', filedOn: fd.get('filedOn') || '', ack: '', remarks: 'Bulk-marked (filed before CA Desk)', by: S.profile.email, at: serverTimestamp() };
      b.set(doc(db, 'clients', r.c.id, 'filings', r.key), data); S.allFilings[`${r.c.id}|${r.key}`] = data;
      if (++n % 400 === 0) { await b.commit(); b = writeBatch(db); }
    }
    await b.commit(); closeModal(); render(); toast(`${n} return(s) marked as filed`);
  }),
  todoSave: fd => guard(async () => {
    const cv = fd.get('c'), c = pickClient(cv);
    if (cv.trim() && !c) throw new Error(`No client matches "${cv}". Pick one from the list or leave it blank.`);
    const id = await T.create({ clientId: c?.id || '', catId: 'GEN', title: fd.get('title').trim(), due: fd.get('due') || '', priority: fd.get('priority'), assignee: fd.get('assignee') || '', extra: { kind: 'todo' } });
    const note = fd.get('note').trim(); if (note) { const t = S.tasks.find(x => x.id === id); t.notes = [{ at: new Date().toISOString(), by: S.profile?.name || S.profile?.email || 'Owner', text: note }]; await updateDoc(doc(db, 'tasks', id), { notes: t.notes }); }
    closeModal(); render();
  }, 'To-do added'),
  fabReminder: fd => guard(async () => {
    const cv = fd.get('c'), c = pickClient(cv);
    if (cv.trim() && !c) throw new Error(`No client matches "${cv}". Pick one from the list or leave it blank.`);
    const id = await T.create({ clientId: c?.id || '', catId: 'GEN', title: fd.get('title').trim(), due: fd.get('due'), priority: fd.get('priority'),
      assignee: fd.get('assignee') || '', extra: { kind: 'reminder', remindTime: fd.get('time') || '' } });
    const note = fd.get('note').trim(); if (note) { const t = S.tasks.find(x => x.id === id); t.notes = [{ at: new Date().toISOString(), by: S.profile?.name || S.profile?.email || 'Owner', text: note }]; await updateDoc(doc(db, 'tasks', id), { notes: t.notes }); }
    closeModal(); render();
  }, 'Reminder saved — it shows on the Dashboard and in Tasks'),
  fabRemind: fd => {
    const c = pickClient(fd.get('c')); if (!c) return toast('Pick a client from the list');
    const t = dayStart(new Date()), to = new Date(t); to.setDate(to.getDate() + 30);
    const keys = dueRows({ back: 365, ahead: 30 }).filter(r => r.c.id === c.id).map(r => r.key);
    closeModal(); openReminder(c.id, keys, 'wa');
  },
  exBulkMove: fd => guard(async () => {
    const ids = [...S.sel], data = { exOn: fd.get('exOn'), exReason: fd.get('exReason'), exNote: '' };
    for (const id of ids) await exMove(id, data, true, true);
    S.sel = new Set(); closeModal(); render();
  }, 'Moved to ex-clients — nothing was deleted'),
  exMove: fd => guard(async () => {
    const cid = S.cid;
    await exMove(cid, { exOn: fd.get('exOn'), exReason: fd.get('exReason'), exNote: (fd.get('exNote') || '').trim() }, !!fd.get('cancel'), !!fd.get('revoke'));
    closeModal(); await openClient(cid); render();
  }, 'Moved to ex-clients — nothing was deleted'),
  filed: (fd, form) => guard(async () => {
    const { cid, key } = form.dataset;
    const data = { status: 'filed', filedOn: fd.get('filedOn'), ack: fd.get('ack').trim(), remarks: fd.get('remarks').trim(), by: S.profile.email, at: serverTimestamp() };
    await setDoc(doc(db, 'clients', cid, 'filings', key), data);
    S.allFilings[`${cid}|${key}`] = data; if (cid === S.cid) S.filings[key] = data;
    await T.markDone(cid, key, data.ack); // its task (if any) moves to Completed
    closeModal(); render();
  }, 'Marked as filed'),
  newClientLogin: fd => guard(async () => {
    if (!S.cid) throw new Error('Save the client first.');
    const email = fd.get('email').trim();
    const cred = await createUserWithEmailAndPassword(secAuth(), email, fd.get('pw'));
    await signOut(secAuth());
    await setDoc(doc(db, 'users', cred.user.uid), { role: 'client', clientId: S.cid, ...(FID ? { firmId: FID } : {}), email, name: S.client.name || '', createdAt: serverTimestamp() });
    await updateDoc(doc(db, 'clients', S.cid), { portalUsers: arrayUnion({ uid: cred.user.uid, email }) });
    await openClient(S.cid, 'access'); await loadClients(); render();
  }, 'Client login created — share the email and temporary password with the client'),
  newStaff: fd => guard(async () => {
    const email = fd.get('email').trim();
    const cred = await createUserWithEmailAndPassword(secAuth(), email, fd.get('pw'));
    await signOut(secAuth());
    await setDoc(doc(db, 'users', cred.user.uid), { role: 'admin', ...(FID ? { firmId: FID } : {}), name: fd.get('name').trim(), email, createdAt: serverTimestamp() });
    render(); loadStaff();
  }, 'Staff login created'),
  firm: fd => guard(async () => {
    S.firm = fd.get('firm').trim(); setBooksDay(fd.get('booksDay')); await updateDoc(doc(db, 'meta', 'setup'), { firmName: S.firm, booksDay: booksDay() }); render(); loadStaff();
  }, 'Saved'),
  compNewSave: fd => guard(async () => {
    const name = String(fd.get('name')).trim(), edit = fd.get('edit');
    let grp = fd.get('grp'); if (grp === '__new') grp = String(fd.get('newGrp') || '').trim() || 'Other work';
    const freq = fd.get('freq'), list = [...(S.customComps || [])];
    const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 14) || 'WORK';
    const item = { id: edit || 'svc:' + name, name, grp, freq, day: +fd.get('day') || 15, lag: +fd.get('lag') || 0, month: +fd.get('month') || 9,
      code: (edit && list.find(x => x.id === edit)?.code) || ('CUS' + slug + (list.some(x => x.code === 'CUS' + slug) ? Date.now().toString(36).slice(-3).toUpperCase() : '')) };
    const i = list.findIndex(x => x.id === item.id); if (i >= 0) list[i] = item; else list.push(item);
    await saveCustomComps(list);
    closeModal(); S.compSel = item.id; S.compPick = null; autoTasks(); render();
    setTimeout(() => document.getElementById('compPanel')?.scrollIntoView({ behavior: 'smooth' }), 60);
  }, 'Saved — now tick the clients it applies to'),
  applyOcr: (fd, form) => guard(async () => {
    const { res, file, mode } = S.pending;
    const val = k => { let v = (fd.get('f_' + k) || '').trim(); if (UPPER.has(k)) v = v.toUpperCase(); return v; };
    const upd = {};
    for (const k of Object.keys(res.fields)) if (!GST_KEYS.has(k) && form.elements['use_' + k]?.checked && val(k)) upd[k] = val(k);
    let reg = null;
    if (res.fields.gstin && val('gstin')) {
      const g = val('gstin').replace(/\s/g, '');
      if (!GSTIN_RE.test(g)) throw new Error('The GSTIN read from the document looks wrong — correct it in the box.');
      reg = Object.fromEntries(Object.entries({ gstin: g, state: val('state') || stateOf(g), tradeName: val('tradeName'), address: val('address'),
        regDate: res.fields.gstRegDate ? val('gstRegDate') : '', gstFreq: res.fields.gstFreq ? val('gstFreq') : '' }).filter(([, v]) => v));
    }
    let cid = mode === 'update' ? S.cid : (fd.get('target') || null);
    if (cid) {
      const base = cid === S.cid ? S.client : S.clients.find(c => c.id === cid);
      const data = { ...upd, updatedAt: serverTimestamp() };
      if (reg) {
        let regs = regsOf(base).map(r => ({ ...r }));
        const ex = regs.find(r => r.gstin === reg.gstin);
        if (ex) Object.assign(ex, reg); else regs = mergeReg(regs, reg);
        Object.assign(data, regMirror(regs));
      }
      if (reg) await tagLegacyCreds(cid, base);
      await updateDoc(doc(db, 'clients', cid), data);
    } else {
      if (!upd.name) throw new Error('Legal name is needed to create the client.');
      const regs = reg ? [{ id: newRegId(), status: 'Active', gstFreq: 'Monthly', ...reg }] : [];
      cid = (await addDoc(collection(db, 'clients'), { ...upd, ...regMirror(regs), portalUsers: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp() })).id;
    }
    if (form.elements.saveDoc?.checked) await saveFile(cid, file, fd.get('cat'));
    closeModal(); await loadClients(); await openClient(cid, reg ? 'gst' : 'master'); render();
  }, 'Master data updated'),
};

/* ================= change handlers ================= */
const C = {
  cloudImport: el => {
    const f = el.files[0]; if (!f) return;
    if (!confirm('Import this backup into the cloud database? Records with the same IDs will be overwritten.')) return;
    guard(async () => { const n = await importDocs(JSON.parse(await f.text()).docs || {}); await afterImport(n); });
  },
  restore: el => {
    const f = el.files[0]; if (!f) return;
    if (!confirm('Replace ALL data in this browser with the backup? Current data will be overwritten.')) return;
    guard(async () => { await M.importAll(await f.text()); location.reload(); });
  },
  dashDays: el => { S.dashDays = +el.value; render(); },
  selClient: el => { el.checked ? S.sel.add(el.value) : S.sel.delete(el.value); render(); },
  selAll: el => { document.querySelectorAll('[data-change=selClient]').forEach(i => el.checked ? S.sel.add(i.value) : S.sel.delete(i.value)); render(); },
  folderAttach: el => {
    const files = [...el.files]; el.value = '';
    if (!files.length) return;
    let n = 0;
    guard(async () => { n = await folderAttach(files); render(); }).then(() => { if (n) toast(`${n} document(s) attached`); });
  },
  consChange: el => { // keep what was typed, then redraw the form for the new constitution
    const form = el.form, c = S.client ||= {};
    for (const [k, , t] of FIELDS) { const e = form.elements[k]; if (!e) continue; c[k] = t === 'bool' ? e.checked : e.value; }
    render();
  },
  stateF: el => { S.stateF = el.value; S.sel = new Set(); render(); },
  showF: el => { S.showF = el.value; S.sel = new Set(); render(); },
  consF: el => { S.consF = el.value; S.sel = new Set(); render(); },
  compPick: el => { el.checked ? S.compPick.add(el.value) : S.compPick.delete(el.value); el.closest('.cpick')?.classList.toggle('on', el.checked);
    const h = document.querySelector('#compPanel h2 .muted'); if (h) h.textContent = h.textContent.replace(/^\(\d+/, '(' + S.compPick.size); },
  compGrpSel: el => { const b = document.getElementById('newGrpBox'); if (b) b.style.display = el.value === '__new' ? '' : 'none'; },
  compFreqSel: el => { const f = el.form, v = el.value; f.querySelector('#dueBox').style.display = v === 'none' ? 'none' : ''; f.querySelectorAll('.freqA').forEach(x => x.style.display = v === 'annual' ? '' : 'none'); f.querySelectorAll('.nofreqA').forEach(x => x.style.display = v === 'annual' ? 'none' : ''); },
  compConsT: el => {
    let cur = Array.isArray(S.compCons) ? [...S.compCons] : [];
    if (el.value === '__all') cur = []; else cur = el.checked ? [...cur, el.value] : cur.filter(x => x !== el.value);
    S.compCons = cur; S.compConsOpen = true; render();
  },
  dueRange: el => { if (el.value === 'pick') { S.dueF.pick = true; render(); document.querySelector('.mpick')?.showPicker?.(); return; } S.dueF.pick = false; S.dueF.range = el.value; if (el.value === thisMonthKey() || ['overdue', '7', '30', '90'].includes(el.value)) rememberDueRange(el.value); S.dueDay = ''; render(); },
  dueMonth: el => { if (el.value) { S.dueF.range = 'm:' + el.value; S.dueDay = ''; render(); } },
  dueColF: el => {
    const k = el.dataset.k, boxes = [...el.closest('.hmenu').querySelectorAll('input[type=checkbox]')];
    const on = boxes.filter(b => b.checked).map(b => b.value);
    if (on.length === boxes.length) delete S.dueCol.f[k]; else S.dueCol.f[k] = new Set(on);
    render();
  },
  dueF: el => { S.dueF[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; render(); },
  vertSel: el => A.vert({ id: el.value }),
  todoDone: el => guard(async () => { const x = S.tasks.find(t => t.id === el.dataset.id); if (!x) return; await T.patch(x.id, { status: 'Completed' }, `Status: ${x.status || 'Not started'} → Completed`); render(); }, 'Done ✓'),
  portalPick: el => { const u = el.form.elements.url; u.value = portalByKey(el.value).url; },
  uploadDocs: el => guard(async () => {
    const cat = $('#docCat').value;
    for (const f of el.files) { busy(true, `Uploading ${f.name}…`); await saveFile(S.cid, f, cat); }
    await openClient(S.cid); render();
  }, 'Uploaded'),
  ocrFile: async el => {
    const file = el.files[0]; if (!file) return;
    const st = $('#ocrStatus'); st.textContent = 'Reading document…';
    try {
      const res = await extractFromFile(file, m => st.textContent = m);
      S.pending = { ...S.pending, res, file };
      if (res.type === 'MCA Master Data' && S.pending.mode === 'update' && COMPANYISH.includes(S.client?.constitution)) { A.mcaImport(); DR.show(res, file); return; }
      st.textContent = `Detected: ${res.type}. ${Object.keys(res.fields).length} field(s) found.`;
      $('#ocrResult').innerHTML = ocrReview(res);
    } catch (e) { console.error(e); st.textContent = 'Could not read this file: ' + e.message; }
  },
  xlFile: async el => {
    const file = el.files[0]; if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
      const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false, dateNF: 'dd-mm-yyyy' });
      S.importRows = groupXlRows(raw.map(parseXlRow).filter(r => r.f.name || r.f.pan || r.reg));
      render();
    } catch (e) { toast('Could not read the Excel file: ' + e.message, 6000); }
  },
};

function parseXlRow(row) {
  const byNorm = {}; for (const [k, v] of Object.entries(row)) byNorm[norm(k)] = String(v ?? '').trim();
  const get = h => byNorm[norm(h)] ?? '';
  const f = {};
  for (const [h, k] of XL_FIELDS) {
    let v = get(h) || get(h.replace(/\s*\(.*\)/, ''));
    if (BOOLS.has(k)) { f[k] = /^(y|yes|true|1)$/i.test(v); continue; }
    if (k === 'doi' || k === 'gstRegDate') v = toISO(v);
    if (UPPER.has(k)) v = v.toUpperCase().replace(/\s/g, '');
    if (k === 'gstFreq' && v) v = /qrmp|quarter/i.test(v) ? 'QRMP' : /comp/i.test(v) ? 'Composition' : /not|no/i.test(v) ? 'Not registered' : 'Monthly';
    if (k === 'constitution' && v) v = CONSTS.find(c => norm(c) === norm(v)) || v;
    if (v) f[k] = v;
  }
  if (!f.pan && f.gstin && GSTIN_RE.test(f.gstin)) f.pan = f.gstin.slice(2, 12);
  const reg = f.gstin ? Object.fromEntries(Object.entries({ gstin: f.gstin, state: f.state || stateOf(f.gstin), tradeName: f.tradeName, address: f.address,
    regDate: f.gstRegDate, gstFreq: f.gstFreq || 'Monthly', label: get('Branch') }).filter(([, v]) => v)) : null;
  for (const k of GST_KEYS) delete f[k];
  const creds = [];
  for (const p of XL_PORTALS) {
    const u = get(`${p.short} User`), pw = get(`${p.short} Password`);
    if (u || pw) creds.push({ portal: p.key, username: u, password: pw, gstin: GST_PORTALS.has(p.key) && reg ? reg.gstin : '' });
  }
  return { f, reg, creds };
}
// rows with the same PAN (or client code / name) become one client with several GST registrations
function groupXlRows(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = r.f.pan ? 'pan:' + r.f.pan : r.f.code ? 'code:' + r.f.code : 'name:' + norm(r.f.name);
    const g = groups.get(key) || { f: {}, regs: [], creds: [] };
    for (const [k, v] of Object.entries(r.f)) if (g.f[k] === undefined || g.f[k] === '' || g.f[k] === false) g.f[k] = v;
    if (r.reg) g.regs = mergeReg(g.regs, r.reg);
    for (const c of r.creds) if (!g.creds.some(x => x.portal === c.portal && (x.gstin || '') === (c.gstin || ''))) g.creds.push(c);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const gs = g.regs.map(r => r.gstin);
    const m = (g.f.pan && S.clients.find(c => c.pan === g.f.pan))
      || S.clients.find(c => gs.some(x => (c.gstins || []).includes(x) || c.gstin === x))
      || (g.f.code && S.clients.find(c => c.code && c.code === g.f.code));
    g._match = m?.id || null;
  }
  return [...groups.values()];
}

function ocrTarget(res) {
  const { mode } = S.pending, g = res.fields.gstin, pan = res.fields.pan;
  if (mode === 'update') return S.client;
  return S.clients.find(c => (g && ((c.gstins || []).includes(g) || c.gstin === g)) || (pan && c.pan === pan)) || null;
}
function ocrReview(res) {
  const { mode } = S.pending;
  const target = ocrTarget(res);
  const g = res.fields.gstin;
  const reg = g && target ? regsOf(target).find(r => r.gstin === g) : null;
  const REGMAP = { gstin: 'gstin', gstRegDate: 'regDate', gstFreq: 'gstFreq' };
  const cur = k => !target ? '' : REGMAP[k] ? (reg ? reg[REGMAP[k]] || '' : '') : target[k] ?? '';
  const keys = Object.keys(res.fields);
  if (!keys.length) return `<p class="warn">No details could be read. Try a clearer scan or a digitally downloaded PDF. You can still save the document from the client's Documents tab.</p>`;
  const showCur = !!target;
  return `<form data-form="applyOcr">
    ${mode === 'new' && target ? `<p class="warn">A client with this PAN/GSTIN exists: <b>${esc(target.name)}</b>.
      <label class="chk"><input type="checkbox" name="target" value="${target.id}" checked> Add to that client instead of creating a new one</label></p>` : ''}
    ${g ? `<p class="ok small">GSTIN <b class="mono">${esc(g)}</b> (${esc(res.fields.state || stateOf(g))}) will be ${reg ? 'updated in' : 'added to'} the client's GST registrations, with this certificate's trade name, address and date.</p>` : ''}
    <table class="tbl review"><thead><tr><th></th><th>Field</th><th>Read from document</th>${showCur ? '<th>Currently saved</th>' : ''}</tr></thead><tbody>
    ${keys.map(k => {
      const cv = cur(k);
      const differs = cv && String(cv) !== String(res.fields[k]);
      const tag = k === 'people' || k === 'address' ? 'textarea' : 'input';
      const input = tag === 'textarea' ? `<textarea name="f_${k}" rows="2">${esc(res.fields[k])}</textarea>` : `<input name="f_${k}" value="${esc(res.fields[k])}">`;
      return `<tr><td><input type="checkbox" name="use_${k}" ${!cv ? 'checked' : ''}></td><td>${label(k)}${differs ? ' <span class="tag amber">differs</span>' : ''}</td>
        <td>${input}</td>${showCur ? `<td class="muted small">${esc(cv)}</td>` : ''}</tr>`;
    }).join('')}</tbody></table>
    <p class="muted tiny">Ticked fields update the client's master data. The GST registration always takes this certificate's GSTIN, state, trade name, address and date.</p>
    <div class="row wrap">
      <label class="chk"><input type="checkbox" name="saveDoc" checked> Also save this document to the client's Documents as</label>
      <select name="cat">${DOC_CATS.map(c => `<option ${c === res.type ? 'selected' : ''}>${c}</option>`).join('')}</select>
    </div>
    <div class="btns"><button class="primary">${mode === 'new' && !target ? 'Create client' : 'Apply to client'}</button>
      <button type="button" data-act="closeModal">Cancel</button></div>
  </form>`;
}

/* ================= files (stored in Firestore chunks — works on the free plan) ================= */
const CHUNK = 700000;
function fileToB64(file) {
  return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = bad; r.readAsDataURL(file); });
}
async function saveFile(cid, file, category, extra = {}) {
  if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is over 10 MB.`);
  const b64 = await fileToB64(file);
  const n = Math.max(1, Math.ceil(b64.length / CHUNK));
  const ref = doc(collection(db, 'clients', cid, 'docs'));
  let batch = writeBatch(db), ops = 0;
  for (let i = 0; i < n; i++) {
    batch.set(doc(db, 'clients', cid, 'docs', ref.id, 'chunks', String(i).padStart(4, '0')), { d: b64.slice(i * CHUNK, (i + 1) * CHUNK) });
    if (++ops >= 6) { await batch.commit(); batch = writeBatch(db); ops = 0; }
  }
  batch.set(ref, { name: file.name, mime: file.type || 'application/octet-stream', size: file.size, category: category || 'Other', chunks: n, uploadedAt: serverTimestamp(), uploadedBy: S.profile.email, ...extra });
  await batch.commit();
  return ref.id;
}
// Attach certificates from a picked folder using the prepared list in meta/docImport ({items:[{p,c,t}]}).
async function folderAttach(files) {
  const m = (await getDoc(doc(db, 'meta', 'docImport'))).data();
  const items = m?.items || [];
  if (!items.length) throw new Error('No document list has been prepared yet.');
  const byPath = new Map();
  for (const f of files) {
    const segs = (f.webkitRelativePath || f.name).split('/');
    for (let k = 0; k < Math.min(segs.length, 4); k++) byPath.set(segs.slice(k).join('/').toLowerCase(), f);
  }
  const names = Object.fromEntries(S.clients.map(c => [c.id, c.name]));
  const existing = {};
  let added = 0, had = 0, done = 0; const missing = [], failed = [];
  for (const it of items) {
    done++;
    if (!names[it.c]) continue; // client deleted since the list was made
    const f = byPath.get(it.p.toLowerCase());
    if (!f) { missing.push(it.p); continue; }
    existing[it.c] ||= new Set((await getDocs(collection(db, 'clients', it.c, 'docs'))).docs.map(d => `${d.data().name}|${d.data().size}`));
    if (existing[it.c].has(`${f.name}|${f.size}`)) { had++; continue; }
    busy(true, `Attaching ${done} of ${items.length}: ${names[it.c]} – ${f.name}`);
    try { await saveFile(it.c, f, it.t); existing[it.c].add(`${f.name}|${f.size}`); added++; }
    catch (e) { failed.push(`${it.p} (${niceErr(e)})`); }
  }
  // keep only what is still to do, so the list of file names doesn't linger where client logins could read it
  const left = items.filter(it => names[it.c] && !byPath.get(it.p.toLowerCase()));
  await setDoc(doc(db, 'meta', 'docImport'), { items: left, lastRun: serverTimestamp(), lastAdded: added });
  if (S.cid && S.view === 'client') S.docs = (await getDocs(collection(db, 'clients', S.cid, 'docs'))).docs.map(d => ({ id: d.id, ...d.data() }));
  S.attachReport = `<div class="note"><b>${added}</b> document(s) attached${had ? `, ${had} were already there` : ''}.
    ${missing.length ? `<details><summary>${missing.length} file(s) not found in the chosen folder</summary><div class="tiny mono">${missing.map(esc).join('<br>')}</div></details>` : ''}
    ${failed.length ? `<details open><summary>${failed.length} failed</summary><div class="tiny">${failed.map(esc).join('<br>')}</div></details>` : ''}</div>`;
  return added;
}
async function deleteDocFile(cid, id) {
  for (const c of (await getDocs(collection(db, 'clients', cid, 'docs', id, 'chunks'))).docs) await deleteDoc(c.ref);
  await deleteDoc(doc(db, 'clients', cid, 'docs', id));
}
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ================= import into cloud ================= */
function readLocalIDB() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open('ca-desk-local', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs');
    r.onerror = () => bad(r.error);
    r.onsuccess = () => {
      const out = {}, idb = r.result;
      if (!idb.objectStoreNames.contains('docs')) return ok(out);
      const c = idb.transaction('docs').objectStore('docs').openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } else ok(out); };
      c.onerror = () => bad(c.error);
    };
  });
}
const revive = v => {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    if ('__ts' in v) return new Date(v.__ts);
    if ('seconds' in v && Object.keys(v).length <= 2 && typeof v.seconds === 'number') return new Date(v.seconds * 1000);
    const o = {}; for (const [k, x] of Object.entries(v)) o[k] = revive(x); return o;
  }
  return v;
};
async function importDocs(docs) {
  const keys = Object.keys(docs).filter(k => k.startsWith('clients/') || k.startsWith('tasks/') || k === 'meta/workflow' || k === 'meta/counters');
  let batch = writeBatch(db), n = 0, inBatch = 0;
  for (const k of keys) {
    const data = revive(docs[k]);
    if (/^clients\/[^/]+$/.test(k)) data.portalUsers = [];
    batch.set(doc(db, ...k.split('/')), data);
    n++;
    if (++inBatch >= (k.includes('/chunks/') ? 5 : 200)) { busy(true, `Importing… ${n} of ${keys.length}`); await batch.commit(); batch = writeBatch(db); inBatch = 0; }
  }
  await batch.commit();
  return n;
}
async function afterImport(n) {
  await loadClients(); await loadAllFilings(); await T.load(); render(); loadStaff(); autoTasks();
  toast(`Imported ${n} records into the cloud`, 5000);
}

/* ================= task manager ================= */
const T = initTasks({ saveClientServices: (id, services) => updateDoc(doc(db, 'clients', id), { services }), S, A, F, C, esc, toast, modal, closeModal, guard, fmtDate, isoToDisp, todayISO, dueItems, isAdmin, $, render: () => render(), db, remindBtns: (...a) => remindBtns(...a), payslipSection: t => PS.section(t),
  payCard: t => PAY.card(t), taskFiles: t => TF.section(t), isPayTask: t => PAY.isPay(t), openPay: (tid, filing) => PAY.challanForm(tid, filing),
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, query, where } });

initDriveImport({ S, A, C, esc, toast, modal, closeModal, db, LOCAL, regsOf, regMirror, mergeReg, newRegId, stateOf, GSTIN_RE,
  saveFile, loadClients, render: () => render(), fs: { doc, getDoc, setDoc, updateDoc, addDoc, collection, serverTimestamp } });
initSend({ S, A, C, esc, toast, modal, closeModal, regsOf, stateOf, isoToDisp, fmtDate, db, saveBlob,
  fs: { doc, getDocs, collection, updateDoc, arrayUnion } });

const PAY = initPayments({ S, A, C, F, esc, toast, modal, closeModal, guard, render: () => render(), isAdmin, isoToDisp, todayISO, db, saveFile, saveBlob, T, WA_ICON, MAIL_ICON,
  fs: { doc, getDocs, setDoc, collection } });
const TF = initTaskFiles({ S, A, C, esc, toast, modal, closeModal, guard, render: () => render(), isAdmin, isoToDisp, db, saveFile, saveBlob, T, WA_ICON, MAIL_ICON, busy,
  fs: { doc, getDocs, deleteDoc, collection, query, where } });
const lastReminder = c => (c.reminders || []).slice().sort((a, b) => (a.at || '').localeCompare(b.at || '')).pop() || null;
// "Request data": the client's pending returns (next 30 days) + the books data still missing, ready for WhatsApp / email
const openDataRequest = cid => { const keys = dueRows({ back: 365, ahead: 30 }).filter(r => r.c.id === cid).map(r => r.key); openReminder(cid, keys, 'wa', true); };
const BS = initBooksStatus({ S, A, C, F, esc, toast, modal, closeModal, guard, render: () => render(), isoToDisp, db, busy, dispName, isAdmin, isItrOnly: c => isItrOnly(c), openDataRequest, lastReminder,
  fs: { doc, getDoc, setDoc, updateDoc } });
const BK = initBooks({ S, A, C, F, esc, toast, modal, closeModal, guard, render: () => render(), isoToDisp, todayISO, db, saveFile, busy, dispName, regsOf, isAdmin,
  fs: { doc, getDoc, setDoc, getDocs, addDoc, updateDoc, deleteDoc, collection, serverTimestamp, writeBatch } });
const DR = initDirectors({ S, A, C, F, esc, toast, modal, closeModal, guard, render: () => render(), isoToDisp, isAdmin, db, fs: { doc, updateDoc, serverTimestamp }, saveFile, openClient: (...a) => openClient(...a), loadClients: () => loadClients(), busy });
const G1 = initGstr1({ STATE_CODES, extCard, extVer, extAtLeast, EXT_VER, S, A, C, F, esc, toast, modal, closeModal, guard, render: () => render(), isoToDisp, todayISO, db, saveFile, saveBlob, T, busy, extractText, dispName, isoLocalD,
  portalLogin: gstLogin, gstCred, fs: { doc, setDoc, getDocs, collection, serverTimestamp, query, where } });
const DSC = initDsc({ S, A, C, F, esc, toast, modal, closeModal, guard, render: () => render(), isAdmin, isoToDisp, todayISO, db, saveBlob, WA_ICON, MAIL_ICON,
  fs: { doc, getDocs, setDoc, deleteDoc, collection } });
const GD = initGstDesk({ S, A, C, esc, toast, guard, render: () => render(), regsOf, dispName, isoToDisp, db, isAdmin, loadClients, newRegId, stateOf, fs: { getDocs, collectionGroup, collection, doc, addDoc, setDoc, updateDoc, serverTimestamp } });
const PS = initPayslips({ S, A, C, F, esc, toast, modal, closeModal, guard, render: () => render(), isoToDisp, db, saveBlob, busy, WA_ICON, MAIL_ICON,
  fs: { doc, getDocs, setDoc, updateDoc, deleteDoc, collection, writeBatch, arrayUnion } });

/* ================= event wiring ================= */
document.addEventListener('click', e => {
  if (!e.target.closest('.gsearch')) $('#gqres')?.classList.remove('show');
  if (e.target.closest('[data-stop]') && !e.target.closest('button')) return;
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (e.target.closest('input,select,textarea') && el.tagName === 'TR') return;
  const fn = A[el.dataset.act]; if (!fn) return;
  e.preventDefault(); fn({ ...el.dataset }, el);
});
document.addEventListener('submit', e => {
  const fn = F[e.target.dataset.form]; if (!fn) return;
  e.preventDefault(); fn(new FormData(e.target), e.target, e);
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-change]'); if (el && C[el.dataset.change]) C[el.dataset.change](el, e);
});
document.addEventListener('input', e => {
  if (e.target.id === 'gq') { S.gq = e.target.value; gqResults(); return; }
  if (e.target.id === 'gdQ') { S.gdQ = e.target.value; const p = e.target.selectionStart; render(); const s = $('#gdQ'); s.focus(); s.setSelectionRange(p, p); return; }
  if (e.target.id === 'dscQ') { S.dscF.q = e.target.value; const p = e.target.selectionStart; render(); const s = $('#dscQ'); s.focus(); s.setSelectionRange(p, p); return; }
  if (BS.onInput(e.target) || BK.onInput(e.target)) return;
  if (e.target.id === 'dueQ') {
    S.dueF.q = e.target.value; const pos = e.target.selectionStart; render();
    const s = $('#dueQ'); s.focus(); s.setSelectionRange(pos, pos); return;
  }
  if (e.target.id === 'compQ') {
    S.compQ = e.target.value; const pos = e.target.selectionStart; render();
    const s = $('#compQ'); s.focus(); s.setSelectionRange(pos, pos); return;
  }
  if (e.target.id === 'search') {
    S.search = e.target.value; const pos = e.target.selectionStart; render();
    const s = $('#search'); s.focus(); s.setSelectionRange(pos, pos);
  }
});
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => {
  // Ctrl+K or "/" jumps to search; arrows + Enter pick a result
  if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName))) { const g = $('#gq'); if (g) { e.preventDefault(); g.focus(); g.select(); } return; }
  if (e.target.id === 'gq' && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
    const bs = [...document.querySelectorAll('#gqres button')]; if (!bs.length) return; e.preventDefault();
    let i = bs.findIndex(b => b.classList.contains('active'));
    if (e.key === 'Enter') { (bs[i] || bs[0]).click(); return; }
    bs[i]?.classList.remove('active'); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length; bs[i].classList.add('active'); bs[i].scrollIntoView({ block: 'nearest' });
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); if (S.fab) { S.fab = false; render(); } } });
document.addEventListener('click', e => { if (S.fab && !e.target.closest('.fab')) { S.fab = false; render(); } });
document.addEventListener('click', e => { if (!e.target.closest('.msel')) { document.querySelectorAll('details.msel[open]').forEach(d => d.removeAttribute('open')); S.compConsOpen = false; } });
document.addEventListener('click', e => { if (S.dueMenu && !e.target.closest('.hmenu') && !e.target.closest('[data-act=dueHead]')) { S.dueMenu = null; render(); } });
// Due dates: drag a GSTR-1 / IFF row onto Monthly or QRMP to change that GSTIN's GST filing
// filing frequency read from the portal by the extension → update that GSTIN
const freqSeen = new Set(), freqQueue = [];
async function applyFreq(r) {
  if (!r?.cid || !r.gstin || freqSeen.has(r.id + r.at)) return;
  if (!S.profile || !S.clients?.length) { freqQueue.push(r); return; }
  freqSeen.add(r.id + r.at);
  const c = S.clients.find(x => x.id === r.cid); if (!c) { window.postMessage({ type: 'CAPM_FREQ_ACK', id: r.id }, location.origin); return; }
  const regs = regsOf(c).map(x => ({ ...x })), reg = regs.find(x => x.gstin === r.gstin);
  if (!reg) { window.postMessage({ type: 'CAPM_FREQ_ACK', id: r.id }, location.origin); return; }
  const before = reg.gstFreq || 'Monthly';
  const keep = /composition|not registered/i.test(before) && r.freq === 'QRMP'; // composition dealers file quarterly too — keep their setting
  if (!keep) reg.gstFreq = r.freq;
  reg.freqChecked = isoLocalD(new Date(r.at || Date.now())); reg.freqTable = r.table || [];
  await guard(async () => {
    await tagLegacyCreds(c.id, c);
    await updateDoc(doc(db, 'clients', c.id), { ...regMirror(regs), updatedAt: serverTimestamp() });
    window.postMessage({ type: 'CAPM_FREQ_ACK', id: r.id }, location.origin);
    await loadClients(); if (S.cid === c.id) await openClient(c.id, S.tab); autoTasks(); render();
  }, keep || before === reg.gstFreq ? `${dispName(c)} · ${r.gstin}: ${r.freq === 'QRMP' ? 'Quarterly (QRMP)' : 'Monthly'} — confirmed` : `${dispName(c)} · ${r.gstin}: changed ${before} → ${reg.gstFreq}`);
}
window.addEventListener('message', e => { if (e.source === window && e.data?.type === 'CAPM_FREQ_RESULT') applyFreq(e.data.result); });
setInterval(() => { if (freqQueue.length && S.profile && S.clients?.length) applyFreq(freqQueue.shift()); }, 3000);
let dragRow = null;
document.addEventListener('dragstart', e => {
  const tr = e.target.closest?.('[data-drag-cid]'); if (!tr) return;
  dragRow = { cid: tr.dataset.dragCid, gstin: tr.dataset.dragGstin, from: tr.dataset.dragFrom };
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragRow.gstin);
  document.body.classList.add('dragging-gst');
});
document.addEventListener('dragend', () => { document.body.classList.remove('dragging-gst'); document.querySelectorAll('.dz.over').forEach(x => x.classList.remove('over')); });
document.addEventListener('dragover', e => { const z = e.target.closest?.('[data-drop]'); if (!z || !dragRow) return; e.preventDefault(); document.querySelectorAll('.dz.over').forEach(x => x !== z && x.classList.remove('over')); z.classList.add('over'); });
document.addEventListener('drop', e => {
  const z = e.target.closest?.('[data-drop]'); if (!z || !dragRow) return; e.preventDefault();
  const { cid, gstin } = dragRow, freq = z.dataset.drop; dragRow = null; document.body.classList.remove('dragging-gst');
  setGstFreq(cid, gstin, freq);
});
function setGstFreq(cid, gstin, freq) {
  const c = S.clients.find(x => x.id === cid); if (!c) return;
  const regs = regsOf(c).map(x => ({ ...x })), r = regs.find(x => x.gstin === gstin);
  if (!r) return toast('GSTIN not found on this client.');
  if ((r.gstFreq || 'Monthly') === freq) return toast(`${dispName(c)} (${gstin}) is already ${freq}.`);
  if (!confirm(`Change GST filing of ${dispName(c)} — ${gstin}\nfrom ${r.gstFreq || 'Monthly'} to ${freq}?\n\n${freq === 'QRMP' ? 'IFF (optional) in the first two months of each quarter, GSTR-1 and GSTR-3B quarterly (monthly tax payment is tracked on the GSTR-3B task as Challan generated / Challan paid).' : 'GSTR-1 and GSTR-3B every month.'}`)) return;
  r.gstFreq = freq;
  guard(async () => {
    await tagLegacyCreds(cid, c);
    await updateDoc(doc(db, 'clients', cid), { ...regMirror(regs), updatedAt: serverTimestamp() });
    await loadClients(); autoTasks(); render();
  }, `${dispName(c)} moved to ${freq}`);
}
