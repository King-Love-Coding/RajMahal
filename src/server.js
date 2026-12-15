import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Razorpay from 'razorpay';
import { z } from 'zod';
import { getPool, sql } from './db.js';
import { availability, createBooking, confirmPayment } from './booking.js';

const app = express();
const rzp = () => new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const wrap = fn => (req, res, next) => fn(req, res).catch(next);

app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
  styleSrc: ["'self'", 'https://fonts.googleapis.com'], fontSrc: ['https://fonts.gstatic.com'],
  frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com'],
  connectSrc: ["'self'", 'https://lumberjack.razorpay.com'], imgSrc: ["'self'", 'data:'] } } }));
app.use(cors({ origin: process.env.CLIENT_ORIGIN }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 120 }));

// Webhook needs the RAW body for signature verification, so it is mounted before express.json().
app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), wrap(async (req, res) => {
  const sig = req.get('x-razorpay-signature') ?? '';
  const expected = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(req.body).digest('hex');
  if (!safeEq(sig, expected)) return res.status(400).json({ error: 'Bad signature' });
  const evt = JSON.parse(req.body.toString());
  if (evt.event === 'payment.captured') {
    const p = evt.payload.payment.entity;
    await confirmPayment(await getPool(), p.order_id, p.id);
  }
  res.json({ ok: true });
}));
app.use(express.json({ limit: '50kb' }));

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const stay = z.object({ checkIn: dateStr, checkOut: dateStr, rooms: z.number().int().min(1).max(5) })
  .refine(v => v.checkOut > v.checkIn && v.checkIn >= new Date().toISOString().slice(0, 10), 'Invalid dates');

app.get('/api/rooms', wrap(async (_req, res) => {
  const db = await getPool();
  res.json((await db.request().query(`SELECT RoomTypeId,Slug,Name,Category,Description,SizeSqFt,BedConfig,MaxAdults,MaxChildren,BaseRate
    FROM RoomTypes WHERE IsActive=1`)).recordset);
}));

app.post('/api/availability', wrap(async (req, res) => {
  res.json(await availability(await getPool(), stay.parse(req.body)));
}));

const bookingSchema = stay.and(z.object({
  roomTypeId: z.number().int(), adults: z.number().int().min(1), children: z.number().int().min(0).default(0),
  couponCode: z.string().max(30).optional(), specialRequests: z.string().max(1000).optional(),
  guest: z.object({ fullName: z.string().min(2).max(120), email: z.string().email(), phone: z.string().regex(/^[+\d][\d\s-]{7,18}$/) }),
}));
app.post('/api/bookings', wrap(async (req, res) => {
  res.status(201).json(await createBooking(await getPool(), bookingSchema.parse(req.body)));
}));

app.post('/api/payments/order', wrap(async (req, res) => {
  const { ref } = z.object({ ref: z.string().max(20) }).parse(req.body);
  const db = await getPool();
  const b = (await db.request().input('r', sql.NVarChar, ref).query(
    `SELECT BookingId,Total FROM Bookings WHERE Ref=@r AND Status='Pending' AND HoldExpiresAt>SYSUTCDATETIME()`)).recordset[0];
  if (!b) return res.status(409).json({ error: 'Booking hold expired or not found' });
  const order = await rzp().orders.create({ amount: Math.round(b.Total * 100), currency: 'INR', receipt: ref });
  await db.request().input('b', sql.Int, b.BookingId).input('o', sql.NVarChar, order.id).input('a', sql.Decimal(12, 2), b.Total)
    .query('INSERT Payments(BookingId,ProviderOrderId,Amount) VALUES(@b,@o,@a)');
  res.json({ orderId: order.id, amount: order.amount, keyId: process.env.RAZORPAY_KEY_ID });
}));

app.post('/api/payments/verify', wrap(async (req, res) => {
  const v = z.object({ razorpay_order_id: z.string(), razorpay_payment_id: z.string(), razorpay_signature: z.string() }).parse(req.body);
  const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${v.razorpay_order_id}|${v.razorpay_payment_id}`).digest('hex');
  if (!safeEq(v.razorpay_signature, expected)) return res.status(400).json({ error: 'Payment verification failed' });
  res.json(await confirmPayment(await getPool(), v.razorpay_order_id, v.razorpay_payment_id));
}));

// ---- Admin ----
app.post('/api/auth/login', rateLimit({ windowMs: 15 * 60_000, limit: 10 }), wrap(async (req, res) => {
  const { email, password } = z.object({ email: z.string().email(), password: z.string().min(8) }).parse(req.body);
  const u = (await (await getPool()).request().input('e', sql.NVarChar, email).query(
    `SELECT u.UserId,u.PasswordHash,r.Name Role FROM Users u JOIN Roles r ON r.RoleId=u.RoleId WHERE u.Email=@e AND u.IsActive=1`)).recordset[0];
  const ok = await bcrypt.compare(password, u?.PasswordHash ?? '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi');
  if (!u || !ok) return res.status(401).json({ error: 'Invalid credentials' });
  res.json({ token: jwt.sign({ sub: u.UserId, role: u.Role }, process.env.JWT_SECRET, { expiresIn: '8h' }) });
}));
const requireRole = (...roles) => (req, res, next) => {
  try { const p = jwt.verify((req.get('authorization') ?? '').replace('Bearer ', ''), process.env.JWT_SECRET);
    if (!roles.includes(p.role)) return res.status(403).json({ error: 'Forbidden' }); req.user = p; next();
  } catch { res.status(401).json({ error: 'Unauthorized' }); }
};
app.get('/api/admin/bookings', requireRole('Admin', 'Staff'), wrap(async (req, res) => {
  const s = z.string().optional().parse(req.query.status);
  const r = (await getPool()).request(); if (s) r.input('s', sql.NVarChar, s);
  res.json((await r.query(`SELECT TOP 200 b.Ref,b.Status,b.CheckIn,b.CheckOut,b.Total,g.FullName,g.Email,g.Phone
    FROM Bookings b JOIN Guests g ON g.GuestId=b.GuestId ${s ? 'WHERE b.Status=@s' : ''} ORDER BY b.CreatedAt DESC`)).recordset);
}));
app.post('/api/admin/bookings/:ref/cancel', requireRole('Admin'), wrap(async (req, res) => {
  const db = await getPool();
  const r = await db.request().input('r', sql.NVarChar, req.params.ref)
    .query(`UPDATE Bookings SET Status='Cancelled' WHERE Ref=@r AND Status IN('Pending','Confirmed')`);
  await db.request().input('u', sql.Int, req.user.sub).input('d', sql.NVarChar, req.params.ref)
    .query(`INSERT AuditLogs(UserId,Action,Detail) VALUES(@u,'booking.cancel',@d)`);
  res.json({ cancelled: r.rowsAffected[0] === 1 }); // refunds must be issued via Razorpay dashboard/API
}));

app.post('/api/contact', wrap(async (req, res) => {
  const v = z.object({ name: z.string().min(1).max(120), email: z.string().email(), message: z.string().min(1).max(2000) }).parse(req.body);
  await (await getPool()).request().input('n', sql.NVarChar, v.name).input('e', sql.NVarChar, v.email).input('m', sql.NVarChar, v.message)
    .query('INSERT ContactMessages(Name,Email,Message) VALUES(@n,@e,@m)');
  res.status(201).json({ ok: true });
}));
app.post('/api/newsletter', wrap(async (req, res) => {
  const { email } = z.object({ email: z.string().email() }).parse(req.body);
  await (await getPool()).request().input('e', sql.NVarChar, email)
    .query('IF NOT EXISTS(SELECT 1 FROM NewsletterSubscribers WHERE Email=@e) INSERT NewsletterSubscribers(Email) VALUES(@e)');
  res.status(201).json({ ok: true });
}));
// ---- Admin: dashboard, room types, coupons, messages ----
const admin = requireRole('Admin');
const audit = (u, a, d) => getPool().then(db => db.request().input('u', sql.Int, u).input('a', sql.NVarChar, a).input('d', sql.NVarChar, String(d).slice(0, 900))
  .query('INSERT AuditLogs(UserId,Action,Detail) VALUES(@u,@a,@d)'));
app.get('/api/admin/stats', requireRole('Admin', 'Staff'), wrap(async (_q, res) => {
  const db = await getPool();
  res.json((await db.request().query(`SELECT
   (SELECT COUNT(*) FROM Bookings WHERE Status='Confirmed') confirmed,
   (SELECT COUNT(*) FROM Bookings WHERE Status='Pending' AND HoldExpiresAt>SYSUTCDATETIME()) pending,
   (SELECT COUNT(*) FROM Bookings WHERE Status='NeedsRefund') needsRefund,
   (SELECT ISNULL(SUM(Amount),0) FROM Payments WHERE Status='Captured') revenue,
   (SELECT COUNT(*) FROM Rooms WHERE IsActive=1) rooms,
   (SELECT COUNT(DISTINCT br.RoomId) FROM BookingRooms br JOIN Bookings b ON b.BookingId=br.BookingId
     WHERE b.Status='Confirmed' AND CAST(SYSUTCDATETIME() AS DATE) >= br.CheckIn AND CAST(SYSUTCDATETIME() AS DATE) < br.CheckOut) occupied`)).recordset[0]);
}));
const rtSchema = z.object({ slug: z.string().regex(/^[a-z0-9-]{3,80}$/), name: z.string().min(2).max(120), category: z.string().min(2).max(40),
  description: z.string().max(4000).default(''), sizeSqFt: z.coerce.number().int().min(50).max(20000), bedConfig: z.string().max(80),
  maxAdults: z.coerce.number().int().min(1).max(12), maxChildren: z.coerce.number().int().min(0).max(8), baseRate: z.coerce.number().positive().max(1e7),
  isActive: z.coerce.boolean().default(true) });
const bindRt = (r, v) => r.input('s', sql.NVarChar, v.slug).input('n', sql.NVarChar, v.name).input('c', sql.NVarChar, v.category)
  .input('d', sql.NVarChar, v.description).input('z', sql.Int, v.sizeSqFt).input('b', sql.NVarChar, v.bedConfig)
  .input('a', sql.Int, v.maxAdults).input('k', sql.Int, v.maxChildren).input('r', sql.Decimal(10, 2), v.baseRate).input('x', sql.Bit, v.isActive);
app.get('/api/admin/room-types', admin, wrap(async (_q, res) => res.json((await (await getPool()).request().query(
  `SELECT t.*, (SELECT COUNT(*) FROM Rooms WHERE RoomTypeId=t.RoomTypeId AND IsActive=1) Units FROM RoomTypes t ORDER BY RoomTypeId`)).recordset)));
app.post('/api/admin/room-types', admin, wrap(async (req, res) => {
  const v = rtSchema.parse(req.body);
  const r = await bindRt((await getPool()).request(), v).query(`INSERT RoomTypes(Slug,Name,Category,Description,SizeSqFt,BedConfig,MaxAdults,MaxChildren,BaseRate,IsActive)
    OUTPUT inserted.RoomTypeId VALUES(@s,@n,@c,@d,@z,@b,@a,@k,@r,@x)`);
  await audit(req.user.sub, 'roomtype.create', v.slug); res.status(201).json(r.recordset[0]);
}));
app.put('/api/admin/room-types/:id', admin, wrap(async (req, res) => {
  const v = rtSchema.parse(req.body);
  await bindRt((await getPool()).request().input('id', sql.Int, +req.params.id), v).query(`UPDATE RoomTypes SET Slug=@s,Name=@n,Category=@c,Description=@d,
    SizeSqFt=@z,BedConfig=@b,MaxAdults=@a,MaxChildren=@k,BaseRate=@r,IsActive=@x WHERE RoomTypeId=@id`);
  await audit(req.user.sub, 'roomtype.update', req.params.id); res.json({ ok: true });
}));
app.post('/api/admin/room-types/:id/units', admin, wrap(async (req, res) => {
  const { roomNumber } = z.object({ roomNumber: z.string().min(1).max(10) }).parse(req.body);
  await (await getPool()).request().input('t', sql.Int, +req.params.id).input('n', sql.NVarChar, roomNumber)
    .query('INSERT Rooms(RoomTypeId,RoomNumber) VALUES(@t,@n)');
  await audit(req.user.sub, 'room.create', roomNumber); res.status(201).json({ ok: true });
}));
app.get('/api/admin/coupons', admin, wrap(async (_q, res) => res.json((await (await getPool()).request().query('SELECT * FROM Coupons ORDER BY CouponId DESC')).recordset)));
app.post('/api/admin/coupons', admin, wrap(async (req, res) => {
  const v = z.object({ code: z.string().regex(/^[A-Za-z0-9]{3,30}$/), percentOff: z.coerce.number().min(1).max(90), validFrom: dateStr, validTo: dateStr,
    maxUses: z.coerce.number().int().positive().optional() }).parse(req.body);
  await (await getPool()).request().input('c', sql.NVarChar, v.code.toUpperCase()).input('p', sql.Decimal(5, 2), v.percentOff)
    .input('f', sql.Date, v.validFrom).input('t', sql.Date, v.validTo).input('m', sql.Int, v.maxUses ?? null)
    .query('INSERT Coupons(Code,PercentOff,ValidFrom,ValidTo,MaxUses) VALUES(@c,@p,@f,@t,@m)');
  await audit(req.user.sub, 'coupon.create', v.code); res.status(201).json({ ok: true });
}));
app.post('/api/admin/coupons/:id/toggle', admin, wrap(async (req, res) => {
  await (await getPool()).request().input('id', sql.Int, +req.params.id).query('UPDATE Coupons SET IsActive=1-IsActive WHERE CouponId=@id');
  res.json({ ok: true });
}));
app.get('/api/admin/messages', admin, wrap(async (_q, res) => res.json((await (await getPool()).request().query(
  'SELECT TOP 100 Name,Email,Message,CreatedAt FROM ContactMessages ORDER BY CreatedAt DESC')).recordset)));

// Release lapsed unpaid holds (availability already ignores them; this keeps statuses accurate).
setInterval(async () => { try { await (await getPool()).request().query(
  `UPDATE Bookings SET Status='Expired' WHERE Status='Pending' AND HoldExpiresAt<SYSUTCDATETIME()`); } catch (e) { console.error(e.message); } }, 60_000);

// ---- Room detail, calendar, health, events ----
app.get('/api/health', wrap(async (_q, res) => res.json((await (await getPool()).request().query(
  `SELECT (SELECT COUNT(*) FROM RoomTypes WHERE IsActive=1) roomTypes,(SELECT COUNT(*) FROM Rooms WHERE IsActive=1) rooms`)).recordset[0])));
app.get('/api/rooms/:slug', wrap(async (req, res) => {
  const db = await getPool();
  const r = (await db.request().input('s', sql.NVarChar, req.params.slug).query('SELECT * FROM RoomTypes WHERE Slug=@s AND IsActive=1')).recordset[0];
  if (!r) return res.status(404).json({ error: 'Room not found' });
  const am = (await db.request().input('id', sql.Int, r.RoomTypeId).query(
    'SELECT a.Name FROM RoomTypeAmenities x JOIN Amenities a ON a.AmenityId=x.AmenityId WHERE x.RoomTypeId=@id ORDER BY a.Name')).recordset.map(x => x.Name);
  res.json({ ...r, amenities: am });
}));
app.get('/api/rooms/:slug/calendar', wrap(async (req, res) => {
  const { month } = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.query);
  const db = await getPool();
  const t = (await db.request().input('s', sql.NVarChar, req.params.slug).query(`SELECT t.RoomTypeId,
    (SELECT COUNT(*) FROM Rooms WHERE RoomTypeId=t.RoomTypeId AND IsActive=1) Units FROM RoomTypes t WHERE Slug=@s AND IsActive=1`)).recordset[0];
  if (!t) return res.status(404).json({ error: 'Room not found' });
  const start = `${month}-01`, end = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 1)).toISOString().slice(0, 10);
  const rows = (await db.request().input('t', sql.Int, t.RoomTypeId).input('a', sql.Date, start).input('b', sql.Date, end).query(
    `SELECT br.CheckIn,br.CheckOut FROM BookingRooms br JOIN Bookings b ON b.BookingId=br.BookingId JOIN Rooms r ON r.RoomId=br.RoomId
     WHERE r.RoomTypeId=@t AND br.CheckIn<@b AND br.CheckOut>@a AND (b.Status='Confirmed' OR (b.Status='Pending' AND b.HoldExpiresAt>SYSUTCDATETIME()))`)).recordset;
  const days = [];
  for (let d = new Date(start); d < new Date(end); d = new Date(+d + 864e5))
    days.push({ date: d.toISOString().slice(0, 10), free: Math.max(0, t.Units - rows.filter(r => r.CheckIn <= d && r.CheckOut > d).length) });
  res.json({ units: t.Units, days });
}));
const evSchema = z.object({ eventType: z.enum(['Wedding', 'Birthday Party', 'Anniversary', 'DJ Night', 'Corporate Event', 'Table Reservation']),
  venueId: z.coerce.number().int().optional(), eventDate: dateStr, guests: z.coerce.number().int().min(1).max(2000),
  name: z.string().min(2).max(120), email: z.string().email(), phone: z.string().regex(/^[+\d][\d\s-]{7,18}$/), notes: z.string().max(1500).optional() });
app.post('/api/events/availability', wrap(async (req, res) => {
  const { eventDate } = z.object({ eventDate: dateStr }).parse(req.body);
  res.json((await (await getPool()).request().input('d', sql.Date, eventDate).query(`SELECT v.VenueId,v.Name,v.Capacity,
    CASE WHEN EXISTS(SELECT 1 FROM EventRequests e WHERE e.VenueId=v.VenueId AND e.EventDate=@d AND e.Status='Confirmed') THEN 0 ELSE 1 END Available
    FROM Venues v WHERE v.IsActive=1 ORDER BY v.Capacity`)).recordset);
}));
app.post('/api/events', rateLimit({ windowMs: 3600_000, limit: 10 }), wrap(async (req, res) => {
  const v = evSchema.parse(req.body); const db = await getPool();
  if (v.venueId) {
    const c = (await db.request().input('v', sql.Int, v.venueId).input('d', sql.Date, v.eventDate).query(
      `SELECT COUNT(*) n FROM EventRequests WHERE VenueId=@v AND EventDate=@d AND Status='Confirmed'`)).recordset[0].n;
    if (c) return res.status(409).json({ error: 'That venue is already booked on this date. Please choose another date or venue.' });
  }
  const ref = 'EV-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  await db.request().input('r', sql.NVarChar, ref).input('t', sql.NVarChar, v.eventType).input('v', sql.Int, v.venueId ?? null).input('d', sql.Date, v.eventDate)
    .input('g', sql.Int, v.guests).input('n', sql.NVarChar, v.name).input('e', sql.NVarChar, v.email).input('p', sql.NVarChar, v.phone).input('o', sql.NVarChar, v.notes ?? null)
    .query('INSERT EventRequests(Ref,EventType,VenueId,EventDate,Guests,Name,Email,Phone,Notes) VALUES(@r,@t,@v,@d,@g,@n,@e,@p,@o)');
  res.status(201).json({ ref });
}));
app.get('/api/admin/events', admin, wrap(async (_q, res) => res.json((await (await getPool()).request().query(
  `SELECT TOP 200 e.Ref,e.EventType,e.EventDate,e.Guests,e.Name,e.Email,e.Phone,e.Notes,e.Status,v.Name Venue FROM EventRequests e
   LEFT JOIN Venues v ON v.VenueId=e.VenueId ORDER BY e.CreatedAt DESC`)).recordset)));
app.post('/api/admin/events/:ref/status', admin, wrap(async (req, res) => {
  const { status } = z.object({ status: z.enum(['Confirmed', 'Declined', 'Cancelled']) }).parse(req.body); const db = await getPool();
  if (status === 'Confirmed') {
    const c = (await db.request().input('r', sql.NVarChar, req.params.ref).query(`SELECT COUNT(*) n FROM EventRequests o JOIN EventRequests e
      ON e.VenueId=o.VenueId AND e.EventDate=o.EventDate AND e.Status='Confirmed' AND e.Ref<>o.Ref WHERE o.Ref=@r`)).recordset[0].n;
    if (c) return res.status(409).json({ error: 'That venue is already confirmed for this date' });
  }
  await db.request().input('r', sql.NVarChar, req.params.ref).input('s', sql.NVarChar, status).query('UPDATE EventRequests SET Status=@s WHERE Ref=@r');
  await audit(req.user.sub, 'event.' + status.toLowerCase(), req.params.ref); res.json({ ok: true });
}));

app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

app.use((err, _req, res, _next) => {
  if (err instanceof z.ZodError) return res.status(400).json({ error: 'Validation failed', details: err.flatten() });
  if (!err.status) console.error(err);
  res.status(err.status ?? 500).json({ error: err.status ? err.message : 'Internal server error' });
});
app.listen(process.env.PORT ?? 4000, () => console.log('API listening'));
