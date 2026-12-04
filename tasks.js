import { dispName } from './compliance.js';
// Task manager — departments → work categories (docs required / weighted activities / outcome docs),
// tasks with checklist progress, board & list views, reassign log, notes, timesheet, task-wise fees,
// bulk generation from the compliance calendar, and a read-only view for clients.

const STATUSES = ['Not started', 'In progress', 'Waiting on client', 'Under review', 'Challan generated', 'Challan paid', 'Completed', 'Not required', 'Cancelled'];
// GST payment steps – shown only on GSTR-3B (and CMP-08) tasks; PMT-06 is not a separate task any more
const PAY_ONLY = ['Challan generated', 'Challan paid'];
const isPayTask = x => /^(GSTR3B|CMP08)/i.test(String((x && (x.filingKey || x.key || x.catId)) || x || ''));
const statusesFor = x => isPayTask(x) ? STATUSES : STATUSES.filter(s => !PAY_ONLY.includes(s));
const CLOSED = ['Completed', 'Not required', 'Cancelled'];
const DONE_ST = { filed: 1, na: 1 };
const BOARD = STATUSES.filter(s => s !== 'Cancelled' && s !== 'Not required');
const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'];

const cat = (id, name, docs, acts, outs) => ({ id, name, docs, acts: acts.map(([n, w]) => ({ name: n, weight: w })), outs });
const LABOUR_CATS = () => [
  cat('EPF', 'EPF ECR & payment', ['Attendance / salary sheet', 'New joiners & exits (UAN, KYC)'], [['Prepare ECR', 40], ['Upload ECR', 30], ['Pay challan (TRRN)', 30]], ['ECR receipt / TRRN', 'Challan']),
  cat('ESIC', 'ESIC contribution', ['Attendance / salary sheet', 'New joiners (IP registration)'], [['Upload monthly contribution', 50], ['Pay challan', 50]], ['ESIC challan']),
  cat('PT', 'Professional tax (PT)', ['Salary register', 'Employee count by slab'], [['Compute PT by slab', 40], ['Pay challan', 40], ['File return', 20]], ['PT challan / return acknowledgement']),
  cat('LWF', 'Labour welfare fund (LWF)', ['Employee count for the period'], [['Compute employee & employer share', 50], ['Deposit & file', 50]], ['LWF challan / receipt']),
  cat('PAYROLL', 'Monthly payroll processing', ['Attendance & leave', 'Salary changes, joiners & exits', 'Reimbursement claims'],
    [['Process salary', 40], ['Payslips', 20], ['Bank transfer file', 20], ['TDS on salary computed', 20]], ['Salary register', 'Payslips']),
  cat('SHOPS', 'Shops & Establishment registration / renewal', ['Address proof', 'Owner ID & photo', 'Employee details'], [['Apply / renew online', 70], ['Certificate received', 30]], ['Registration certificate']),
  cat('CLRA', 'Contract Labour (CLRA) returns', ['Contractor details', 'Muster & wage registers'], [['Prepare return', 60], ['File', 40]], ['Return acknowledgement']),
];
// Monthly accounting: the sub-work of each month, each with its own completion date; bank statements one per account
const ACC_DOCS = ['Sales data (branch-wise)', 'Purchase bills (branch-wise)', 'Bank statements (all accounts)', 'Salary / attendance sheet', 'Expense vouchers'];
const ACC_ACTS = [['Sales – branch-wise', 15], ['Purchase – branch-wise', 15], ['Bank statements', 15], ['GST reconciliation', 10], ['Suspense cleared', 10],
  ['Salary sheet', 10], ['EPFO', 5], ['ESIC', 5], ['Debtors confirmation', 8], ['Creditors confirmation', 7]];
const ACC_CAT = () => { const c = cat('BOOKS', 'Monthly accounting', ACC_DOCS, ACC_ACTS, ['MIS / trial balance']); c.acts[2].multi = 'bank'; return c; };
const OLD_BOOKS = 'Voucher entry|Bank reconciliation|Review';
const DATA_ST = ['Not received', 'Partly received', 'Received'];
export const DEFAULT_WORKFLOW = {
  departments: [
    { id: 'gst', name: 'GST', assignee: '', categories: [
      cat('GSTREG', 'GST Registration', ['PAN', 'Aadhaar', 'Photograph', 'Address proof / electricity bill', 'Rent agreement / NOC', 'Bank proof'],
        [['Collect documents', 10], ['File REG-01', 30], ['Reply to clarification', 20], ['Approval received', 40]], ['GST certificate (REG-06)']),
      cat('GSTR1', 'GSTR-1 / IFF', ['Sales register / invoices', 'Credit & debit notes'],
        [['Collect sales data', 20], ['Reconcile with books', 20], ['Prepare & upload', 40], ['File with EVC/DSC', 20]], ['GSTR-1 ARN']),
      cat('GSTR3B', 'GSTR-3B', ['Purchase register', 'Expense bills'],
        [['Download GSTR-2B', 15], ['ITC reconciliation', 35], ['Compute liability', 20], ['Payment challan', 15], ['File return', 15]], ['GSTR-3B ARN', 'Payment challan']),
      cat('CMP08', 'CMP-08', ['Turnover for the quarter'], [['Compute tax', 50], ['File CMP-08', 50]], ['CMP-08 ARN']),
      cat('GSTR9', 'GSTR-9 annual return', ['Books of accounts', 'Monthly returns'], [['Reconcile returns with books', 50], ['Prepare GSTR-9', 30], ['File', 20]], ['GSTR-9 ARN']),
      cat('GSTR4', 'GSTR-4 annual return', ['Purchase details'], [['Prepare', 60], ['File', 40]], ['GSTR-4 ARN']),
    ]},
    { id: 'it', name: 'Income Tax', assignee: '', categories: [
      cat('ITR', 'ITR filing', ['Form 16 / 16A', 'Bank statements', 'Investment proofs (80C/80D)', 'Capital gains statement', 'Books / P&L (business)'],
        [['Download AIS / 26AS / TIS', 10], ['Compute income', 30], ['Review with client', 15], ['File ITR', 30], ['E-verify', 15]], ['ITR-V acknowledgement', 'Computation']),
      cat('3CD', 'Tax audit', ['Books of accounts', 'Ledgers', 'Fixed asset register', 'Stock statement'],
        [['Audit checks', 50], ['Prepare 3CD', 30], ['Upload & client acceptance', 20]], ['Form 3CA/3CB-3CD acknowledgement']),
      cat('ADV', 'Advance tax', ['Estimated income'], [['Estimate liability', 50], ['Pay challan 280', 50]], ['Challan 280']),
    ]},
    { id: 'tds', name: 'TDS', assignee: '', categories: [
      cat('TDSPAY', 'TDS / TCS payment', ['Expense / salary details'], [['Compute TDS', 50], ['Pay challan 281', 50]], ['Challan 281']),
      cat('TDSRET', 'TDS / TCS return', ['Deductee details & PAN', 'Challans'],
        [['Prepare return', 40], ['Validate FVU', 20], ['File return', 30], ['Issue Form 16/16A', 10]], ['Token number', 'Form 16 / 16A']),
    ]},
    { id: 'roc', name: 'Company Law / ROC', assignee: '', categories: [
      cat('AOC4', 'AOC-4 (financials)', ['Signed financials', 'Board report', 'Audit report'], [['Prepare form', 50], ['DSC & file', 50]], ['SRN / challan']),
      cat('MGT7', 'MGT-7 / 7A (annual return)', ['Shareholding', 'Board & AGM details'], [['Prepare form', 50], ['DSC & file', 50]], ['SRN / challan']),
      cat('DIR3', 'DIR-3 KYC', ['Director PAN, Aadhaar, mobile, email'], [['OTP verification', 50], ['File', 50]], ['SRN']),
      cat('DPT3', 'DPT-3', ['Loan details', 'Auditor certificate'], [['Prepare', 50], ['File', 50]], ['SRN']),
      cat('MSME1', 'MSME-1', ['MSME creditors outstanding > 45 days'], [['Prepare', 50], ['File', 50]], ['SRN']),
      cat('LLP8', 'LLP Form 8', ['Statement of accounts & solvency'], [['Prepare', 50], ['DSC & file', 50]], ['SRN']),
      cat('LLP11', 'LLP Form 11', ['Partner contribution details'], [['Prepare', 50], ['DSC & file', 50]], ['SRN']),
      cat('INC', 'Company / LLP incorporation', ['Director/partner KYC', 'Registered office proof', 'DSC'],
        [['Name reservation', 20], ['Draft MOA/AOA / agreement', 30], ['File SPICe+ / FiLLiP', 30], ['Certificate received', 20]], ['Certificate of Incorporation', 'PAN / TAN']),
    ]},
    { id: 'payroll', name: 'Labour law & payroll', assignee: '', categories: LABOUR_CATS() },
    { id: 'acc', name: 'Accounting', assignee: '', categories: [
      ACC_CAT(),
      cat('FS', 'Finalisation of accounts', ['Trial balance', 'Closing stock', 'Confirmations'],
        [['Adjustments & provisions', 40], ['Prepare financials', 40], ['Review & sign', 20]], ['Signed financial statements']),
    ]},
    { id: 'gen', name: 'General', assignee: '', categories: [ cat('GEN', 'General work', [], [['Work done', 100]], []) ]},
  ],
  staff: [],
};

// compliance-calendar key prefix → work category id
const catForKey = key => {
  const p = key.split('-')[0].replace(/H\d$/, '');
  return ({ IFF: 'GSTR1', ADV1: 'ADV', ADV2: 'ADV', ADV3: 'ADV', ADV4: 'ADV' })[p] || p;
};

export function initTasks(ctx) {
  const { S, A, F, C, esc, toast, modal, closeModal, guard, fmtDate, isoToDisp, todayISO, dueItems, isAdmin, $, render, fs, remindBtns, payslipSection, payCard, isPayTask, openPay, taskFiles } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, query, where } = fs;
  const db = ctx.db;
  const T = {};
  const nowISO = () => new Date().toISOString();
  const me = () => S.profile?.name || S.profile?.email || 'Owner';

  S.wf = null; S.tasks = []; S.task = null;
  S.tf = { q: '', assignee: '', dept: '', status: 'open', due: '', star: false, mode: 'list' };

  /* ---------- data ---------- */
  T.load = async () => {
    const w = await getDoc(doc(db, 'meta', 'workflow'));
    S.wf = w.exists() ? w.data() : structuredClone(DEFAULT_WORKFLOW);
    if (!S.wf.staff) S.wf.staff = [];
    // add newer work categories (labour law) to a workflow saved before they existed
    let pr = S.wf.departments.find(d => d.id === 'payroll');
    if (!pr) S.wf.departments.push(pr = { id: 'payroll', name: 'Labour law & payroll', assignee: '', categories: [] });
    for (const c of LABOUR_CATS()) if (!pr.categories.some(x => x.id === c.id)) pr.categories.push(c);
    if (pr.name === 'Payroll') pr.name = 'Labour law & payroll';
    // the old 3-step "Monthly bookkeeping" becomes "Monthly accounting" with its sub-work
    for (const d of S.wf.departments) { const i = d.categories.findIndex(c => c.id === 'BOOKS'); if (i >= 0 && d.categories[i].acts.map(a => a.name).join('|') === OLD_BOOKS) d.categories[i] = ACC_CAT(); }
    const snap = await getDocs(collection(db, 'tasks'));
    S.tasks = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (isAdmin()) for (const t of S.tasks.filter(t => t.catId === 'BOOKS' && !CLOSED.includes(t.status) && (t.list?.acts || []).map(a => a.name).join('|') === OLD_BOOKS && !(t.done?.acts || []).some(Boolean))) {
      const c = ACC_CAT(); try { await patch(t.id, { cat: c.name, title: t.title === 'Monthly bookkeeping' ? c.name : t.title, list: { ...t.list, docs: c.docs, acts: c.acts }, done: { ...(t.done || {}), docs: [], acts: [] } }, 'Checklist updated to Monthly accounting'); } catch {}
    }
    await linkBooks();
  };
  // Every return due from the tracking date up to 30 days ahead gets a task, so the register never misses one
  // (e.g. TDS payments after TDS is switched on for a client). Returns already filed, or with a task, are skipped.
  T.autoSync = async () => {
    if (!isAdmin() || S.wf?.autoTasks === false) return 0;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tf = S.trackFrom ? new Date(S.trackFrom + 'T00:00') : today;
    const to = new Date(today); to.setDate(to.getDate() + 30);
    await linkBooks();
    const have = new Set(S.tasks.map(t => `${t.clientId}|${t.filingKey}`));
    let n = 0;
    for (const c of S.clients) for (const it of dueItems(c, tf, to)) {
      if (it.note === 'Optional') continue;
      const fl = S.allFilings[`${c.id}|${it.key}`] || (it.altKey && S.allFilings[`${c.id}|${it.altKey}`]);
      if (fl?.status in DONE_ST || have.has(`${c.id}|${it.key}`) || (it.altKey && have.has(`${c.id}|${it.altKey}`))) continue;
      await createTask({ clientId: c.id, catId: catForKey(it.key), title: it.form, period: it.period, due: isoLocal(it.due), filingKey: it.key });
      have.add(`${c.id}|${it.key}`); n++;
    }
    return n;
  };
  // a Monthly accounting task made by hand belongs to that month's due item (BOOKS-YYYY-MM) — link it, so it shows once
  const MONS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const perKey = p => { const m = String(p || '').toLowerCase().match(/([a-z]{3})[a-z]*[\s\-',]*(\d{4}|\d{2})\b/); if (!m || !MONS.includes(m[1])) return ''; const y = m[2].length === 2 ? '20' + m[2] : m[2]; return `${y}-${String(MONS.indexOf(m[1]) + 1).padStart(2, '0')}`; };
  async function linkBooks() {
    if (!isAdmin()) return;
    for (const t of S.tasks.filter(t => t.catId === 'BOOKS' && !t.filingKey && t.clientId)) {
      const ym = perKey(t.period) || (t.due ? (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)(new Date(new Date(t.due + 'T00:00').getFullYear(), new Date(t.due + 'T00:00').getMonth() - 1, 1)) : '');
      if (!ym) continue;
      const key = `BOOKS-${ym}`;
      if (S.tasks.some(x => x !== t && x.clientId === t.clientId && x.filingKey === key)) continue;
      try { await patch(t.id, { filingKey: key }); } catch {}
      const c = S.clients.find(x => x.id === t.clientId);   // the client gets the Monthly accounting service, so the month shows in Due this month / To-do list
      if (c && !(c.services || []).includes('BOOKS')) { c.services = [...(c.services || []), 'BOOKS']; try { await ctx.saveClientServices(c.id, c.services); } catch {} }
    }
  }
  T.linkBooks = linkBooks;
  // used by the Due dates page: the task behind a due return, and changing its status there
  T.taskFor = (cid, key, altKey) => S.tasks.find(t => t.clientId === cid && (t.filingKey === key || (altKey && t.filingKey === altKey)));
  T.statusSelect = (r) => {
    const t = T.taskFor(r.c.id, r.key, r.altKey), cur = t?.status || '';
    return `<select class="st-sel ${cur ? STC[cur] : 'ns'}" data-change="dueStatus" data-cid="${r.c.id}" data-key="${esc(r.key)}" data-alt="${esc(r.altKey || '')}" data-form="${esc(r.form)}" data-period="${esc(r.period)}" data-due="${isoLocal(r.due)}">
      ${cur ? '' : '<option value="">No task yet</option>'}${statusesFor(t || r.key).map(x => `<option ${x === cur ? 'selected' : ''}>${x}</option>`).join('')}</select>
      ${t ? `<a href="#" class="tiny tlink" data-act="openTask" data-id="${t.id}">${tno(t)}${t.assignee ? ' · ' + esc(t.assignee) : ''}</a>` : ''}`;
  };
  T.docsFor = (cid, key) => { const t = T.taskFor(cid, key); if (t) return (t.list?.docs || []).filter((d, i) => !t.done?.docs?.[i]); return findCat(catForKey(key))?.c.docs || []; };
  T.logReminder = async (cid, key, text) => { const t = T.taskFor(cid, key); if (t) await patch(t.id, {}, text); };
  T.create = createTask;
  T.ensure = async (cid, key, alt, form, period, due) => { let t = T.taskFor(cid, key, alt); if (!t) { const id = await createTask({ clientId: cid, catId: catForKey(key), title: form, period, due, filingKey: key }); t = S.tasks.find(x => x.id === id); } return t; };
  T.patch = patch;
  T.cancelForClient = async (cid, why) => { for (const t of S.tasks.filter(t => t.clientId === cid && !['Completed', 'Not required', 'Cancelled'].includes(t.status))) await patch(t.id, { status: 'Cancelled' }, why); };
  T.markDone = async (cid, key, ack) => {
    const t = T.taskFor(cid, key); if (!t || ['Completed', 'Not required', 'Cancelled'].includes(t.status)) return;
    await patch(t.id, { status: 'Completed', ack: ack || t.ack || '', done: { ...t.done, acts: (t.list?.acts || []).map(() => true) } }, `Status: ${t.status} → Completed (marked filed)`);
  };
  T.loadForClient = async cid => {
    const snap = await getDocs(query(collection(db, 'tasks'), where('clientId', '==', cid)));
    S.tasks = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  };
  const saveWf = () => setDoc(doc(db, 'meta', 'workflow'), JSON.parse(JSON.stringify(S.wf)));
  const findCat = id => { for (const d of S.wf?.departments || []) { const c = d.categories.find(c => c.id === id); if (c) return { d, c }; } return null; };
  const nextNo = async () => {
    const r = doc(db, 'meta', 'counters'); const s = await getDoc(r);
    const n = (s.exists() ? s.data().task || 0 : 0) + 1; await setDoc(r, { task: n }, { merge: true }); return n;
  };
  const tno = t => 'T-' + String(t.no || 0).padStart(4, '0');
  const progress = t => {
    const acts = t.list?.acts || []; const tot = acts.reduce((s, a) => s + (+a.weight || 0), 0);
    if (!tot) return t.status === 'Completed' ? 100 : 0;
    return Math.round(acts.reduce((s, a, i) => s + (t.done?.acts?.[i] ? +a.weight || 0 : 0), 0) / tot * 100);
  };
  const overdue = t => t.due && t.due < todayISO() && !['Completed', 'Not required', 'Cancelled'].includes(t.status);
  const staffOpts = (v, blank = 'Unassigned') => `<option value="">${blank}</option>` + (S.wf?.staff || []).map(s => `<option ${s === v ? 'selected' : ''}>${esc(s)}</option>`).join('');
  const clientName = cid => S.clients.find(c => c.id === cid)?.name || '';

  // the bank accounts used in this client's last accounting task
  const lastBanks = cid => { const p = S.tasks.filter(t => t.clientId === cid && Array.isArray(t.banks) && t.banks.length).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]; return p ? p.banks.map(b => b.name) : []; };
  async function createTask(data) {
    const found = findCat(data.catId);
    const t = {
      no: await nextNo(), clientId: data.clientId, clientName: clientName(data.clientId) || data.clientName || '',
      deptId: found?.d.id || '', dept: found?.d.name || '', catId: data.catId, cat: found?.c.name || data.catId,
      title: data.title || found?.c.name || 'Task', period: data.period || '', due: data.due || '',
      assignee: data.assignee ?? (found?.d.assignee || ''), priority: data.priority || 'Normal', status: 'Not started',
      list: { docs: [...(found?.c.docs || [])], acts: (found?.c.acts || []).map(a => ({ ...a })), outs: [...(found?.c.outs || [])] },
      done: { docs: [], acts: [], outs: [] }, ...(found?.c.acts?.some(a => a.multi === 'bank') ? { banks: lastBanks(data.clientId).map(name => ({ name, on: '' })) } : {}), filingKey: data.filingKey || '', fee: +data.fee || 0, billed: false, received: 0,
      notes: [], time: [], log: [{ at: nowISO(), by: me(), text: data.extra?.kind === 'reminder' ? 'Reminder created' : 'Task created' }], starred: false, createdAt: nowISO(), updatedAt: nowISO(),
      ...(data.extra || {}),
    };
    for (const k of Object.keys(t)) if (t[k] === undefined) t[k] = k === 'clientId' || k === 'catId' ? '' : null; // Firestore refuses undefined (e.g. a to-do with no client)
    const r = await addDoc(collection(db, 'tasks'), t);
    S.tasks.push({ id: r.id, ...t });
    if (t.catId === 'BOOKS' && !t.filingKey) await linkBooks();
    return r.id;
  }
  async function patch(id, upd, logText) {
    const t = S.tasks.find(x => x.id === id);
    const log = logText ? [...(t.log || []), { at: nowISO(), by: me(), text: logText }] : t.log;
    const data = { ...upd, log, updatedAt: nowISO() };
    await updateDoc(doc(db, 'tasks', id), data); Object.assign(t, data);
  }
  T.deleteForClient = async cid => { for (const t of S.tasks.filter(t => t.clientId === cid)) await deleteDoc(doc(db, 'tasks', t.id)); S.tasks = S.tasks.filter(t => t.clientId !== cid); };

  // completing a task generated from the compliance calendar marks that return as filed
  async function syncFiling(t, ack) {
    if (!t.filingKey || !t.clientId) return;
    const data = { status: 'filed', filedOn: todayISO(), ack: ack || t.ack || '', remarks: `Task ${tno(t)}`, by: me(), at: nowISO() };
    await setDoc(doc(db, 'clients', t.clientId, 'filings', t.filingKey), data);
    S.allFilings[`${t.clientId}|${t.filingKey}`] = data; if (S.cid === t.clientId) S.filings[t.filingKey] = data;
  }

  async function setStatus(t, to) {
    if (!t || t.status === to) return;
    const upd = { status: to }, was = t.status;
    if (to === 'Completed') upd.done = { ...t.done, acts: (t.list?.acts || []).map(() => true) };
    await patch(t.id, upd, `Status: ${was} → ${to}`);
    if (to === 'Completed') await syncFiling(t);
    if (t.filingKey && t.clientId && to === 'Not required') { // drops off Due dates, shown as "Not required"
      const rec = { status: 'na', filedOn: todayISO(), remarks: `Not required — task ${tno(t)}`, by: me(), at: nowISO() };
      await setDoc(doc(db, 'clients', t.clientId, 'filings', t.filingKey), rec); S.allFilings[`${t.clientId}|${t.filingKey}`] = rec; if (S.cid === t.clientId && S.filings) S.filings[t.filingKey] = rec;
    } else if (t.filingKey && t.clientId && was === 'Not required' && S.allFilings[`${t.clientId}|${t.filingKey}`]?.status === 'na') {
      await deleteDoc(doc(db, 'clients', t.clientId, 'filings', t.filingKey)); delete S.allFilings[`${t.clientId}|${t.filingKey}`]; if (S.filings) delete S.filings[t.filingKey];
    }
  }

  /* ---------- filtering ---------- */
  // Excel-style header filters: each column lists its values; S.tf.cf[col] = array of allowed values
  const shortPer = p => (p || '').replace(/\s*\(AY[^)]*\)/, '');
  const dueBucket = t => {
    if (!t.due) return 'No due date';
    const n = Math.round((new Date(t.due + 'T00:00') - new Date(todayISO() + 'T00:00')) / 864e5);
    if (n < 0 && !['Completed', 'Not required', 'Cancelled'].includes(t.status)) return 'Overdue';
    return n === 0 ? 'Today' : n > 0 && n <= 7 ? 'Next 7 days' : t.due.slice(0, 7) === todayISO().slice(0, 7) ? 'Later this month' : n < 0 ? 'Earlier (done)' : 'Later';
  };
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // quick date ranges for the Due date column ("This month" etc.)
  function dueRange(r) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    const m = off => { const a = new Date(d.getFullYear(), d.getMonth() + off, 1), b = new Date(d.getFullYear(), d.getMonth() + off + 1, 0); return { from: iso(a), to: iso(b), label: `${MON[a.getMonth()]} ${a.getFullYear()}` }; };
    if (r === 'month') return { ...m(0), label: `This month (${m(0).label})` };
    if (r === 'next') return { ...m(1), label: `Next month (${m(1).label})` };
    if (r === 'last') return { ...m(-1), label: `Last month (${m(-1).label})` };
    if (r === 'today') return { from: iso(d), to: iso(d), label: 'Today' };
    if (r === 'week') { const a = new Date(d); a.setDate(d.getDate() - ((d.getDay() + 6) % 7)); const b = new Date(a); b.setDate(a.getDate() + 6); return { from: iso(a), to: iso(b), label: 'This week (Mon–Sun)' }; }
    if (r === 'next7') { const b = new Date(d); b.setDate(d.getDate() + 7); return { from: iso(d), to: iso(b), label: 'Next 7 days' }; }
    return null;
  }
  // Pending summary buckets
  const PB = ['Overdue', 'Today', 'This week', 'Rest of this month', 'Next month', 'Later', 'No due date'];
  const pBucket = t => {
    if (!t.due) return 'No due date';
    const n = daysTo(t.due); if (n < 0) return 'Overdue'; if (n === 0) return 'Today'; if (n <= 7) return 'This week';
    const now = new Date(), nm = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    if (t.due.slice(0, 7) === todayISO().slice(0, 7)) return 'Rest of this month';
    if (t.due.slice(0, 7) === iso(nm).slice(0, 7)) return 'Next month';
    return 'Later';
  };
  const workGroup = t => (t.title || t.cat || 'Other').replace(/\s+—\s+.*$/, '');
  const DUE_ORDER = ['Overdue', 'Today', 'Next 7 days', 'Later this month', 'Later', 'Earlier (done)', 'No due date'];
  const COLS = {
    no: { label: 'Task no.', sort: t => t.no || 0 },
    client: { label: 'Client', val: t => cn(t) || '—', sort: t => cn(t).toLowerCase() },
    work: { label: 'Work', val: t => t.title || t.cat || '—', sort: t => (t.title || '').toLowerCase() },
    dept: { label: 'Department', val: t => t.dept || '—' },
    period: { label: 'Period', val: t => shortPer(t.period) || '—', sort: t => t.period || '' },
    assignee: { label: 'Assigned to', val: t => t.assignee || 'Unassigned', sort: t => (t.assignee || '~').toLowerCase() },
    due: { label: 'Due date', val: dueBucket, order: DUE_ORDER, sort: t => t.due || '9999' },
    status: { label: 'Status', val: t => t.status, order: STATUSES, sort: t => STATUSES.indexOf(t.status) },
    progress: { label: 'Progress', sort: t => progress(t) },
    fee: { label: 'Fee', sort: t => +t.fee || 0 },
  };
  const colPass = (t, skip) => Object.entries(S.tf.cf || {}).every(([k, vals]) => k === skip || !vals || vals.includes(COLS[k].val(t)));

  // everything except the status / due-date filters (those are what the counters show)
  function scoped(skipCol) {
    const f = S.tf, q = f.q.toLowerCase();
    return S.tasks.filter(t =>
      (!q || [tno(t), cn(t), t.clientName, t.title, t.cat, t.period, t.assignee].some(v => (v || '').toLowerCase().includes(q))) &&
      (!f.assignee || (f.assignee === '_none' ? !t.assignee : t.assignee === f.assignee)) &&
      (!f.dept || t.deptId === f.dept) &&
      (!f.client || t.clientId === f.client) && (!f.cat || t.catId === f.cat) && (!f.period || t.period === f.period) &&
      (!f.prio || (t.priority || 'Normal') === f.prio) && (!f.from || (t.due && t.due >= f.from)) && (!f.to || (t.due && t.due <= f.to)) &&
      (!f.star || t.starred) && (!f.kind || t.kind === f.kind) && (!f.dr || (t.due && t.due >= f.dr.from && t.due <= f.dr.to)) &&
      (!f.pw || workGroup(t) === f.pw) && (!f.pb || pBucket(t) === f.pb) && colPass(t, skipCol));
  }
  function filtered() {
    const f = S.tf, today = todayISO();
    const wk = new Date(); wk.setDate(wk.getDate() + 7); const wkISO = wk.toISOString().slice(0, 10);
    const mo = new Date(); mo.setMonth(mo.getMonth() + 1, 0); const moISO = mo.toISOString().slice(0, 10);
    return scoped().filter(t =>
      (f.status === 'all' || (f.status === 'open' ? !['Completed', 'Not required', 'Cancelled'].includes(t.status) : t.status === f.status)) &&
      (!f.due || (f.due === 'overdue' ? overdue(t) : f.due === 'today' ? t.due === today && !['Completed', 'Not required', 'Cancelled'].includes(t.status) : f.due === 'week' ? t.due && t.due <= wkISO : f.due === 'month' ? t.due && t.due <= moISO
        : f.due === 'unbilled' ? t.status === 'Completed' && !t.billed && t.fee > 0 : true))
    ).sort((a, b) => {
      const so = f.sort; if (so && COLS[so.k]?.sort) { const x = COLS[so.k].sort(a), y = COLS[so.k].sort(b); if (x < y) return -so.d; if (x > y) return so.d; }
      return (a.due || '9999').localeCompare(b.due || '9999') || a.no - b.no;
    });
  }
  // the drop-down under a column header
  function headMenu(k) {
    const c = COLS[k], cur = S.tf.cf?.[k];
    let vals = [];
    if (c.val) {
      const cnt = {}; for (const t of scoped(k)) { const v = c.val(t); cnt[v] = (cnt[v] || 0) + 1; }
      for (const v of cur || []) cnt[v] ??= 0;
      vals = Object.entries(cnt).sort((a, b) => c.order ? c.order.indexOf(a[0]) - c.order.indexOf(b[0]) : a[0].localeCompare(b[0]));
    }
    const rng = k === 'due' ? `<div class="hm-rng">${[['today', 'Today'], ['week', 'This week'], ['next7', 'Next 7 days'], ['month', 'This month'], ['next', 'Next month'], ['last', 'Last month']].map(([r, l]) => `<button class="${S.tf.dr?.r === r ? 'on' : ''}" data-act="hrange" data-r="${r}">${l}</button>`).join('')}</div>
      <div class="hm-cust"><input type="date" id="hdrF" value="${S.tf.dr?.r === 'custom' ? S.tf.dr.from : ''}"><span>to</span><input type="date" id="hdrT" value="${S.tf.dr?.r === 'custom' ? S.tf.dr.to : ''}"><button class="sm" data-act="hrange" data-r="custom">Go</button></div>` : '';
    return `<div class="hmenu" data-col="${k}">${rng}
      ${c.sort ? `<button class="hm-sort" data-act="hsort" data-k="${k}" data-d="1">${k === 'fee' || k === 'progress' || k === 'no' ? 'Sort smallest first' : k === 'due' ? 'Sort earliest first' : 'Sort A to Z'}</button>
        <button class="hm-sort" data-act="hsort" data-k="${k}" data-d="-1">${k === 'fee' || k === 'progress' || k === 'no' ? 'Sort largest first' : k === 'due' ? 'Sort latest first' : 'Sort Z to A'}</button>` : ''}
      ${c.val ? `${vals.length > 8 ? '<input class="hm-q" placeholder="Search values" data-hmq="1">' : ''}
        <label class="hm-all"><input type="checkbox" data-hmall="1" ${!cur ? 'checked' : ''}> Select all</label>
        <div class="hm-list">${vals.map(([v, n]) => `<label class="hm-v"><input type="checkbox" value="${esc(v)}" ${!cur || cur.includes(v) ? 'checked' : ''}><span>${esc(v)}</span><b>${n}</b></label>`).join('')}</div>
        <div class="hm-btns"><button class="sm primary" data-act="happly" data-k="${k}">Apply</button><button class="sm" data-act="hclear" data-k="${k}">Clear</button></div>` : ''}
    </div>`;
  }
  const thF = (k, extra = '') => {
    const on = S.tf.cf?.[k] || S.tf.sort?.k === k || (k === 'due' && S.tf.dr);
    return `<th class="hf ${on ? 'on' : ''} ${extra}"><button class="hbtn" data-act="hopen" data-k="${k}">${COLS[k].label}${S.tf.sort?.k === k ? (S.tf.sort.d > 0 ? ' ↑' : ' ↓') : ''}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16l-6 7v6l-4 2v-8z"/></svg></button></th>`;
  };

  /* ---------- views ---------- */
  const card = t => {
    const p = progress(t);
    return `<div class="tcard ${overdue(t) ? 'od' : ''}" draggable="true" data-tid="${t.id}" data-act="openTask" data-id="${t.id}">
      <div class="tc-h"><span class="mono tiny">${tno(t)}</span>${t.starred ? '<span>★</span>' : ''}${t.priority === 'High' || t.priority === 'Urgent' ? `<span class="tag ${t.priority === 'Urgent' ? 'red' : 'amber'}">${t.priority}</span>` : ''}</div>
      <b>${esc(cn(t) || '—')}</b>
      <div class="small">${esc(t.title)}${t.period ? ` · ${esc(t.period)}` : ''}</div>
      <div class="bar"><i style="width:${p}%"></i></div>
      <div class="tc-f"><span class="${overdue(t) ? 'red' : 'muted'} small">${t.due ? 'Due ' + isoToDisp(t.due) : 'No due date'}</span>
        <span class="avatar" title="${esc(t.assignee || 'Unassigned')}">${esc(initials(t.assignee))}</span></div>
    </div>`;
  };
  const initials = n => n ? n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() : '—';

  // client name as shown everywhere (proprietorships by firm name)
  const cn = t => { const c = S.clients.find(x => x.id === t.clientId) || S.exClients?.find(x => x.id === t.clientId); return c ? dispName(c) : (t.clientName || ''); };
  const STC = { 'Not started': 'ns', 'In progress': 'ip', 'Waiting on client': 'wc', 'Under review': 'ur', 'Challan generated': 'ur', 'Challan paid': 'pd', 'Completed': 'cp', 'Not required': 'nr', 'Cancelled': 'cx' };
  const daysTo = d => d ? Math.round((new Date(d + 'T00:00') - new Date(todayISO() + 'T00:00')) / 864e5) : null;
  const dueBadge = t => {
    if (!t.due || ['Completed', 'Not required', 'Cancelled'].includes(t.status)) return '';
    const n = daysTo(t.due);
    return n < 0 ? `<span class="dd late">${-n}d late</span>` : n === 0 ? '<span class="dd today">Today</span>' : n <= 3 ? `<span class="dd soon">${n}d left</span>` : `<span class="dd">${n}d left</span>`;
  };
  T.vTasks = () => {
    const f = S.tf, list = filtered(), adm = isAdmin(), today = todayISO();
    const sel = S.tsel ||= new Set();
    const sc = scoped(), open = sc.filter(t => !['Completed', 'Not required', 'Cancelled'].includes(t.status));
    // counters across the top — each one is a filter
    const ctr = [
      ['open', '', 'Open', open.length, 'c-all'],
      ['open', 'overdue', 'Overdue', open.filter(overdue).length, 'c-late'],
      ['open', 'today', 'Due today', open.filter(t => t.due === today).length, 'c-today'],
      ['Not started', '', 'Not started', open.filter(t => t.status === 'Not started').length, 'c-ns'],
      ['In progress', '', 'In progress', open.filter(t => t.status === 'In progress').length, 'c-ip'],
      ['Waiting on client', '', 'Waiting on client', open.filter(t => t.status === 'Waiting on client').length, 'c-wc'],
      ['Under review', '', 'Under review', open.filter(t => t.status === 'Under review').length, 'c-ur'],
      ...PAY_ONLY.filter(s => open.some(t => t.status === s)).map(s => [s, '', s, open.filter(t => t.status === s).length, 'c-ur']),
      ['Completed', '', 'Completed', sc.filter(t => t.status === 'Completed').length, 'c-cp'],
    ];
    const remN = S.tasks.filter(t => t.kind === 'reminder' && !['Completed', 'Not required', 'Cancelled'].includes(t.status)).length;
    const ctrHtml = (remN ? `<button class="ctr c-rem ${f.kind === 'reminder' ? 'on' : ''}" data-act="tkind"><b>${remN}</b><span>My reminders</span></button>` : '') + ctr.map(([st, du, l, n, cls]) => `<button class="ctr ${cls} ${f.status === st && (f.due || '') === du ? 'on' : ''}" data-act="tctr" data-s="${st}" data-d="${du}"><b>${n}</b><span>${l}</span></button>`).join('');
    // left panel: departments and staff with open counts
    const base = S.tasks.filter(t => f.status === 'all' || (f.status === 'open' ? !['Completed', 'Not required', 'Cancelled'].includes(t.status) : t.status === f.status));
    const deptRows = [['', 'All departments', base.length], ...S.wf.departments.map(d => [d.id, d.name, base.filter(t => t.deptId === d.id).length])]
      .filter(([id, , n]) => !id || n).map(([id, l, n]) => `<button class="fl ${f.dept === id ? 'on' : ''}" data-act="tfset" data-k="dept" data-v="${id}"><span>${esc(l)}</span><b>${n}</b></button>`).join('');
    const staff = [...new Set([...(S.wf.staff || []), ...base.map(t => t.assignee).filter(Boolean)])];
    const staffRows = [['', 'Everyone', base.length], ...staff.map(n => [n, n, base.filter(t => t.assignee === n).length]), ['_none', 'Unassigned', base.filter(t => !t.assignee).length]]
      .filter(([id, , n]) => !id || n).map(([id, l, n]) => `<button class="fl ${f.assignee === id ? 'on' : ''}" data-act="tfset" data-k="assignee" data-v="${esc(id)}"><span>${id && id !== '_none' ? `<i class="av">${esc(initials(l))}</i>` : ''}${esc(l)}</span><b>${n}</b></button>`).join('');
    const modes = [['day', 'My day'], ['pending', 'Pending summary'], ['list', 'Register'], ['board', 'Board'], ['time', 'Timesheet'], ['billing', 'Billing']]
      .map(([m, l]) => `<button class="${f.mode === m ? 'on' : ''}" data-act="taskMode" data-m="${m}">${l}</button>`).join('');
    const stOpts = cur => STATUSES.map(x => `<option ${x === cur ? 'selected' : ''}>${x}</option>`).join('');
    let bodyHtml = '';
    if (f.mode === 'board') {
      bodyHtml = `<div class="board">${BOARD.filter(s => (f.status === 'open' ? s !== 'Completed' : true) && (!PAY_ONLY.includes(s) || list.some(x => x.status === s))).map(s => {
        const col = list.filter(t => t.status === s);
        return `<div class="col" data-status="${s}"><div class="col-h"><span class="st ${STC[s]}">${s}</span><span class="muted">${col.length}</span></div>${col.map(card).join('') || '<div class="muted tiny empty">Drop tasks here</div>'}</div>`;
      }).join('')}</div>`;
    } else if (f.mode === 'list') {
      const nSel = [...sel].filter(id => list.some(t => t.id === id)).length;
      bodyHtml = `${adm && nSel ? `<div class="bulkbar"><b>${nSel} selected</b>
          <select data-change="tbulkStatus"><option value="">Set status…</option>${STATUSES.map(x => `<option>${x}</option>`).join('')}</select>
          <select data-change="tbulkAssign"><option value="">Assign to…</option><option value="__none">Unassigned</option>${(S.wf?.staff || []).map(x => `<option>${esc(x)}</option>`).join('')}</select>
          <button class="sm" data-act="tselClear">Clear</button></div>` : ''}
        <div class="reg-wrap"><table class="reg"><thead><tr>
          ${adm ? '<th class="cbx"><input type="checkbox" data-change="tselAll" aria-label="Select all"></th>' : ''}
          ${thF('no')}${thF('client')}${thF('work')}${thF('period')}${thF('assignee')}${thF('due')}${thF('status')}${thF('progress')}${thF('fee', 'num')}<th class="rcol">Remind</th></tr></thead><tbody>
        ${list.map(t => { const p = progress(t); const c = S.clients.find(x => x.id === t.clientId); return `<tr class="${overdue(t) ? 'late' : ''} ${sel.has(t.id) ? 'sel' : ''}">
          ${adm ? `<td class="cbx"><input type="checkbox" data-change="tsel" value="${t.id}" ${sel.has(t.id) ? 'checked' : ''}></td>` : ''}
          <td class="nowrap"><a href="#" data-act="openTask" data-id="${t.id}" class="tno">${tno(t)}</a>${t.starred ? ' <span class="star">★</span>' : ''}${t.priority === 'Urgent' || t.priority === 'High' ? ` <span class="pri ${t.priority === 'Urgent' ? 'u' : 'h'}">${t.priority}</span>` : ''}</td>
          <td><a href="#" data-act="openTask" data-id="${t.id}" class="cl">${esc(cn(t) || '—')}</a>${c?.pan || c?.gstin ? `<div class="sub mono">${esc(c.gstin || c.pan)}</div>` : ''}</td>
          <td>${esc(t.title)}${t.dataRecv?.status && t.dataRecv.status !== 'Received' && !CLOSED.includes(t.status) ? ` <span class="tag ${t.dataRecv.status === 'Not received' ? 'red' : 'amber'} tiny">Data: ${esc(t.dataRecv.status.replace(' received', ''))}</span>` : ''}${t.kind === 'reminder' ? `<div class="sub"><span class="dept rem">Reminder${t.remindTime ? ' · ' + esc(t.remindTime) : ''}</span></div>` : t.dept ? `<div class="sub"><span class="dept">${esc(t.dept)}</span></div>` : ''}</td>
          <td class="per" title="${esc(t.period || '')}">${esc((t.period || '—').replace(/\s*\(AY[^)]*\)/, ''))}</td>
          <td class="nowrap">${t.assignee ? `<i class="av">${esc(initials(t.assignee))}</i>${esc(t.assignee)}` : '<span class="muted">Unassigned</span>'}</td>
          <td class="nowrap">${t.due ? isoToDisp(t.due) : '<span class="muted">—</span>'} ${dueBadge(t)}</td>
          <td>${adm ? `<select class="st-sel ${STC[t.status]}" data-change="tstat" data-id="${t.id}">${stOpts(t.status)}</select>` : `<span class="st ${STC[t.status]}">${esc(t.status)}</span>`}</td>
          <td class="nowrap"><span class="pbar"><i style="width:${p}%" class="${p === 100 ? 'full' : ''}"></i></span><span class="pnum">${p}%</span></td>
          <td class="num">${t.fee ? '₹' + (+t.fee).toLocaleString('en-IN') : '—'}</td>
          <td class="nowrap">${t.filingKey && !['Completed', 'Not required', 'Cancelled'].includes(t.status) ? remindBtns(t.clientId, t.filingKey) : ''}</td></tr>`; }).join('')
          || `<tr><td colspan="11" class="empty">No tasks match these filters. ${adm ? '<a href="#" data-act="genTasks">Generate tasks from the compliance calendar</a> or <a href="#" data-act="newTask">create one</a>.' : ''}</td></tr>`}
        </tbody></table></div>
        <div class="reg-foot">${list.length} task${list.length === 1 ? '' : 's'} shown · Fee total ₹${list.reduce((a, t) => a + (+t.fee || 0), 0).toLocaleString('en-IN')}</div>`;
    } else if (f.mode === 'time') bodyHtml = vTime();
    else if (f.mode === 'pending') bodyHtml = vPending();
    else if (f.mode === 'day') bodyHtml = vDay();
    else bodyHtml = vBilling(list);
    const showSide = ['list', 'board', 'billing'].includes(f.mode);
    return `
    <div class="tk">
      <div class="tk-bar">
        <div class="seg">${modes}</div>
        <div class="tk-search"><input id="tq" placeholder="Search task no., client, work, period" value="${esc(f.q)}"></div>
        <label class="chk"><input type="checkbox" data-change="tf" data-k="star" ${f.star ? 'checked' : ''}> Starred</label>
        ${adm ? `<span class="tk-act"><button data-act="go" data-v="workflow">Work categories &amp; staff</button><button data-act="genTasks">Generate from calendar</button><button class="primary" data-act="newTask">New task</button></span>` : ''}
      </div>
      ${showSide ? filterChips() : ''}
      ${showSide ? `<div class="ctrs">${ctrHtml}</div>` : ''}
      <section class="tk-main">${bodyHtml}</section>
      ${S.hf && f.mode === 'list' ? headMenu(S.hf) : ''}
    </div>`;
  };
  function filterChips() {
    const f = S.tf, chips = [];
    for (const [k, vals] of Object.entries(f.cf || {})) if (vals) chips.push(`<span class="fchip2">${COLS[k].label}: <b>${esc(vals.length > 2 ? `${vals.slice(0, 2).join(', ')} +${vals.length - 2}` : vals.join(', ') || 'none')}</b><button data-act="hclear" data-k="${k}" aria-label="Remove filter">✕</button></span>`);
    if (f.dr) chips.push(`<span class="fchip2">Due: <b>${esc(f.dr.label)}</b><button data-act="hrangeClear" aria-label="Remove filter">✕</button></span>`);
    if (f.pw || f.pb) chips.push(`<span class="fchip2">Pending: <b>${esc([f.pw, f.pb].filter(Boolean).join(' · '))}</b><button data-act="pendClear" aria-label="Remove filter">✕</button></span>`);
    if (f.kind) chips.push(`<span class="fchip2">Showing <b>my reminders</b><button data-act="tkind" aria-label="Remove filter">✕</button></span>`);
    if (f.sort) chips.push(`<span class="fchip2">Sorted by ${COLS[f.sort.k].label} ${f.sort.d > 0 ? '↑' : '↓'}<button data-act="hsortClear" aria-label="Remove sort">✕</button></span>`);
    if (f.dept || f.assignee || f.due || f.client || f.cat || f.period || f.prio || f.from || f.to) chips.push(`<span class="fchip2">Dashboard filter<button data-act="tfClear" aria-label="Remove">✕</button></span>`);
    return chips.length ? `<div class="fchips">${chips.join('')}<button class="link" data-act="tfClear">Clear all filters</button></div>` : '';
  }
  const statusTag = s => `<span class="tag ${({ 'Completed': 'green', 'Waiting on client': 'amber', 'Under review': 'blue', 'In progress': 'blue', 'Cancelled': '', 'Not required': 'grey' })[s] ?? ''}">${esc(s)}</span>`;

  /* ---------- Pending summary: everything open, by work, staff and client ---------- */
  function vPending() {
    const open = S.tasks.filter(t => !CLOSED.includes(t.status));
    const grid = (title, keyOf, rowsLimit) => {
      const m = new Map();
      for (const t of open) { const k = keyOf(t); const r = m.get(k) || Object.fromEntries(PB.map(b => [b, 0])); r[pBucket(t)]++; m.set(k, r); }
      let rows = [...m.entries()].map(([k, r]) => [k, r, PB.reduce((s, b) => s + r[b], 0)]).sort((a, b) => b[1].Overdue - a[1].Overdue || b[2] - a[2]);
      if (rowsLimit) rows = rows.slice(0, rowsLimit);
      const tot = Object.fromEntries(PB.map(b => [b, open.filter(t => pBucket(t) === b).length]));
      const cell = (k, b, n) => n ? `<a href="#" class="pc ${b === 'Overdue' ? 'late' : b === 'Today' ? 'today' : ''}" data-act="${keyOf === workGroup ? 'pendGo' : 'pendGo2'}" data-w="${esc(k)}" data-b="${b}" data-kind="${title}">${n}</a>` : '<span class="pz">·</span>';
      return `<section class="card pend"><h3>${title}</h3><div class="reg-wrap"><table class="reg ptab"><thead><tr><th>${title.replace(/^By /, '')}</th>${PB.map(b => `<th class="num">${b}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
        ${rows.map(([k, r, n]) => `<tr><td>${esc(k)}</td>${PB.map(b => `<td class="num">${cell(k, b, r[b])}</td>`).join('')}<td class="num"><b>${keyOf === workGroup ? `<a href="#" data-act="pendGo" data-w="${esc(k)}">${n}</a>` : n}</b></td></tr>`).join('') || `<tr><td colspan="${PB.length + 2}" class="empty muted">Nothing pending.</td></tr>`}
        </tbody>${rows.length > 1 && !rowsLimit ? `<tfoot><tr><td><b>Total</b></td>${PB.map(b => `<td class="num"><b>${tot[b] || '·'}</b></td>`).join('')}<td class="num"><b>${open.length}</b></td></tr></tfoot>` : ''}</table></div></section>`;
    };
    const tiles = [['Overdue', 'late'], ['Today', 'today'], ['This week', ''], ['Rest of this month', ''], ['Next month', ''], ['Later', '']]
      .map(([b, c]) => `<button class="ctr ${c === 'late' ? 'c-late' : c === 'today' ? 'c-today' : 'c-ns'}" data-act="pendGo" data-b="${b}"><b>${open.filter(t => pBucket(t) === b).length}</b><span>${b}</span></button>`).join('');
    return `<div class="ctrs"><button class="ctr c-all on"><b>${open.length}</b><span>Pending in total</span></button>${tiles}</div>
      <p class="muted small">Every open task, wherever it is. Click a number to open those tasks in the register.</p>
      ${grid('By work', workGroup)}
      <div class="pend2">${grid('By staff', t => t.assignee || 'Unassigned')}${grid('By status', t => t.status)}</div>
      ${grid('By client (top 15)', t => cn(t) || '—', 15)}`;
  }

  /* ---------- My day: plan tasks onto days and work through the list ---------- */
  const dayLbl = d => { const x = new Date(d + 'T00:00'), n = daysTo(d); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : x.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); };
  function vDay() {
    const f = S.tf, today = todayISO(), day = f.day || today;
    const who = f.who ?? ((S.wf?.staff || []).includes(me()) ? me() : '');
    const mine = t => !who || t.assignee === who || (who && !t.assignee && t.planBy === who);
    const planned = S.tasks.filter(t => mine(t) && t.planOn === day).sort((a, b) => (a.planOrder ?? 999) - (b.planOrder ?? 999) || (a.due || '9').localeCompare(b.due || '9'));
    const carried = day === today ? S.tasks.filter(t => mine(t) && t.planOn && t.planOn < today && !CLOSED.includes(t.status)) : [];
    const list = [...carried, ...planned], done = list.filter(t => CLOSED.includes(t.status)).length;
    // 7-day strip starting today (or the chosen week)
    const start = f.dayStart || today, days = [...Array(7)].map((_, i) => { const d = new Date(start + 'T00:00'); d.setDate(d.getDate() + i); return iso(d); });
    const strip = days.map(d => { const ts = S.tasks.filter(t => mine(t) && t.planOn === d), o = ts.filter(t => !CLOSED.includes(t.status)).length, dueN = S.tasks.filter(t => mine(t) && t.due === d && !CLOSED.includes(t.status)).length;
      return `<button class="dday ${d === day ? 'on' : ''} ${d === today ? 'is-today' : ''}" data-act="daySet" data-d="${d}" data-planday="${d}"><span>${dayLbl(d)}</span><b>${o}</b><i>${o ? 'planned' : 'free'}${dueN ? ` · ${dueN} due` : ''}</i></button>`; }).join('');
    const row = (t, carry) => `<div class="dtask ${CLOSED.includes(t.status) ? 'dn' : ''} ${overdue(t) ? 'od' : ''}" draggable="true" data-tid="${t.id}">
        <button class="dchk" data-act="dayDone" data-id="${t.id}" title="${CLOSED.includes(t.status) ? 'Done' : 'Mark done'}">${CLOSED.includes(t.status) ? '✓' : ''}</button>
        <div class="dmain"><a href="#" data-act="openTask" data-id="${t.id}"><b>${esc(cn(t) || t.title)}</b></a><div class="small">${esc(cn(t) ? t.title : '')}${t.period ? ` · ${esc(shortPer(t.period))}` : ''} <span class="mono tiny muted">${tno(t)}</span></div>
          ${carry ? `<div class="tiny amber-t">Carried over from ${isoToDisp(t.planOn)}</div>` : ''}</div>
        <div class="dside">${t.due ? `<span class="small">${isoToDisp(t.due)}</span> ${dueBadge(t)}` : ''}
          ${isAdmin() ? `<select class="st-sel ${STC[t.status]}" data-change="tstat" data-id="${t.id}">${statusesFor(t).map(x => `<option ${x === t.status ? 'selected' : ''}>${x}</option>`).join('')}</select>` : ''}
          ${!CLOSED.includes(t.status) ? `<button class="sm" data-act="dayMove" data-id="${t.id}" data-to="next" title="Move to the next day">→ ${day === today ? 'Tomorrow' : 'Next day'}</button>` : ''}
          <button class="icon" data-act="dayDrop" data-id="${t.id}" title="Remove from this day">✕</button></div></div>`;
    // suggestions: not yet planned for any future day
    const free = S.tasks.filter(t => mine(t) && !CLOSED.includes(t.status) && !(t.planOn && t.planOn >= today));
    const sug = [['Overdue', free.filter(overdue)], ['Due today', free.filter(t => t.due === today)], ['Due in the next 3 days', free.filter(t => { const n = daysTo(t.due); return n > 0 && n <= 3; })],
      ['Waiting on client — follow up', free.filter(t => t.status === 'Waiting on client' && !overdue(t))], ['Due later this month', free.filter(t => { const n = daysTo(t.due); return n > 3 && t.due.slice(0, 7) === today.slice(0, 7); })]];
    const sugHtml = sug.filter(([, l]) => l.length).map(([h, l]) => `<div class="sg"><div class="sg-h">${h} <span class="muted">${l.length}</span>${l.length > 1 ? `<button class="link tiny" data-act="dayAddAll" data-ids="${l.slice(0, 30).map(t => t.id).join(',')}">+ all to ${dayLbl(day)}</button>` : ''}</div>
      ${l.slice(0, 6).map(t => `<div class="sgi" draggable="true" data-tid="${t.id}"><div><b>${esc(cn(t) || t.title)}</b><div class="tiny muted">${esc(cn(t) ? t.title : '')}${t.due ? ` · due ${isoToDisp(t.due)}` : ''}</div></div><button class="sm" data-act="dayAdd" data-id="${t.id}">+ ${dayLbl(day)}</button></div>`).join('')}
      ${l.length > 6 ? `<div class="tiny muted">+ ${l.length - 6} more — open <a href="#" data-act="taskMode" data-m="pending">Pending summary</a></div>` : ''}</div>`).join('') || '<p class="muted small">Nothing urgent left to plan. 🎉</p>';
    const staff = [...new Set([...(S.wf?.staff || []), ...S.tasks.map(t => t.assignee).filter(Boolean)])];
    const pct = list.length ? Math.round(done / list.length * 100) : 0;
    return `<div class="myday">
      <div class="day-top">
        <div><h2>${day === today ? 'My day' : dayLbl(day)} <span class="muted">— ${new Date(day + 'T00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</span></h2>
          <div class="small">${list.length ? `<b>${done}</b> of <b>${list.length}</b> done` : 'Nothing planned yet — add from the right, or drag tasks onto a day.'}</div>
          ${list.length ? `<div class="dprog"><i style="width:${pct}%"></i></div>` : ''}</div>
        <label class="small">Plan for <select data-change="dayWho"><option value="">Everyone</option>${staff.map(x => `<option ${x === who ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      </div>
      <div class="dstrip"><button class="icon" data-act="dayShift" data-n="-7" title="Previous week">‹</button>${strip}<button class="icon" data-act="dayShift" data-n="7" title="Next week">›</button></div>
      <div class="day-grid">
        <section class="card dlist" data-planday="${day}">
          ${list.map(t => row(t, t.planOn < today && day === today)).join('') || '<div class="dempty">Drag tasks here, or click <b>+ Today</b> on a suggestion.</div>'}
          <form data-form="dayTodo" class="dadd"><input name="text" placeholder="Add a to-do for ${dayLbl(day).toLowerCase() === 'today' ? 'today' : dayLbl(day)} (e.g. Call Vidaxl for October sales data)" required><button class="sm primary">Add</button></form>
        </section>
        <aside class="card dsug"><h3>To plan</h3>${sugHtml}</aside>
      </div></div>`;
  }
  async function planTo(t, d) {
    if (!t) return;
    const same = S.tasks.filter(x => x.planOn === d);
    await patch(t.id, { planOn: d, planOrder: same.length, planBy: me() }, d ? `Planned for ${isoToDisp(d)}` : 'Removed from plan');
  }

  function vTime() {
    const from = S.tf.tFrom || todayISO().slice(0, 8) + '01', to = S.tf.tTo || todayISO();
    const rows = [];
    for (const t of S.tasks) for (const e of t.time || []) if (e.date >= from && e.date <= to) rows.push({ ...e, t });
    rows.sort((a, b) => b.date.localeCompare(a.date));
    const sum = key => { const m = {}; for (const r of rows) m[key(r)] = (m[key(r)] || 0) + (+r.mins || 0); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    const hrs = m => (m / 60).toFixed(1);
    const tbl = (title, data) => `<div><h3>${title}</h3><table class="tbl"><tbody>${data.map(([k, m]) => `<tr><td>${esc(k)}</td><td class="nowrap">${hrs(m)} h</td></tr>`).join('') || '<tr><td class="muted">No time logged</td></tr>'}</tbody></table></div>`;
    return `<div class="filters"><label>From<input type="date" data-change="tf" data-k="tFrom" value="${from}"></label><label>To<input type="date" data-change="tf" data-k="tTo" value="${to}"></label>
      <span class="muted small">Total: <b>${hrs(rows.reduce((s, r) => s + (+r.mins || 0), 0))} h</b></span></div>
      <div class="grid3">${tbl('By staff', sum(r => r.by))}${tbl('By client', sum(r => cn(r.t) || '—'))}${tbl('By department', sum(r => r.t.dept || '—'))}</div>
      <h3>Entries</h3><table class="tbl"><thead><tr><th>Date</th><th>Staff</th><th>Task</th><th>Client</th><th>Hours</th><th>Note</th></tr></thead><tbody>
      ${rows.map(r => `<tr class="click" data-act="openTask" data-id="${r.t.id}"><td class="nowrap">${isoToDisp(r.date)}</td><td>${esc(r.by)}</td><td>${tno(r.t)} ${esc(r.t.title)}</td><td>${esc(cn(r.t))}</td><td>${hrs(r.mins)}</td><td>${esc(r.note)}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted empty">No entries in this period. Log time from inside a task.</td></tr>'}</tbody></table>`;
  }
  function vBilling(list) {
    const rows = list.filter(t => t.fee > 0 || t.received > 0);
    const tot = k => rows.reduce((s, t) => s + (+t[k] || 0), 0);
    const inr = n => '₹' + (+n || 0).toLocaleString('en-IN');
    return `<div class="stats"><div class="stat"><b>${inr(tot('fee'))}</b><span>Fees on these tasks</span></div>
      <div class="stat amber"><b>${inr(rows.filter(t => !t.billed).reduce((s, t) => s + t.fee, 0))}</b><span>Not yet billed</span></div>
      <div class="stat"><b>${inr(tot('received'))}</b><span>Received</span></div>
      <div class="stat red"><b>${inr(tot('fee') - tot('received'))}</b><span>Outstanding</span></div></div>
      <table class="tbl"><thead><tr><th>No.</th><th>Client</th><th>Work</th><th>Status</th><th>Fee</th><th>Billed</th><th>Received</th><th>Balance</th></tr></thead><tbody>
      ${rows.map(t => `<tr class="click" data-act="openTask" data-id="${t.id}"><td class="mono">${tno(t)}</td><td>${esc(cn(t))}</td><td>${esc(t.title)} ${esc(t.period)}</td>
        <td>${statusTag(t.status)}</td><td>${inr(t.fee)}</td><td>${t.billed ? '<span class="tag green">Billed</span>' : '<span class="tag">No</span>'}</td><td>${inr(t.received)}</td><td>${inr(t.fee - t.received)}</td></tr>`).join('')
        || '<tr><td colspan="8" class="muted empty">Add a fee inside a task to track billing.</td></tr>'}</tbody></table>`;
  }

  // data received: what was chosen, or worked out from the documents ticked
  const dataSt = t => t.dataRecv?.status || ((d, n) => !n ? 'Not received' : d >= n ? 'Received' : d ? 'Partly received' : 'Not received')((t.done?.docs || []).filter(Boolean).length, (t.list?.docs || []).length);
  // tick / untick one checklist line with its date (docs: received on, activities: completed on)
  async function tick(t, sec, i, on, date) {
    const arr = [...(t.done?.[sec] || [])]; arr[i] = on;
    const dates = { ...(t.dates || {}) }; const da = [...(dates[sec] || [])]; while (da.length <= i) da.push(''); da[i] = on ? (date || todayISO()) : ''; dates[sec] = da;
    const item = t.list[sec][i], name = typeof item === 'string' ? item : item.name;
    const upd = { done: { ...(t.done || {}), [sec]: arr }, dates };
    if (t.status === 'Not started' && on) upd.status = 'In progress';
    if (sec === 'docs' && !t.dataRecv?.status) { const n = arr.filter(Boolean).length, all = (t.list.docs || []).length; upd.dataRecv = { status: n >= all ? 'Received' : n ? 'Partly received' : 'Not received', on: n ? (t.dataRecv?.on || da[i] || todayISO()) : '' }; }
    await patch(t.id, upd, `${on ? '✓' : '✗'} ${name}${on ? ' – ' + isoToDisp(da[i]) : ''}`); render();
  }
  async function saveBanks(t, banks, i, logText) {
    const allDone = banks.length > 0 && banks.every(b => b.on);
    const arr = [...(t.done?.acts || [])]; arr[i] = allDone;
    const dates = { ...(t.dates || {}) }; const da = [...(dates.acts || [])]; while (da.length <= i) da.push('');
    da[i] = allDone ? banks.map(b => b.on).sort().pop() : ''; dates.acts = da;
    const upd = { banks, done: { ...(t.done || {}), acts: arr }, dates };
    if (t.status === 'Not started' && banks.some(b => b.on)) upd.status = 'In progress';
    await patch(t.id, upd, logText); render();
  }
  T.saveBanks = saveBanks;

  /* ---------- task detail ---------- */
  T.vTask = () => {
    const t = S.tasks.find(x => x.id === S.task); if (!t) return '<p>Task not found.</p>';
    const adm = isAdmin(), p = progress(t), dis = adm ? '' : 'disabled';
    const dt = (sec, i) => t.dates?.[sec]?.[i] || '';
    const dateIn = (sec, i) => `<input type="date" class="chk-date" data-change="tdate" data-sec="${sec}" data-i="${i}" value="${esc(dt(sec, i))}" ${dis} title="${sec === 'docs' ? 'Received on' : 'Completed on'}">`;
    const bankRows = (i) => `<div class="banks">${(t.banks || []).map((b, j) => `<div class="bank-row"><span>🏦 ${esc(b.name)}</span>
        <input type="date" class="chk-date" data-change="tbank" data-j="${j}" data-i="${i}" value="${esc(b.on || '')}" ${dis} title="Completed on">
        ${adm ? `<button class="link tiny" data-act="tbankDel" data-j="${j}" data-i="${i}" title="Remove this account">✕</button>` : ''}</div>`).join('') || '<div class="muted tiny">No bank accounts yet – add each account below.</div>'}
      ${adm ? `<form data-form="tbankAdd" class="row bank-add" data-i="${i}"><input name="name" placeholder="Bank & account, e.g. HDFC 1234" required><button>Add bank</button></form>` : ''}</div>`;
    const checks = (sec, title, items) => items.length ? `<div class="chkgrp"><h3>${title}<span class="muted tiny chk-dh">${sec === 'docs' ? 'Received on' : 'Completed on'}</span></h3>${items.map((it, i) => {
      const name = typeof it === 'string' ? it : it.name, multi = typeof it === 'object' && it.multi === 'bank';
      return `<div class="chk-line"><label class="chk"><input type="checkbox" data-change="tcheck" data-sec="${sec}" data-i="${i}" ${t.done?.[sec]?.[i] ? 'checked' : ''} ${dis || (multi ? 'disabled title="Done when every bank account has a date"' : '')}> ${esc(name)}${typeof it === 'object' ? ` <span class="muted tiny">${it.weight}%</span>` : ''}</label>
        ${multi ? '' : dateIn(sec, i)}</div>${multi ? bankRows(i) : ''}`;
    }).join('')}</div>` : '';
    const dataCard = (t.list?.docs?.length || t.catId === 'BOOKS') ? `<div class="data-recv row">
        <label>Data received<select data-change="tdata" ${dis}>${DATA_ST.map(x => `<option ${x === dataSt(t) ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>on<input type="date" data-change="tdataOn" value="${esc(t.dataRecv?.on || '')}" ${dis}></label></div>` : '';
    return `
    <button class="link back" data-act="go" data-v="${adm ? 'tasks' : 'client'}">← ${adm ? 'All tasks' : 'Back'}</button>
    <section class="card head">
      <div class="row-between wrap"><div>
        <div class="muted mono small">${tno(t)} · ${esc(t.dept)}</div>
        <h1>${esc(t.title)}${t.period ? ` <span class="muted">— ${esc(t.period)}</span>` : ''}</h1>
        <div class="chips"><span>${esc(cn(t) || 'No client')}</span>${statusTag(t.status)}${overdue(t) ? '<span class="tag red">Overdue</span>' : ''}</div></div>
        ${adm ? `<div class="btns"><button data-act="starTask">${t.starred ? '★ Bookmarked' : '☆ Bookmark'}</button>
          <button data-act="fwdTask">Forward / reassign</button>
          ${t.clientId ? `<button data-act="open" data-id="${t.clientId}" data-tab="master">Open client</button>` : ''}</div>` : ''}
      </div>
      <div class="bar big"><i style="width:${p}%"></i></div><div class="muted small">${p}% complete</div>
    </section>
    ${payCard(t)}
    ${taskFiles(t)}
    <div class="split">
      <section class="card">
        <h2>Checklist</h2>
        ${dataCard}
        ${checks('docs', 'Documents required from client', t.list?.docs || [])}
        ${checks('acts', 'Activities', t.list?.acts || [])}
        ${checks('outs', 'Outcome documents', t.list?.outs || [])}
        ${!(t.list?.docs?.length || t.list?.acts?.length || t.list?.outs?.length) ? '<p class="muted">No checklist for this work category.</p>' : ''}
        <h2 class="mt">Notes</h2>
        ${(t.notes || []).slice().reverse().map(n => `<div class="note"><div class="muted tiny">${esc(n.by)} · ${fmtDT(n.at)}</div>${esc(n.text).replace(/\n/g, '<br>')}</div>`).join('') || '<p class="muted small">No notes.</p>'}
        ${adm ? `<form data-form="taskNote" class="row"><input name="text" placeholder="Add a note — pending items, client reply, part payment…" required><button class="primary">Add</button></form>` : ''}
      </section>
      <section class="card">
        ${adm ? `<form data-form="taskEdit" class="grid">
          <label>Status<select name="status">${statusesFor(t).map(s => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
          <label>Assigned to<select name="assignee">${staffOpts(t.assignee)}</select></label>
          <label>Due date<input type="date" name="due" value="${esc(t.due)}"></label>
          <label>Priority<select name="priority">${PRIORITIES.map(s => `<option ${s === t.priority ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
          <label class="span2">Title<input name="title" value="${esc(t.title)}"></label>
          <label>Period<input name="period" value="${esc(t.period)}"></label>
          ${isPayTask(t) ? `<input type="hidden" name="ack" value="${esc(t.ack)}">` : `<label>ARN / acknowledgement<input name="ack" value="${esc(t.ack)}"></label>`}
          <label>Fee (₹)<input type="number" min="0" name="fee" value="${t.fee || ''}"></label>
          <label>Received (₹)<input type="number" min="0" name="received" value="${t.received || ''}"></label>
          <label class="chk span2"><input type="checkbox" name="billed" ${t.billed ? 'checked' : ''}> Bill raised</label>
          ${t.filingKey ? `<p class="muted small span2">Linked to the compliance calendar — ${isPayTask(t) ? 'uploading the challan marks it paid and closes this task.' : 'completing this task marks the return as filed.'} "Not required" removes it from Due dates.</p>` : ''}
          <div class="span2 btns"><button class="primary">Save</button><button type="button" class="danger" data-act="delTask">Delete task</button></div>
        </form>` : `<dl class="dl one"><dt>Status</dt><dd>${statusTag(t.status)}</dd><dt>Due date</dt><dd>${isoToDisp(t.due) || '—'}</dd>
          ${t.ack ? `<dt>ARN / ack</dt><dd class="mono">${esc(t.ack)}</dd>` : ''}</dl>`}
        ${adm ? `<h2 class="mt">Time log <span class="muted small">${((t.time || []).reduce((s, e) => s + (+e.mins || 0), 0) / 60).toFixed(1)} h</span></h2>
        ${(t.time || []).map(e => `<div class="small">${isoToDisp(e.date)} · ${esc(e.by)} · <b>${(e.mins / 60).toFixed(1)} h</b> ${esc(e.note)}</div>`).join('')}
        <form data-form="taskTime" class="row wrap"><input type="date" name="date" value="${todayISO()}"><select name="by">${staffOpts(S.wf.staff?.[0] || '', 'Owner')}</select>
          <input type="number" name="hrs" step="0.25" min="0.25" placeholder="Hours" required style="width:90px"><input name="note" placeholder="What was done"><button>Log</button></form>
        <h2 class="mt">History</h2>
        <div class="log">${(t.log || []).slice().reverse().map(l => `<div class="small"><span class="muted tiny">${fmtDT(l.at)} · ${esc(l.by)}</span><br>${esc(l.text)}</div>`).join('')}</div>` : ''}
      </section>
    </div>
    ${adm ? payslipSection(t) : ''}`;
  };
  const fmtDT = s => { const d = new Date(s); return isNaN(d) ? '' : `${fmtDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  /* ---------- client tab & dashboard ---------- */
  T.tClientTasks = () => {
    const list = S.tasks.filter(t => t.clientId === S.cid && t.status !== 'Cancelled').sort((a, b) => (b.due || '').localeCompare(a.due || ''));
    const pendingDocs = [];
    for (const t of list) if (!['Completed', 'Not required', 'Cancelled'].includes(t.status)) (t.list?.docs || []).forEach((d, i) => { if (!t.done?.docs?.[i]) pendingDocs.push(`${d} — for ${t.title}${t.period ? ' ' + t.period : ''}`); });
    return `
    <div class="row-between wrap"><h2>Work & tasks</h2>${isAdmin() ? `<button class="primary" data-act="newTask" data-cid="${S.cid}">+ New task</button>` : ''}</div>
    ${!isAdmin() && list.some(t => isPayTask(t) && !CLOSED.includes(t.status)) ? `<div class="paydue"><h3>Payments due</h3>${list.filter(t => isPayTask(t) && !CLOSED.includes(t.status)).map(t => `<div class="pd-row">
      <span><b>${esc(t.title)}${t.period ? ' — ' + esc(t.period) : ''}</b><small>Due ${isoToDisp(t.due) || '—'}${t.pay?.amount ? ` · Amount ₹${(+t.pay.amount).toLocaleString('en-IN')}` : ''}${t.pay?.work ? ' · working shared' : ''}</small></span>
      <span class="btns">${t.pay?.work ? `<button class="sm" data-act="payOpen" data-tid="${t.id}" data-w="work">View working</button>` : ''}<button class="sm primary" data-act="payChallan" data-tid="${t.id}">Upload challan</button></span></div>`).join('')}</div>` : ''}
    ${pendingDocs.length ? `<div class="warn"><b>Documents ${isAdmin() ? 'pending from client' : 'we need from you'}:</b><ul>${pendingDocs.map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>` : ''}
    <table class="tbl"><thead><tr><th>No.</th><th>Work</th><th>Period</th><th>Due</th><th>Status</th><th>Progress</th>${isAdmin() ? '<th>Assignee</th>' : ''}</tr></thead><tbody>
    ${list.map(t => `<tr class="click" data-act="openTask" data-id="${t.id}"><td class="mono">${tno(t)}</td><td>${esc(t.title)}</td><td>${esc(t.period)}</td>
      <td class="nowrap ${overdue(t) ? 'red' : ''}">${isoToDisp(t.due)}</td><td>${statusTag(t.status)}</td><td>${progress(t)}%</td>${isAdmin() ? `<td>${esc(t.assignee || '—')}</td>` : ''}</tr>`).join('')
      || `<tr><td colspan="7" class="muted empty">No tasks yet.</td></tr>`}</tbody></table>`;
  };
  T.dashCard = () => {
    const open = S.tasks.filter(t => !['Completed', 'Not required', 'Cancelled'].includes(t.status));
    const cols = { 'Not started': '#94a3b8', 'In progress': '#3b82f6', 'Waiting on client': '#f59e0b', 'Under review': '#8b5cf6' };
    const total = open.length || 1;
    const seg = Object.entries(cols).map(([s, c]) => { const n = open.filter(t => t.status === s).length; return n ? `<i style="width:${n / total * 100}%;background:${c}" title="${s}: ${n}"></i>` : ''; }).join('');
    const by = {}; for (const t of open) by[t.assignee || 'Unassigned'] = (by[t.assignee || 'Unassigned'] || 0) + 1;
    return `<section class="card"><div class="row-between"><h2>Tasks</h2><button class="sm" data-act="go" data-v="tasks">Open board</button></div>
      ${open.length ? `<div class="stack">${seg}</div>
      <div class="legend">${Object.entries(cols).map(([s, c]) => `<span><i style="background:${c}"></i>${s} <b>${open.filter(t => t.status === s).length}</b></span>`).join('')}
        <span class="red"><i style="background:var(--red)"></i>Overdue <b>${open.filter(overdue).length}</b></span></div>
      <div class="pills">${Object.entries(by).map(([k, n]) => `<span class="pillstat">${esc(k)} <b>${n}</b></span>`).join('')}</div>`
      : `<div class="empty-state small">No open tasks. <a href="#" data-act="genTasks">Generate this month's tasks</a> from the compliance calendar.</div>`}</section>`;
  };

  /* ---------- workflow masters ---------- */
  T.vWorkflow = () => `
    <button class="link back" data-act="go" data-v="tasks">← Tasks</button>
    <section class="card"><h2>Automatic tasks</h2>
      <label class="chk"><input type="checkbox" data-change="autoTasks" ${S.wf.autoTasks === false ? '' : 'checked'}> Create a task automatically for every return due in the next 30 days (and any still pending since tracking began)</label>
      <p class="muted small">Runs when CA Desk opens and whenever you change which compliances apply to a client. Returns already filed, or that already have a task, are skipped.</p></section>
    <section class="card"><h2>Staff</h2><p class="muted small">Names used for task assignment and timesheets.</p>
      <div class="pills">${(S.wf.staff || []).map((s, i) => `<span class="pillstat">${esc(s)} <button class="icon" data-act="delStaff" data-i="${i}">✕</button></span>`).join('') || '<span class="muted small">No staff added.</span>'}</div>
      <form data-form="addStaff" class="row"><input name="name" placeholder="Staff name" required style="max-width:260px"><button class="primary">Add staff</button></form></section>
    <section class="card"><div class="row-between wrap"><h2>Departments & work categories</h2>
      <div class="btns"><button data-act="addDept">+ Department</button><button data-act="resetWf">Restore defaults</button></div></div>
      <p class="muted small">Each work category has a checklist: documents required from the client, activities with % weight (drives task progress) and outcome documents.</p>
      ${S.wf.departments.map((d, di) => `<div class="dept">
        <div class="row-between wrap"><h3>${esc(d.name)}</h3><div class="btns">
          <label class="small">Default assignee <select data-change="deptAssignee" data-di="${di}" style="width:auto">${staffOpts(d.assignee)}</select></label>
          <button class="sm" data-act="addCat" data-di="${di}">+ Work category</button><button class="sm danger" data-act="delDept" data-di="${di}">Delete</button></div></div>
        <div class="cats">${d.categories.map((c, ci) => `<button class="catbtn" data-act="editCat" data-di="${di}" data-ci="${ci}">${esc(c.name)}
          <span class="muted tiny">${c.docs.length} docs · ${c.acts.length} activities · ${c.outs.length} outcomes</span></button>`).join('')}</div></div>`).join('')}
    </section>`;

  /* ---------- actions ---------- */
  Object.assign(A, {
    taskMode: ({ m }) => { S.tf.mode = m; render(); },
    tkind: () => { S.tf.kind = S.tf.kind === 'reminder' ? '' : 'reminder'; S.tf.status = 'open'; S.tsel = new Set(); render(); },
    tctr: ({ s, d }) => { S.tf.kind = ''; S.tf.status = s; S.tf.due = d || ''; if (S.tf.cf) S.tf.cf.status = null; S.tsel = new Set(); render(); },
    tfset: ({ k, v }) => { S.tf[k] = v || ''; S.tsel = new Set(); render(); },
    tselClear: () => { S.tsel = new Set(); render(); },
    hopen: ({ k }) => {
      S.hf = S.hf === k ? null : k; render(); if (!S.hf) return;
      // float the menu under its column header (outside the scrolling table so it is never cut off)
      const b = document.querySelector(`.hbtn[data-k="${k}"]`)?.getBoundingClientRect(), m = document.querySelector('.hmenu');
      if (b && m) { const w = m.offsetWidth; m.style.top = `${b.bottom + 4}px`; m.style.left = `${Math.max(8, Math.min(b.left, innerWidth - w - 12))}px`; }
      m?.querySelector('.hm-q')?.focus();
    },
    hsort: ({ k, d }) => { S.tf.sort = { k, d: +d }; S.hf = null; render(); },
    hsortClear: () => { S.tf.sort = null; render(); },
    happly: ({ k }) => {
      const box = document.querySelector(`.hmenu[data-col="${k}"]`); const all = [...box.querySelectorAll('.hm-v input')];
      const on = all.filter(i => i.checked).map(i => i.value);
      S.tf.cf ||= {}; S.tf.cf[k] = on.length === all.length ? null : on; if (k === 'status' && S.tf.cf[k]) { S.tf.status = 'all'; S.tf.due = ''; } S.hf = null; S.tsel = new Set(); render();
    },
    hrange: ({ r }) => {
      if (r === 'custom') { const a = document.getElementById('hdrF')?.value, b = document.getElementById('hdrT')?.value; if (!a || !b) return toast('Choose both dates.'); S.tf.dr = { r, from: a <= b ? a : b, to: a <= b ? b : a, label: `${isoToDisp(a <= b ? a : b)} – ${isoToDisp(a <= b ? b : a)}` }; }
      else S.tf.dr = S.tf.dr?.r === r ? null : { r, ...dueRange(r) };
      if (S.tf.dr) S.tf.due = '';
      S.hf = null; S.tsel = new Set(); render();
    },
    daySet: ({ d }) => { S.tf.day = d; render(); },
    dayShift: ({ n }) => { const d = new Date((S.tf.dayStart || todayISO()) + 'T00:00'); d.setDate(d.getDate() + +n); S.tf.dayStart = iso(d); S.tf.day = iso(d); render(); },
    dayAdd: ({ id }) => guard(async () => { await planTo(S.tasks.find(t => t.id === id), S.tf.day || todayISO()); render(); }),
    dayAddAll: ({ ids }) => guard(async () => { for (const id of ids.split(',')) await planTo(S.tasks.find(t => t.id === id), S.tf.day || todayISO()); render(); }, 'Added to the plan'),
    dayDrop: ({ id }) => guard(async () => { await patch(id, { planOn: '', planOrder: null }, 'Removed from plan'); render(); }),
    dayMove: ({ id }) => guard(async () => { const d = new Date((S.tf.day || todayISO()) + 'T00:00'); d.setDate(d.getDate() + 1); await planTo(S.tasks.find(t => t.id === id), iso(d)); render(); }, 'Moved to the next day'),
    dayDone: ({ id }) => guard(async () => { const t = S.tasks.find(x => x.id === id); if (!CLOSED.includes(t.status)) await setStatus(t, 'Completed'); else await setStatus(t, 'In progress'); render(); }),
    hrangeClear: () => { S.tf.dr = null; render(); },
    pendClear: () => { S.tf.pw = ''; S.tf.pb = ''; render(); },
    pendGo2: ({ w, b, kind }) => {
      const base = { pw: '', pb: b || '', status: 'open', due: '', dr: null, mode: 'list', assignee: '', client: '' };
      if (/staff/i.test(kind)) base.assignee = w === 'Unassigned' ? '_none' : w;
      else if (/status/i.test(kind)) { S.tf.cf = { ...(S.tf.cf || {}), status: [w] }; }
      else { const c = S.clients.find(x => dispName(x) === w); if (c) base.client = c.id; else S.tf.q = w; }
      Object.assign(S.tf, base); render();
    },
    pendGo: ({ w, b }) => { Object.assign(S.tf, { pw: w || '', pb: b || '', status: 'open', due: '', dr: null, mode: 'list' }); render(); },
    hclear: ({ k }) => { if (S.tf.cf) S.tf.cf[k] = null; S.hf = null; render(); },
    tfClear: () => { Object.assign(S.tf, { q: '', assignee: '', dept: '', status: 'open', due: '', star: false, client: '', cat: '', period: '', prio: '', from: '', to: '', cf: {}, sort: null, kind: '', dr: null, pw: '', pb: '' }); S.hf = null; S.tsel = new Set(); render(); },
    openTask: ({ id }) => { S.task = id; S.view = 'task'; render(); window.scrollTo(0, 0); },
    newTask: ({ cid, multi, cat, title } = {}) => {
      S.newMulti = Array.isArray(multi) ? multi : null; // several clients picked on the Compliances page → one task each
      const names = S.newMulti ? S.newMulti.map(id => S.clients.find(c => c.id === id)?.name).filter(Boolean) : [];
      modal(`<h2>New task${S.newMulti ? ` for ${names.length} clients` : ''}</h2><form data-form="newTask" class="grid">
        ${S.newMulti ? `<div class="span2 small"><b>Clients:</b> <span class="muted">${esc(names.slice(0, 12).join(', '))}${names.length > 12 ? ` and ${names.length - 12} more` : ''}</span></div>`
          : `<label class="span2">Client<select name="clientId" required><option value=""></option>${S.clients.map(c => `<option value="${c.id}" ${c.id === (cid || '') ? 'selected' : ''}>${esc(c.name)}${c.gstin ? ' · ' + c.gstin : ''}</option>`).join('')}</select></label>`}
        <label class="span2">Work category<select name="catId" required>${S.wf.departments.map(d => `<optgroup label="${esc(d.name)}">${d.categories.map(c => `<option value="${c.id}" ${c.id === cat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label>Period<input name="period" placeholder="e.g. Oct 2026 / FY 2025-26"></label>
        <label>Due date<input type="date" name="due"></label>
        <label>Assign to<select name="assignee"><option value="__dept">Department default</option>${staffOpts('', 'Unassigned')}</select></label>
        <label>Priority<select name="priority">${PRIORITIES.map(p => `<option ${p === 'Normal' ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label>Fee (₹)<input type="number" name="fee" min="0"></label>
        <label>Title (optional)<input name="title" value="${esc(title || '')}" placeholder="Defaults to the work category"></label>
        <div class="span2 btns"><button class="primary">Create task</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
    },
    genTasks: () => {
      const t = new Date(), y = t.getFullYear(), m = t.getMonth();
      const from = new Date(y, m, 1).toISOString().slice(0, 10), to = new Date(y, m + 2, 0).toISOString().slice(0, 10);
      modal(`<h2>Generate tasks from compliance calendar</h2>
        <p class="muted small">Creates one task per client per return due in the range, with the checklist from its work category. Returns already marked filed, and ones that already have a task, are skipped.</p>
        <form data-form="genPreview" class="grid">
          <label>Due from<input type="date" name="from" value="${from}"></label><label>Due to<input type="date" name="to" value="${to}"></label>
          <label class="span2">Assign to<select name="assignee"><option value="__dept">Department default</option>${staffOpts('', 'Unassigned')}</select></label>
          <div class="span2"><button class="primary">Preview</button></div></form><div id="genOut"></div>`);
    },
    genCreate: () => guard(async () => {
      const g = S.genPending; let n = 0;
      for (const it of g.items.filter((_, i) => document.querySelector(`#gen_${i}`)?.checked)) {
        await createTask({ clientId: it.c.id, catId: catForKey(it.key), title: it.form, period: it.period, due: isoLocal(it.due),
          filingKey: it.key, assignee: g.assignee === '__dept' ? undefined : g.assignee });
        n++;
      }
      S.genPending = null; closeModal(); S.view = 'tasks'; render(); toast(`${n} task(s) created`);
    }),
    tbankDel: d => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task), j = +d.j, b = (t.banks || [])[j]; if (!b || !confirm(`Remove ${b.name} from this task?`)) return;
      await saveBanks(t, t.banks.filter((_, k) => k !== j), +d.i, `Bank account removed: ${b.name}`);
    }),
    starTask: () => guard(async () => { const t = S.tasks.find(x => x.id === S.task); await patch(t.id, { starred: !t.starred }); render(); }),
    fwdTask: () => {
      const t = S.tasks.find(x => x.id === S.task);
      modal(`<h2>Forward / reassign ${tno(t)}</h2><form data-form="fwdTask" class="grid narrow">
        <label>Assign to<select name="assignee">${staffOpts(t.assignee)}</select></label>
        <label class="span2">Note for the new assignee<input name="note"></label>
        <div class="span2 btns"><button class="primary">Forward</button><button type="button" data-act="closeModal">Cancel</button></div></form>`);
    },
    delTask: () => {
      if (!confirm('Delete this task?')) return;
      guard(async () => { await deleteDoc(doc(db, 'tasks', S.task)); S.tasks = S.tasks.filter(t => t.id !== S.task); S.view = 'tasks'; render(); }, 'Task deleted');
    },
    delStaff: ({ i }) => guard(async () => { S.wf.staff.splice(+i, 1); await saveWf(); render(); }),
    addDept: () => { const n = prompt('Department name'); if (n) guard(async () => { S.wf.departments.push({ id: 'd' + Date.now().toString(36), name: n.trim(), assignee: '', categories: [] }); await saveWf(); render(); }); },
    delDept: ({ di }) => { if (confirm('Delete this department and its work categories? Existing tasks are kept.')) guard(async () => { S.wf.departments.splice(+di, 1); await saveWf(); render(); }); },
    resetWf: () => { if (confirm('Replace departments and work categories with the defaults? Staff list is kept.')) guard(async () => { S.wf = { ...structuredClone(DEFAULT_WORKFLOW), staff: S.wf.staff }; await saveWf(); render(); }, 'Defaults restored'); },
    addCat: ({ di }) => A.editCat({ di, ci: '' }),
    editCat: ({ di, ci }) => {
      const c = ci === '' ? { name: '', docs: [], acts: [], outs: [] } : S.wf.departments[+di].categories[+ci];
      modal(`<h2>${ci === '' ? 'New' : 'Edit'} work category — ${esc(S.wf.departments[+di].name)}</h2>
        <form data-form="saveCat" data-di="${di}" data-ci="${ci}" class="grid">
          <label class="span2">Name<input name="name" value="${esc(c.name)}" required></label>
          <label>Documents required (one per line)<textarea name="docs" rows="7">${esc(c.docs.join('\n'))}</textarea></label>
          <label>Outcome documents (one per line)<textarea name="outs" rows="7">${esc(c.outs.join('\n'))}</textarea></label>
          <label class="span2">Activities — one per line as <code>Activity | weight%</code><textarea name="acts" rows="7">${esc(c.acts.map(a => `${a.name} | ${a.weight}`).join('\n'))}</textarea></label>
          <div class="span2 btns"><button class="primary">Save</button>${ci !== '' ? '<button type="button" class="danger" data-act="delCat">Delete category</button>' : ''}<button type="button" data-act="closeModal">Cancel</button></div>
        </form>`);
      S.catEdit = { di: +di, ci: ci === '' ? null : +ci };
    },
    delCat: () => { if (confirm('Delete this work category?')) guard(async () => { S.wf.departments[S.catEdit.di].categories.splice(S.catEdit.ci, 1); await saveWf(); closeModal(); render(); }); },
  });
  const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  /* ---------- forms ---------- */
  Object.assign(F, {
    dayTodo: fd => guard(async () => {
      const day = S.tf.day || todayISO(), who = S.tf.who ?? ((S.wf?.staff || []).includes(me()) ? me() : '');
      await createTask({ title: String(fd.get('text')).trim(), due: day, assignee: who || '', catId: '', extra: { kind: 'todo', planOn: day, planOrder: 999, planBy: me() } });
      render(); setTimeout(() => document.querySelector('.dadd input')?.focus(), 50);
    }),
    newTask: fd => guard(async () => {
      const a = fd.get('assignee');
      if (S.newMulti) {
        const ids = S.newMulti; S.newMulti = null;
        for (const cid of ids) await createTask({ clientId: cid, catId: fd.get('catId'), period: fd.get('period').trim(), due: fd.get('due'),
          priority: fd.get('priority'), fee: fd.get('fee'), title: fd.get('title').trim() || undefined, assignee: a === '__dept' ? undefined : a });
        closeModal(); S.view = 'tasks'; render(); toast(`${ids.length} task(s) created`); return;
      }
      const id = await createTask({ clientId: fd.get('clientId'), catId: fd.get('catId'), period: fd.get('period').trim(), due: fd.get('due'),
        priority: fd.get('priority'), fee: fd.get('fee'), title: fd.get('title').trim() || undefined, assignee: a === '__dept' ? undefined : a });
      closeModal(); S.task = id; S.view = 'task'; render();
    }, 'Task created'),
    genPreview: fd => {
      const from = new Date(fd.get('from') + 'T00:00'), to = new Date(fd.get('to') + 'T23:59');
      const have = new Set(S.tasks.map(t => `${t.clientId}|${t.filingKey}`));
      const items = [];
      for (const c of S.clients) for (const it of dueItems(c, from, to)) {
        if (it.note === 'Optional') continue;
        const fl = S.allFilings[`${c.id}|${it.key}`] || (it.altKey && S.allFilings[`${c.id}|${it.altKey}`]);
        if (fl?.status in DONE_ST || have.has(`${c.id}|${it.key}`) || (it.altKey && have.has(`${c.id}|${it.altKey}`))) continue;
        items.push({ ...it, c });
      }
      S.genPending = { items, assignee: fd.get('assignee') };
      $('#genOut').innerHTML = items.length ? `<hr><div class="row-between"><b>${items.length} task(s) to create</b>
        <label class="chk"><input type="checkbox" checked data-change="genAll"> Select all</label></div>
        <div class="genlist">${items.map((it, i) => `<label class="chk"><input type="checkbox" id="gen_${i}" checked> ${fmtDate(it.due)} — <b>${esc(it.c.name)}</b> — ${esc(it.form)} (${esc(it.period)})</label>`).join('')}</div>
        <div class="btns"><button class="primary" data-act="genCreate">Create tasks</button></div>`
        : '<p class="muted">Nothing to create in this range — every due item is already filed or has a task.</p>';
    },
    taskEdit: fd => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task);
      const upd = { status: fd.get('status'), assignee: fd.get('assignee'), due: fd.get('due'), priority: fd.get('priority'), title: fd.get('title').trim(),
        period: fd.get('period').trim(), ack: fd.get('ack').trim(), fee: +fd.get('fee') || 0, received: +fd.get('received') || 0, billed: !!fd.get('billed') };
      const changes = [];
      if (upd.status !== t.status) changes.push(`Status: ${t.status} → ${upd.status}`);
      if (upd.assignee !== t.assignee) changes.push(`Assigned: ${t.assignee || 'Unassigned'} → ${upd.assignee || 'Unassigned'}`);
      if (upd.due !== t.due) changes.push(`Due date: ${isoToDisp(t.due) || '—'} → ${isoToDisp(upd.due) || '—'}`);
      if (upd.received !== (t.received || 0)) changes.push(`Received: ₹${t.received || 0} → ₹${upd.received}`);
      if (upd.billed && !t.billed) changes.push('Bill raised');
      const wantPaid = upd.status === 'Completed' && t.status !== 'Completed' && isPayTask(t) && !t.pay?.challan;
      if (wantPaid) upd.status = t.status; // payments close only with the challan
      const nowNR = upd.status === 'Not required' && t.status !== 'Not required', wasNR = t.status === 'Not required' && upd.status !== 'Not required';
      if (nowNR || wasNR) { await setStatus(t, upd.status); } // also writes / clears the 'not required' mark on Due dates
      if (upd.status === 'Completed' && t.status !== 'Completed') upd.done = { ...t.done, acts: (t.list?.acts || []).map(() => true) };
      await patch(t.id, upd, changes.join('; ') || 'Details updated');
      if (upd.status === 'Completed' && t.filingKey) await syncFiling(t, upd.ack);
      render();
      if (wantPaid) openPay(t.id);
    }, 'Saved'),
    tbankAdd: (fd, form) => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task), name = String(fd.get('name') || '').trim(); if (!name) return;
      if ((t.banks || []).some(b => b.name.toLowerCase() === name.toLowerCase())) return toast('That account is already listed');
      await saveBanks(t, [...(t.banks || []), { name, on: '' }], +form.dataset.i, `Bank account added: ${name}`);
    }),
    taskNote: (fd, form) => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task);
      await patch(t.id, { notes: [...(t.notes || []), { at: nowISO(), by: me(), text: fd.get('text').trim() }] }); render();
    }),
    taskTime: fd => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task);
      const e = { date: fd.get('date'), by: fd.get('by') || me(), mins: Math.round(+fd.get('hrs') * 60), note: fd.get('note').trim() };
      const upd = { time: [...(t.time || []), e] };
      if (t.status === 'Not started') upd.status = 'In progress';
      await patch(t.id, upd, `${(e.mins / 60).toFixed(2)} h logged by ${e.by}`); render();
    }, 'Time logged'),
    fwdTask: fd => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task), to = fd.get('assignee'), note = fd.get('note').trim();
      await patch(t.id, { assignee: to }, `Forwarded: ${t.assignee || 'Unassigned'} → ${to || 'Unassigned'}${note ? ` — ${note}` : ''}`);
      closeModal(); render();
    }, 'Task forwarded'),
    addStaff: fd => guard(async () => { const n = fd.get('name').trim(); if (!S.wf.staff.includes(n)) S.wf.staff.push(n); await saveWf(); render(); }),
    saveCat: (fd, form) => guard(async () => {
      const lines = k => (fd.get(k) || '').split('\n').map(s => s.trim()).filter(Boolean);
      const acts = lines('acts').map(l => { const [n, w] = l.split('|'); const name = n.trim(); return { name, weight: Math.max(0, parseFloat(w) || 0), ...(/^bank statements?$/i.test(name) ? { multi: 'bank' } : {}) }; });
      const total = acts.reduce((s, a) => s + a.weight, 0);
      if (acts.length && total === 0) acts.forEach(a => a.weight = Math.round(100 / acts.length));
      const { di, ci } = S.catEdit; const d = S.wf.departments[di];
      const c = { id: ci === null ? (fd.get('name').replace(/[^A-Za-z0-9]/g, '').slice(0, 10).toUpperCase() + Date.now().toString(36).slice(-3)) : d.categories[ci].id,
        name: fd.get('name').trim(), docs: lines('docs'), acts, outs: lines('outs') };
      if (ci === null) d.categories.push(c); else d.categories[ci] = c;
      await saveWf(); closeModal(); render();
    }, 'Work category saved'),
  });

  /* ---------- change handlers ---------- */
  Object.assign(C, {
    dayWho: el => { S.tf.who = el.value; render(); },
    tstat: el => { const t = S.tasks.find(x => x.id === el.dataset.id);
      if (el.value === 'Completed' && isPayTask(t) && !t.pay?.challan) { render(); return openPay(t.id); } // payments close with a challan
      guard(async () => { await setStatus(t, el.value); render(); }, `${tno(t)}: ${el.value}`); },
    tsel: el => { el.checked ? S.tsel.add(el.value) : S.tsel.delete(el.value); render(); },
    tselAll: el => { for (const i of document.querySelectorAll('[data-change=tsel]')) el.checked ? S.tsel.add(i.value) : S.tsel.delete(i.value); render(); },
    tbulkStatus: el => { const to = el.value; if (!to) return; const ids = [...S.tsel];
      guard(async () => { for (const id of ids) await setStatus(S.tasks.find(x => x.id === id), to); S.tsel = new Set(); render(); }, `${ids.length} task(s) set to ${to}`); },
    tbulkAssign: el => { const v = el.value; if (!v) return; const to = v === '__none' ? '' : v; const ids = [...S.tsel];
      guard(async () => { for (const id of ids) { const t = S.tasks.find(x => x.id === id); if (t.assignee !== to) await patch(id, { assignee: to }, `Assigned to ${to || 'nobody'}`); } S.tsel = new Set(); render(); }, `${ids.length} task(s) reassigned`); },
    autoTasks: el => guard(async () => { S.wf.autoTasks = el.checked; await saveWf(); const n = el.checked ? await T.autoSync() : 0; render(); if (n) toast(`${n} task(s) created for due returns`); }),
    dueStatus: el => {
      const d = el.dataset, to = el.value; if (!to) return;
      guard(async () => {
        let t = T.taskFor(d.cid, d.key, d.alt);
        if (to === 'Completed' && isPayTask(t || { filingKey: d.key }) && !t?.pay?.challan) { render(); return openPay(t?.id, { cid: d.cid, key: d.key, catId: catForKey(d.key), title: d.form, period: d.period, due: d.due }); }
        if (!t) { const id = await createTask({ clientId: d.cid, catId: catForKey(d.key), title: d.form, period: d.period, due: d.due, filingKey: d.key }); t = S.tasks.find(x => x.id === id); }
        await setStatus(t, to); render();
      }, `${to === 'Completed' ? 'Completed and marked filed' : 'Status: ' + to}`);
    },
    tf: el => { S.tf[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; render(); },
    tcheck: el => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task), sec = el.dataset.sec, i = +el.dataset.i;
      await tick(t, sec, i, el.checked, el.checked ? (t.dates?.[sec]?.[i] || todayISO()) : '');
    }),
    tdate: el => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task), sec = el.dataset.sec, i = +el.dataset.i;
      await tick(t, sec, i, !!el.value, el.value);
    }),
    tbank: el => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task), banks = (t.banks || []).map(b => ({ ...b })), j = +el.dataset.j;
      banks[j].on = el.value; await saveBanks(t, banks, +el.dataset.i, `${banks[j].name}: ${el.value ? 'done on ' + isoToDisp(el.value) : 'date cleared'}`);
    }),
    tdata: el => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task), st = el.value;
      const upd = { dataRecv: { status: st, on: st === 'Not received' ? '' : (t.dataRecv?.on || todayISO()) } };
      if (st === 'Received') upd.done = { ...(t.done || {}), docs: (t.list?.docs || []).map(() => true) };
      await patch(t.id, upd, `Data: ${st}`); render();
    }),
    tdataOn: el => guard(async () => {
      const t = S.tasks.find(x => x.id === S.task);
      await patch(t.id, { dataRecv: { status: dataSt(t) === 'Not received' && el.value ? 'Partly received' : dataSt(t), on: el.value } }, `Data received on ${isoToDisp(el.value) || '—'}`); render();
    }),
    deptAssignee: el => guard(async () => { S.wf.departments[+el.dataset.di].assignee = el.value; await saveWf(); }),
    genAll: el => document.querySelectorAll('[id^=gen_]').forEach(c => c.checked = el.checked),
  });

  /* ---------- search & drag-and-drop ---------- */
  document.addEventListener('input', e => {
    if (e.target.id === 'tq') { S.tf.q = e.target.value; const pos = e.target.selectionStart; render(); const s = $('#tq'); s.focus(); s.setSelectionRange(pos, pos); }
  });
  // header filter menus: search within values, select-all, close when clicking elsewhere
  document.addEventListener('input', e => {
    if (!e.target.dataset?.hmq) return;
    const q = e.target.value.toLowerCase();
    for (const l of e.target.closest('.hmenu').querySelectorAll('.hm-v')) l.style.display = l.textContent.toLowerCase().includes(q) ? '' : 'none';
  });
  document.addEventListener('change', e => {
    if (e.target.dataset?.hmall) for (const i of e.target.closest('.hmenu').querySelectorAll('.hm-v input')) if (i.closest('.hm-v').style.display !== 'none') i.checked = e.target.checked;
    else if (e.target.closest?.('.hm-v')) { const m = e.target.closest('.hmenu'); const a = m.querySelector('[data-hmall]'); if (a) a.checked = [...m.querySelectorAll('.hm-v input')].every(i => i.checked); }
  });
  document.addEventListener('click', e => { if (S.hf && !e.target.closest('.hmenu') && !e.target.closest('.hbtn')) { S.hf = null; render(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.hf) { S.hf = null; render(); } });
  addEventListener('scroll', e => { if (S.hf && !e.target.closest?.('.hmenu')) { S.hf = null; render(); } }, true);
  let dragId = null;
  document.addEventListener('dragstart', e => { const c = e.target.closest?.('[data-tid]'); if (c) { dragId = c.dataset.tid; e.dataTransfer.effectAllowed = 'move'; } });
  document.addEventListener('dragover', e => { const pd = e.target.closest?.('[data-planday]'); if (pd && dragId) { e.preventDefault(); pd.classList.add('over'); } });
  document.addEventListener('dragleave', e => { const pd = e.target.closest?.('[data-planday]'); if (pd) pd.classList.remove('over'); });
  document.addEventListener('drop', e => {
    const pd = e.target.closest?.('[data-planday]'); if (!pd || !dragId) return; e.preventDefault();
    const t = S.tasks.find(x => x.id === dragId), d = pd.dataset.planday; dragId = null;
    if (!t || t.planOn === d) return render();
    guard(async () => { await planTo(t, d); render(); }, `Planned for ${dayLbl(d)}`);
  });
  document.addEventListener('dragover', e => { const col = e.target.closest?.('.col'); if (col && dragId) { e.preventDefault(); col.classList.add('over'); } });
  document.addEventListener('dragleave', e => { const col = e.target.closest?.('.col'); if (col) col.classList.remove('over'); });
  document.addEventListener('drop', e => {
    const col = e.target.closest?.('.col'); if (!col || !dragId) return; e.preventDefault();
    const t = S.tasks.find(x => x.id === dragId), to = col.dataset.status; dragId = null;
    if (!t || t.status === to || !isAdmin()) return render();
    guard(async () => { await setStatus(t, to); render(); });
  });

  return T;
}
