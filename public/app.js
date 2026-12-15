const $ = s => document.querySelector(s);
const inr = n => '₹' + Number(n).toLocaleString('en-IN');
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const toast = m => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; setTimeout(() => t.style.display = 'none', 4500); };
const api = async (u, body) => {
  const r = await fetch('/api' + u, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d;
};
let rooms = [], stay = null;
const FALLBACK = { 'deluxe-courtyard': 'courtyard', 'royal-jharokha-suite': 'suite', 'private-villa': 'villa' };
const SCENE = { jaali: 'courtyard', pool: 'spa' };
const photo = (key, scene, alt) => { const w = el('div', { className: 'pic' }), bg = el('div', { className: 'bg' }), i = el('img', { src: `/img/${key}.jpg`, alt, loading: 'lazy' });
  const sync = () => bg.style.backgroundImage = `url("${i.currentSrc || i.src}")`;
  i.addEventListener('load', sync); i.addEventListener('error', () => { if (!i.dataset.f) { i.dataset.f = 1; i.src = `/img/${scene}.svg`; } });
  w.append(bg, i); return w; };
document.querySelectorAll('[data-img]').forEach(n => n.prepend(photo(n.dataset.img, SCENE[n.dataset.img] || n.dataset.img, '')));

const today = new Date().toISOString().slice(0, 10);
document.querySelectorAll('[name=checkIn],[name=checkOut]').forEach(i => i.min = today);

api('/rooms').then(r => { rooms = r; const g = $('#roomGrid'); if (!g) return; g.replaceChildren(...r.map(x => el('article', { className: 'card' },
  photo(x.Slug, FALLBACK[x.Slug] || 'courtyard', x.Name), el('div', { className: 'cb' }, el('p', { className: 'eyebrow' }, x.Category), el('h3', {}, x.Name), el('p', {}, x.Description),
  el('p', {}, `${x.SizeSqFt} sq ft · ${x.BedConfig} · up to ${x.MaxAdults} adults`),
  el('p', { className: 'price' }, 'from ' + inr(x.BaseRate) + ' / night'),
  el('a', { className: 'btn sm', href: '/room.html?slug=' + x.Slug }, 'View details')))));
}).catch(() => { const g = $('#roomGrid'); if (g) g.textContent = 'Rooms are temporarily unavailable.'; });

$('#search')?.addEventListener('submit', async e => {
  e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
  stay = { checkIn: f.checkIn, checkOut: f.checkOut, rooms: +f.rooms, adults: +f.adults, children: +f.children };
  const p = $('#bookPanel'); p.textContent = 'Searching…'; location.hash = '#book';
  try {
    const res = await api('/availability', { checkIn: stay.checkIn, checkOut: stay.checkOut, rooms: stay.rooms });
    if (!res.length) { const h = await api('/health').catch(() => null);
      return p.replaceChildren(el('p', {}, h && !h.rooms ? 'No room units exist in the database yet. Run db/migration_events.sql in SSMS (it repairs this), or add units in Admin > Rooms.' : 'No rooms available for those dates. Please try other dates.')); }
    p.replaceChildren(el('div', { className: 'grid' }, ...res.map(a => {
      const r = rooms.find(x => x.RoomTypeId === a.roomTypeId); if (!r) return '';
      return el('article', { className: 'card' }, el('h3', {}, r.Name), el('p', {}, `${a.available} available · ${a.price.nightly.length} night(s)`),
        el('p', { className: 'price' }, inr(a.price.total) + ' incl. tax'), el('button', { className: 'btn sm', onclick: () => guestForm(r, a) }, 'Select'));
    })));
  } catch (err) { p.replaceChildren(el('p', { className: 'err' }, err.message)); }
});

function guestForm(room, a) {
  const f = el('form', { className: 'panel' }, el('h3', {}, room.Name),
    el('input', { name: 'fullName', placeholder: 'Full name', required: true, maxLength: 120 }),
    el('input', { name: 'email', type: 'email', placeholder: 'Email', required: true }),
    el('input', { name: 'phone', placeholder: 'Phone (+91…)', required: true }),
    el('input', { name: 'couponCode', placeholder: 'Promo code (optional)', maxLength: 30 }),
    el('textarea', { name: 'specialRequests', placeholder: 'Special requests', maxLength: 1000 }),
    el('button', { className: 'btn' }, 'Confirm & Pay'), el('p', { className: 'msg', role: 'status' }));
  $('#bookPanel').replaceChildren(f); f.scrollIntoView({ behavior: 'smooth' });
  f.addEventListener('submit', async e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(f)); const m = f.lastChild; m.textContent = 'Reserving…';
    try {
      const b = await api('/bookings', { ...stay, roomTypeId: room.RoomTypeId, couponCode: d.couponCode || undefined,
        specialRequests: d.specialRequests || undefined, guest: { fullName: d.fullName, email: d.email, phone: d.phone } });
      const o = await api('/payments/order', { ref: b.ref });
      await pay(b, o, d, room);
    } catch (err) { m.className = 'msg err'; m.textContent = err.message; }
  });
}

const loadRzp = () => window.Razorpay ? Promise.resolve() : new Promise((ok, no) => {
  document.head.append(el('script', { src: 'https://checkout.razorpay.com/v1/checkout.js', onload: ok, onerror: () => no(new Error('Could not load payment window')) })); });

async function pay(b, o, d, room) {
  await loadRzp();
  new Razorpay({ key: o.keyId, amount: o.amount, currency: 'INR', order_id: o.orderId, name: 'Rajmahal Heritage Resort',
    description: room.Name, prefill: { name: d.fullName, email: d.email, contact: d.phone },
    handler: async r => {
      try { const v = await api('/payments/verify', r);
        $('#bookPanel').replaceChildren(el('div', { className: 'panel' }, el('h3', {}, v.status === 'Confirmed' ? 'Reservation confirmed' : 'Payment received'),
          el('p', {}, v.status === 'Confirmed' ? `Your booking reference is ${b.ref}. Please keep it for check-in.` :
            `Payment received, but the rooms were released before payment cleared. Our team will refund you or rebook you. Reference ${b.ref}.`)));
      } catch (err) { toast(err.message); }
    }, theme: { color: '#641E2B' } }).open();
}

const form = (id, path, msgId, ok) => $(id)?.addEventListener('submit', async e => {
  e.preventDefault(); const m = $(msgId);
  try { await api(path, Object.fromEntries(new FormData(e.target))); m.className = 'msg ok'; m.textContent = ok; e.target.reset(); }
  catch (err) { m.className = 'msg err'; m.textContent = err.message; }
});
form('#contactForm', '/contact', '#contactMsg', 'Thank you. We will reply shortly.');
form('#newsForm', '/newsletter', '#newsMsg', 'Subscribed.');

const io = new IntersectionObserver(es => es.forEach(x => x.isIntersecting && x.target.classList.add('in')), { threshold: .12 });
document.querySelectorAll('.reveal').forEach(n => io.observe(n));

const GAL = [['royal-jharokha-suite', 'Lake-view suite', 'Rooms'], ['pool', 'Courtyard pool', 'Pool'], ['jaali', 'Jaali corridor', 'Architecture'], ['deluxe-courtyard', 'Deluxe room', 'Rooms'],
  ['courtyard', 'Carved sandstone entrance', 'Architecture'], ['garden-balcony-room', 'Garden balcony room', 'Rooms'], ['heritage-fresco-room', 'Heritage fresco room', 'Rooms'], ['royal-arch-suite', 'Royal arch suite', 'Rooms'], ['terrace-plunge-suite', 'Terrace plunge suite', 'Rooms'], ['poolside-dining', 'Poolside dining', 'Dining'], ['rooftop-palace', 'Palace rooftop', 'Dining'], ['rooftop-lounge', 'Sky lounge', 'Dining'], ['dining', 'Restaurant', 'Dining'], ['open-terrace', 'Open terrace', 'Dining'], ['wedding', 'Wedding mandap', 'Events'], ['birthday-anniversary', 'Birthday and anniversary setup', 'Events'], ['dj-night', 'DJ night', 'Events'], ['spa', 'Treatment room', 'Spa'], ['spa-couples', 'Couples spa', 'Spa'], ['private-villa', 'Villa suite', 'Rooms'], ['desert-camp-tent', 'Desert camp tent', 'Rooms']];
if ($('#gal')) {
  GAL.forEach(([k, alt, c]) => { const b = el('button', { className: 'gi', ariaLabel: 'View ' + alt }, el('img', { src: `/img/${k}.jpg`, alt, loading: 'lazy' })); b.dataset.c = c;
    b.onclick = () => { $('#lbImg').src = `/img/${k}.jpg`; $('#lbImg').alt = alt; $('#lb').showModal(); }; $('#gal').append(b); });
  document.querySelectorAll('.chips button').forEach(ch => ch.onclick = () => { document.querySelectorAll('.chips button').forEach(x => x.classList.toggle('on', x === ch));
    document.querySelectorAll('.gi').forEach(g => g.hidden = ch.dataset.f !== 'All' && g.dataset.c !== ch.dataset.f); });
}
$('#lb')?.addEventListener('click', () => $('#lb').close());

// ---- Visual flourishes ----
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mandala = () => { let s = '<svg viewBox="-100 -100 200 200" fill="none" stroke="#C6A15B" stroke-width=".5">';
  for (const r of [95, 80, 62, 42]) s += `<circle r="${r}" stroke-dasharray="${r % 3 ? 2 : 5} 3"/>`;
  for (let i = 0; i < 24; i++) s += `<g transform="rotate(${i * 15})"><path d="M0-42Q9-62 0-80Q-9-62 0-42Z"/><path d="M0-80Q6-88 0-97Q-6-88 0-80Z"/><circle cy="-20" r="2"/></g>`;
  return s + '</svg>'; };
document.querySelectorAll('.mandala').forEach(n => n.innerHTML = mandala());
const mq = $('.marquee div'); if (mq) mq.innerHTML = mq.innerHTML.repeat(4);
document.querySelectorAll('h2').forEach(h => h.replaceChildren(...h.textContent.split(' ').map((w, i) => {
  const o = el('span', { className: 'w' }, el('span', {}, w + '\u00a0')); o.firstChild.style.setProperty('--i', i); return o; })));
setTimeout(() => $('#gates')?.remove(), 2600);
addEventListener('scroll', () => $('#prog').style.width = (100 * scrollY / (document.documentElement.scrollHeight - innerHeight)) + '%', { passive: true });
if (!reduce && matchMedia('(pointer:fine)').matches) {
  const c = $('#cur'); c.style.display = 'block';
  document.addEventListener('mousemove', e => {
    c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; c.classList.toggle('big', !!e.target.closest('a,button,.gi,.card'));
    const k = e.target.closest('.card');
    document.querySelectorAll('.card.t').forEach(x => { if (x !== k) { x.classList.remove('t'); x.style.transform = ''; } });
    if (k) { const r = k.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      k.classList.add('t'); k.style.transform = `perspective(900px) rotateY(${x * 10}deg) rotateX(${-y * 8}deg) translateY(-6px)`; }
  });
}
{ const cv = $('#dust'); if (cv && !reduce) { const g = cv.getContext('2d'); let W, H, on = true; const P = [];
  const fit = () => { W = cv.width = cv.offsetWidth; H = cv.height = cv.offsetHeight; }; fit(); addEventListener('resize', fit);
  for (let i = 0; i < 46; i++) P.push({ x: Math.random(), y: Math.random(), r: Math.random() * 2 + .6, v: Math.random() * .0004 + .0001, p: Math.random() * 6 });
  new IntersectionObserver(e => on = e[0].isIntersecting).observe(cv);
  (function f(t) { if (on) { g.clearRect(0, 0, W, H); for (const p of P) { p.y -= p.v * 16; if (p.y < 0) p.y = 1;
    g.globalAlpha = .35 + .35 * Math.sin(t / 700 + p.p); g.fillStyle = '#F2C879'; g.beginPath(); g.arc(p.x * W + Math.sin(t / 1500 + p.p) * 14, p.y * H, p.r, 0, 7); g.fill(); } } requestAnimationFrame(f); })(0); } }

// ---- Room detail page ----
if ($('#roomDetail')) api('/rooms').then(list => {
  const r = list.find(x => x.Slug === new URLSearchParams(location.search).get('slug')) || list[0];
  if (!r) return $('#roomDetail').textContent = 'Room not found.';
  document.title = r.Name + ' | Rajmahal Heritage Resort (Sample)';
  $('#roomDetail').replaceChildren(el('div', { className: 'split rd' }, photo(r.Slug, FALLBACK[r.Slug] || 'courtyard', r.Name),
    el('div', {}, el('p', { className: 'eyebrow' }, r.Category), el('h1', {}, r.Name), el('p', {}, r.Description),
      el('ul', { className: 'specs' }, ...[`${r.SizeSqFt} sq ft`, r.BedConfig, `Up to ${r.MaxAdults} adults, ${r.MaxChildren} children`].map(t => el('li', {}, t))),
      el('p', { className: 'price' }, 'from ' + inr(r.BaseRate) + ' / night'), el('a', { className: 'btn', href: '/book.html' }, 'Check availability'))));
  loadExtras(r.Slug); $('#similar').replaceChildren(...list.filter(x => x !== r).map(x => el('article', { className: 'card' }, photo(x.Slug, FALLBACK[x.Slug] || 'courtyard', x.Name),
    el('h3', {}, x.Name), el('p', { className: 'price' }, 'from ' + inr(x.BaseRate)), el('a', { className: 'btn sm', href: '/room.html?slug=' + x.Slug }, 'View details'))));
}).catch(() => $('#roomDetail').textContent = 'Room details are temporarily unavailable.');

function loadExtras(slug) {
  api('/rooms/' + slug).then(d => { const a = $('#amen'); if (a && d.amenities.length) a.replaceChildren(...d.amenities.map(t => el('li', {}, t))); }).catch(() => {});
  const box = $('#cal'); if (!box) return; const now = new Date(); let y = now.getFullYear(), mo = now.getMonth(); const y0 = y, m0 = mo;
  const draw = async () => {
    let days = []; try { days = (await api(`/rooms/${slug}/calendar?month=${y}-${String(mo + 1).padStart(2, '0')}`)).days; } catch {}
    const label = new Date(y, mo, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' }), lead = new Date(y, mo, 1).getDay(), today = now.toISOString().slice(0, 10);
    box.replaceChildren(el('div', { className: 'cal-head' }, el('button', { className: 'btn sm', disabled: y === y0 && mo === m0, onclick: () => { mo--; if (mo < 0) { mo = 11; y--; } draw(); } }, '‹'),
      el('b', {}, label), el('button', { className: 'btn sm', onclick: () => { mo++; if (mo > 11) { mo = 0; y++; } draw(); } }, '›')),
      el('div', { className: 'cal-grid' }, ...['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => el('i', {}, d)), ...Array(lead).fill(0).map(() => el('span')),
        ...days.map(d => el('span', { className: 'day ' + (d.date < today ? 'past' : d.free ? 'ok' : 'full'), title: d.free ? d.free + ' available' : 'Sold out' }, String(+d.date.slice(8))))));
  }; draw();
}
const evf = $('#evForm');
if (evf) {
  const load = async () => { if (!evf.eventDate.value) return; try { const v = await api('/events/availability', { eventDate: evf.eventDate.value });
    evf.venueId.replaceChildren(el('option', { value: '' }, 'Any suitable venue'), ...v.map(x => el('option', { value: x.VenueId, disabled: !x.Available }, `${x.Name} (up to ${x.Capacity} guests) ${x.Available ? '- available' : '- booked'}`)));
  } catch (e) { toast(e.message); } };
  evf.eventDate.min = today; evf.eventDate.addEventListener('change', load);
  evf.addEventListener('submit', async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(evf)); if (!d.venueId) delete d.venueId; const m = $('#evMsg');
    try { const r = await api('/events', d); m.className = 'msg ok'; m.textContent = `Thank you! Your reference is ${r.ref}. Our events team will confirm shortly.`; evf.reset(); }
    catch (err) { m.className = 'msg err'; m.textContent = err.message; } });
}

const burger = document.querySelector('.burger'), navEl = document.querySelector('header nav');
if (burger && navEl) {
  const set = o => { burger.setAttribute('aria-expanded', o); navEl.classList.toggle('open', o); };
  burger.addEventListener('click', () => set(burger.getAttribute('aria-expanded') !== 'true'));
  navEl.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
  matchMedia('(min-width:1081px)').addEventListener('change', e => { if (e.matches) set(false); });
}
