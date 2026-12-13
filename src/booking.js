import crypto from 'node:crypto';
import { sql } from './db.js';
import { quote } from './pricing.js';

const FREE_ROOMS = `
SELECT TOP (@n) r.RoomId FROM Rooms r
WHERE r.RoomTypeId=@rt AND r.IsActive=1 AND NOT EXISTS (
  SELECT 1 FROM BookingRooms br JOIN Bookings b ON b.BookingId=br.BookingId
  WHERE br.RoomId=r.RoomId AND br.CheckIn<@out AND br.CheckOut>@in AND b.BookingId<>@self
    AND (b.Status='Confirmed' OR (b.Status='Pending' AND b.HoldExpiresAt>SYSUTCDATETIME())))
ORDER BY r.RoomId`;

const freeRooms = (tx, { rt, n, inD, outD, self = 0 }) => tx.request()
  .input('rt', sql.Int, rt).input('n', sql.Int, n).input('in', sql.Date, inD)
  .input('out', sql.Date, outD).input('self', sql.Int, self).query(FREE_ROOMS).then(r => r.recordset);

// Per-room-type applock serialises concurrent bookings => no double booking.
const lock = (tx, rt) => tx.request().input('res', sql.NVarChar, `roomtype:${rt}`)
  .query(`DECLARE @r INT; EXEC @r=sp_getapplock @Resource=@res,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000;
          IF @r<0 THROW 50001,'Could not acquire booking lock',1;`);

export async function availability(db, q) {
  const tx = db; // read-only estimate; the authoritative check happens inside createBooking
  const types = (await db.request().query('SELECT RoomTypeId FROM RoomTypes WHERE IsActive=1')).recordset;
  const out = [];
  for (const t of types) {
    const free = await freeRooms(tx, { rt: t.RoomTypeId, n: 1000, inD: q.checkIn, outD: q.checkOut });
    if (free.length >= q.rooms) out.push({ roomTypeId: t.RoomTypeId, available: free.length,
      price: await quote(db, { roomTypeId: t.RoomTypeId, ...q }) });
  }
  return out;
}

export async function createBooking(pool, b) {
  const tx = new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    await lock(tx, b.roomTypeId);
    const rt = (await tx.request().input('id', sql.Int, b.roomTypeId)
      .query('SELECT MaxAdults,MaxChildren FROM RoomTypes WHERE RoomTypeId=@id')).recordset[0];
    if (!rt || b.adults > rt.MaxAdults * b.rooms || b.children > rt.MaxChildren * b.rooms)
      throw Object.assign(new Error('Guest count exceeds room capacity'), { status: 400 });
    const rooms = await freeRooms(tx, { rt: b.roomTypeId, n: b.rooms, inD: b.checkIn, outD: b.checkOut });
    if (rooms.length < b.rooms) throw Object.assign(new Error('Selected rooms are no longer available'), { status: 409 });
    const p = await quote(tx, b);
    const g = (await tx.request().input('n', sql.NVarChar, b.guest.fullName).input('e', sql.NVarChar, b.guest.email)
      .input('p', sql.NVarChar, b.guest.phone)
      .query('INSERT Guests(FullName,Email,Phone) OUTPUT inserted.GuestId VALUES(@n,@e,@p)')).recordset[0];
    const ref = 'RH-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    const bk = (await tx.request().input('ref', sql.NVarChar, ref).input('g', sql.Int, g.GuestId)
      .input('rt', sql.Int, b.roomTypeId).input('in', sql.Date, b.checkIn).input('out', sql.Date, b.checkOut)
      .input('ad', sql.Int, b.adults).input('ch', sql.Int, b.children).input('hm', sql.Int, p.holdMinutes)
      .input('cc', sql.NVarChar, p.couponApplied).input('sub', sql.Decimal(12, 2), p.subtotal)
      .input('dis', sql.Decimal(12, 2), p.discount).input('tax', sql.Decimal(12, 2), p.tax)
      .input('tot', sql.Decimal(12, 2), p.total).input('sr', sql.NVarChar, b.specialRequests ?? null)
      .query(`INSERT Bookings(Ref,GuestId,RoomTypeId,CheckIn,CheckOut,Adults,Children,HoldExpiresAt,CouponCode,Subtotal,Discount,Tax,Total,SpecialRequests)
              OUTPUT inserted.BookingId VALUES(@ref,@g,@rt,@in,@out,@ad,@ch,DATEADD(MINUTE,@hm,SYSUTCDATETIME()),@cc,@sub,@dis,@tax,@tot,@sr)`)).recordset[0];
    for (const r of rooms) await tx.request().input('b', sql.Int, bk.BookingId).input('r', sql.Int, r.RoomId)
      .input('in', sql.Date, b.checkIn).input('out', sql.Date, b.checkOut)
      .query('INSERT BookingRooms(BookingId,RoomId,CheckIn,CheckOut) VALUES(@b,@r,@in,@out)');
    await tx.commit();
    return { ref, bookingId: bk.BookingId, ...p };
  } catch (e) { await tx.rollback().catch(() => {}); throw e; }
}

// Called ONLY after the gateway signature/webhook is verified server-side.
export async function confirmPayment(pool, orderId, paymentId) {
  const tx = new sql.Transaction(pool); await tx.begin();
  try {
    const pay = (await tx.request().input('o', sql.NVarChar, orderId)
      .query(`SELECT p.PaymentId,p.Status,b.BookingId,b.RoomTypeId,b.CheckIn,b.CheckOut,b.Status BStatus,b.CouponCode,
              (SELECT COUNT(*) FROM BookingRooms WHERE BookingId=b.BookingId) N
              FROM Payments p JOIN Bookings b ON b.BookingId=p.BookingId WHERE p.ProviderOrderId=@o`)).recordset[0];
    if (!pay) throw Object.assign(new Error('Unknown order'), { status: 404 });
    if (pay.Status === 'Captured') { await tx.commit(); return { already: true }; }
    await lock(tx, pay.RoomTypeId);
    await tx.request().input('p', sql.Int, pay.PaymentId).input('pid', sql.NVarChar, paymentId)
      .query(`UPDATE Payments SET Status='Captured',ProviderPaymentId=@pid WHERE PaymentId=@p`);
    // Hold may have lapsed: re-verify the rooms are still free (excluding this booking).
    const ok = pay.BStatus === 'Pending' || pay.BStatus === 'Expired'
      ? (await freeRooms(tx, { rt: pay.RoomTypeId, n: pay.N, inD: pay.CheckIn, outD: pay.CheckOut, self: pay.BookingId })).length >= pay.N
      : false;
    const status = ok ? 'Confirmed' : 'NeedsRefund';
    await tx.request().input('b', sql.Int, pay.BookingId).input('s', sql.NVarChar, status)
      .query(`UPDATE Bookings SET Status=@s,HoldExpiresAt=NULL WHERE BookingId=@b`);
    if (ok && pay.CouponCode) await tx.request().input('c', sql.NVarChar, pay.CouponCode)
      .query('UPDATE Coupons SET UsedCount=UsedCount+1 WHERE Code=@c');
    await tx.commit(); return { status };
  } catch (e) { await tx.rollback().catch(() => {}); throw e; }
}
