# Royal Resort Platform: Phase 1 (booking engine core)
1. Run `db/schema.sql` in SSMS (SQL Server 2019+).
2. `cd backend && cp .env.example .env` and fill values, then `npm install`.
3. `npm run create-admin you@domain.com 'a-long-password'` then `npm run dev`.
4. Open http://localhost:4000 for the public site.
5. Razorpay: add test keys; point a webhook for `payment.captured` to `/api/payments/webhook` and set its secret.

Endpoints: GET /api/rooms, POST /api/availability, POST /api/bookings, POST /api/payments/order,
POST /api/payments/verify, POST /api/payments/webhook, POST /api/auth/login, GET /api/admin/bookings,
POST /api/admin/bookings/:ref/cancel.

Double-booking safety: bookings and payment confirmation take an exclusive per-room-type `sp_getapplock`
inside a transaction, then re-check overlaps. Seed data is sample content, not verified business info.

## Admin
Open `/admin.html`, sign in with the account from `npm run create-admin`. Overview, bookings (cancel), room types/units/rates, coupons, messages.

## Deploy (outline)
1. Provision SQL Server (Azure SQL or VM); run `db/schema.sql` once, then remove the sample seed rows you don't want.
2. Host `backend/` on a Node 20+ server (Render, Azure App Service, VPS + PM2). Set all `.env` values as host environment variables; use Razorpay **live** keys.
3. Put it behind HTTPS (host-provided TLS or Caddy/nginx + Let's Encrypt); point your domain's DNS at it.
4. Replace `YOUR-DOMAIN` in `public/robots.txt` and `sitemap.xml`; set `CLIENT_ORIGIN` to your domain.
5. Back up the database daily (SQL Server automated backups); monitor logs (PM2/host logs).
