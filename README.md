# Ramadevi Foods booking app

Next.js app on Vercel, Supabase for logins and the printed list, Shopify for orders (read only).

## First setup
1. Supabase > SQL Editor: run `supabase/1-create-tables.sql`, then `2-clear-old-addresses.sql`, `4-manual-bookings.sql` and `5-override.sql`.
2. Supabase > Authentication > Users: add yourself with a password. Edit and run `3-first-admin.sql`.
3. Supabase > Authentication: turn off new user sign-ups.
4. Vercel: import this repository and add the six values named in `.env.example`.

After that, every push to `main` deploys by itself. Changing an environment value needs a redeploy. Database changes are always run by hand in the SQL Editor.

## Where things are
- `components/`: the screens. `lib/labels.ts`: the 4 x 6 label and the FROM address.
- `app/api/booking/route.ts`: the server. `couriersFor` is where the pin code master will plug in.
- `lib/states.ts`: `MANUAL_STATES`, the states that are booked by hand.
- `lib/orders.ts`: `OFF_COURIERS` switches Blue Dart and Delhivery off for booking. COD, payment pending and partially paid orders use only Blue Dart, then Delhivery.
- `lib/shopify.ts`: reading orders from Shopify.

Never commit real keys.
