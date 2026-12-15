const app = document.getElementById('app');
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const inr = n => '₹' + Number(n).toLocaleString('en-IN');
let token = sessionStorage.getItem('t');
const api = async (u, method = 'GET', body) => {
  const r = await fetch('/api' + u, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { sessionStorage.removeItem('t'); token = null; login(); throw new Error('Session expired'); }
  if (!r.ok) throw new Error(d.error || 'Request failed'); return d;
};
const table = (cols, rows) => el('div', { className: 'wrap' }, el('table', {}, el('tr', {}, ...cols.map(c => el('th', {}, c[0]))),
  ...rows.map(r => el('tr', {}, ...cols.map(c => { const v = c[1](r); return el('td', {}, v instanceof Node ? v : String(v ?? '')); })))));
const field = (n, ph, type = 'text') => el('input', { name: n, placeholder: ph, type, required: true });
const formOf = (fields, label, onSave) => {
  const f = el('form', { className: 'form' }, ...fields, el('button', { className: 'btn sm' }, label));
  f.onsubmit = async e => { e.preventDefault(); try { await onSave(Object.fromEntries(new FormData(f))); } catch (x) { alert(x.message); } }; return f;
};

function login() {
  const m = el('p', { className: 'msg err' });
  const f = el('form', { className: 'panel' }, el('h2', {}, 'Admin sign in'), field('email', 'Email', 'email'), field('password', 'Password', 'password'), el('button', { className: 'btn' }, 'Sign in'), m);
  f.onsubmit = async e => { e.preventDefault(); try {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(f))) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Login failed'); token = d.token; sessionStorage.setItem('t', token); shell('Overview');
  } catch (x) { m.textContent = x.message; } };
  app.replaceChildren(f);
}

const views = {
  async Overview() { const s = await api('/admin/stats'); const occ = s.rooms ? Math.round(100 * s.occupied / s.rooms) : 0;
    return el('div', { className: 'kpis' }, ...[['Confirmed bookings', s.confirmed], ['Revenue (captured)', inr(s.revenue)], ['Pending holds', s.pending],
      ['Needs refund', s.needsRefund], ['Occupancy today', occ + '%'], ['Active rooms', s.rooms]].map(([a, b]) => el('div', { className: 'kpi' }, el('b', {}, b), a))); },
  async Bookings() { const rows = await api('/admin/bookings');
    return table([['Ref', r => r.Ref], ['Guest', r => r.FullName], ['Contact', r => r.Email + ' · ' + r.Phone], ['Stay', r => r.CheckIn.slice(0, 10) + ' → ' + r.CheckOut.slice(0, 10)],
      ['Total', r => inr(r.Total)], ['Status', r => r.Status], ['', r => ['Pending', 'Confirmed'].includes(r.Status) ? el('button', { className: 'btn sm', onclick: async () => {
        if (confirm('Cancel ' + r.Ref + '? Refunds must be issued in Razorpay.')) { await api(`/admin/bookings/${r.Ref}/cancel`, 'POST'); show('Bookings'); } } }, 'Cancel') : '']], rows); },
  async Rooms() { const rows = await api('/admin/room-types');
    const add = formOf([field('slug', 'slug-like-this'), field('name', 'Name'), field('category', 'Category'), field('sizeSqFt', 'Sq ft', 'number'), field('bedConfig', 'Beds'),
      field('maxAdults', 'Max adults', 'number'), field('maxChildren', 'Max children', 'number'), field('baseRate', 'Base rate ₹', 'number'), el('input', { name: 'description', placeholder: 'Description' })],
      'Add room type', async d => { await api('/admin/room-types', 'POST', d); show('Rooms'); });
    return el('div', {}, add, table([['Name', r => r.Name], ['Category', r => r.Category], ['Rate', r => inr(r.BaseRate)], ['Units', r => r.Units], ['Active', r => r.IsActive ? 'Yes' : 'No'],
      ['', r => el('span', {}, el('button', { className: 'btn sm', onclick: async () => { const v = prompt('New base rate (₹)', r.BaseRate); if (v) {
          await api('/admin/room-types/' + r.RoomTypeId, 'PUT', { slug: r.Slug, name: r.Name, category: r.Category, description: r.Description || '', sizeSqFt: r.SizeSqFt, bedConfig: r.BedConfig,
            maxAdults: r.MaxAdults, maxChildren: r.MaxChildren, baseRate: v, isActive: !!r.IsActive }); show('Rooms'); } } }, 'Rate'), ' ',
        el('button', { className: 'btn sm', onclick: async () => { const n = prompt('New room number'); if (n) { await api(`/admin/room-types/${r.RoomTypeId}/units`, 'POST', { roomNumber: n }); show('Rooms'); } } }, '+ Unit'))]], rows)); },
  async Coupons() { const rows = await api('/admin/coupons');
    const add = formOf([field('code', 'CODE'), field('percentOff', '% off', 'number'), field('validFrom', 'From', 'date'), field('validTo', 'To', 'date')], 'Add coupon',
      async d => { await api('/admin/coupons', 'POST', d); show('Coupons'); });
    return el('div', {}, add, table([['Code', r => r.Code], ['% off', r => r.PercentOff], ['Valid', r => r.ValidFrom.slice(0, 10) + ' → ' + r.ValidTo.slice(0, 10)], ['Used', r => r.UsedCount],
      ['', r => el('button', { className: 'btn sm', onclick: async () => { await api(`/admin/coupons/${r.CouponId}/toggle`, 'POST'); show('Coupons'); } }, r.IsActive ? 'Disable' : 'Enable')]], rows)); },
  async Events() { const rows = await api('/admin/events');
    return table([['Ref', r => r.Ref], ['Type', r => r.EventType], ['Date', r => r.EventDate.slice(0, 10)], ['Venue', r => r.Venue || 'Any'], ['Guests', r => r.Guests],
      ['Contact', r => r.Name + ' · ' + r.Phone + ' · ' + r.Email], ['Status', r => r.Status], ['', r => el('span', {}, ...['Confirmed', 'Declined'].map(s => el('button', { className: 'btn sm', onclick: async () => {
        try { await api(`/admin/events/${r.Ref}/status`, 'POST', { status: s }); show('Events'); } catch (e) { alert(e.message); } } }, s.replace('ed', ''))))]], rows); },
  async Messages() { return table([['Date', r => r.CreatedAt.slice(0, 10)], ['From', r => r.Name + ' <' + r.Email + '>'], ['Message', r => r.Message]], await api('/admin/messages')); },
};
const body = el('div');
async function show(name) { body.replaceChildren('Loading…'); document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.textContent === name));
  try { body.replaceChildren(await views[name]()); } catch (e) { body.replaceChildren(el('p', { className: 'err' }, e.message)); } }
function shell(first) { app.replaceChildren(el('h2', {}, 'Rajmahal Admin'), el('div', { className: 'tabs' }, ...Object.keys(views).map(n => el('button', { onclick: () => show(n) }, n)),
  el('button', { onclick: () => { sessionStorage.clear(); location.reload(); } }, 'Sign out')), body); show(first); }
token ? shell('Overview') : login();
