import { sql } from './db.js';
const day = 86400000;
export const nightsBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / day);

// Server-side quote: never trust client prices.
export async function quote(db, { roomTypeId, checkIn, checkOut, rooms, couponCode }) {
  const rt = (await db.request().input('id', sql.Int, roomTypeId)
    .query('SELECT BaseRate, WeekendMultiplier FROM RoomTypes WHERE RoomTypeId=@id AND IsActive=1')).recordset[0];
  if (!rt) throw Object.assign(new Error('Room type not found'), { status: 404 });
  const seasons = (await db.request().input('a', sql.Date, checkIn).input('b', sql.Date, checkOut)
    .query('SELECT StartDate,EndDate,Multiplier FROM SeasonalRates WHERE StartDate<@b AND EndDate>=@a')).recordset;
  const settings = Object.fromEntries((await db.request().query('SELECT [Key],Value FROM HotelSettings')).recordset.map(r => [r.Key, r.Value]));
  let perRoom = 0; const nightly = [];
  for (let d = new Date(checkIn); d < new Date(checkOut); d = new Date(+d + day)) {
    let rate = Number(rt.BaseRate);
    const dow = d.getUTCDay(); // Fri/Sat nights
    if (dow === 5 || dow === 6) rate *= Number(rt.WeekendMultiplier);
    const s = seasons.find(s => d >= s.StartDate && d <= s.EndDate);
    if (s) rate *= Number(s.Multiplier);
    rate = Math.round(rate); perRoom += rate; nightly.push({ date: d.toISOString().slice(0, 10), rate });
  }
  const subtotal = perRoom * rooms; let discount = 0, couponApplied = null;
  if (couponCode) {
    const c = (await db.request().input('c', sql.NVarChar, couponCode.toUpperCase()).input('d', sql.Date, checkIn)
      .query(`SELECT Code,PercentOff FROM Coupons WHERE Code=@c AND IsActive=1 AND @d BETWEEN ValidFrom AND ValidTo
              AND (MaxUses IS NULL OR UsedCount<MaxUses)`)).recordset[0];
    if (!c) throw Object.assign(new Error('Invalid or expired promo code'), { status: 400 });
    discount = Math.round(subtotal * c.PercentOff / 100); couponApplied = c.Code;
  }
  // Tax rate is configurable; confirm the applicable GST slab with your accountant.
  const tax = Math.round((subtotal - discount) * Number(settings.TaxPercent) / 100);
  return { nightly, subtotal, discount, tax, total: subtotal - discount + tax, couponApplied,
           holdMinutes: Number(settings.HoldMinutes) };
}
