# RestaurantOS — Smart Restaurant Management Platform

RestaurantOS is a production-oriented, full-stack multi-tenant SaaS web application built for Indian restaurants, cafes, hotels, and food outlets. Each subscribed restaurant receives an isolated tenant workspace (`tenantId` + unique public slug), branded mobile-first QR menu, printable table-specific QR codes, live ordering, Kitchen Display System (KDS), waiter panel, Indian GST invoicing (INR & `Asia/Kolkata`), customer feedback dashboard, and subscription billing.

---

## Core Architecture & Modules

1. **Public Marketing Website**: Landing page, features overview, workflow walkthrough, 3 live independent demo restaurants (`Spice Courtyard Pune`, `Dakshin Filter House`, `Konkan Coast Kitchen`), Starter (`₹499/mo`), Professional (`₹999/mo`), and Premium (`₹1,999/mo`) plans, FAQ, and onboarding CTA.
2. **Super Admin Console**: Platform-wide KPIs with honest MRR/revenue calculation (never counts pending/failed/refunded payments), restaurant management (add, inspect, suspend, activate), subscription lifecycle & manual UTR payment verification, plan configuration, support ticket resolution, and immutable audit logs.
3. **Restaurant Onboarding Wizard**: 3-step self-serve onboarding for restaurant profile, unique slug, GSTIN, tax rates, opening hours, dining table setup, plan selection, and signed table QR code generation/download/print.
4. **Owner Dashboard & Reports**: Today's orders, verified paid sales (INR), active tables, pending kitchen queue, popular food items, Recharts daily/weekly/monthly revenue analytics, and CSV order export.
5. **Customer Digital QR Menu**: Unauthenticated mobile-first menu resolved via `/?menu=<slug>&token=<tokenId>`, English / Marathi (`मराठी`) / Hindi (`हिन्दी`) switcher, Veg/Non-Veg/Egg dietary filters, search, variants & add-ons, server-validated cart checkout, live order tracking, bill summary, waiter calls, owner-controlled Guest Wi-Fi, and dining feedback + official Google Review link.
6. **Order Management & GST Billing**: Multi-source orders (`qr`, `waiter`, `owner`), role-restricted workflow (`Pending -> Accepted -> Preparing -> Ready -> Served -> Completed / Rejected / Cancelled`), itemized CGST/SGST/service charge invoices, print-friendly bill sheet, offline Cash/UPI/Card settlement, and Cashfree online gateway adapter.
7. **Kitchen Display System (KDS)**: High-contrast full-screen touch display with live ticking elapsed prep timers and 3 columns (`New Incoming`, `Preparing`, `Ready at Pass`).
8. **Waiter Panel**: Live incoming guest waiter calls (`Acknowledge` / `Resolve`), active floor orders (`Mark Served`), and floor table snapshot.
9. **Table Management & QR Studio**: Visual floor status board (`Available`, `Occupied`, `Reserved`, `Bill Requested`), explicit session-closure guard preventing premature table clearing while an active order is open, waiter assignments, and downloadable/printable QR cards.
10. **Staff, Reviews, Settings & Subscriptions**: Role-based staff directory (`manager`, `waiter`, `kitchen`), rating breakdown & feedback feed, GST/Wi-Fi/Google Review configuration, manual UTR subscription renewal requests, and platform support tickets.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Recharts, `qrcode`
- **Backend**: Node.js + Express (`server.ts`) with Vite dev middleware & production static serving
- **Auth, Database & Storage**: Firebase Authentication (Google Sign-In), Cloud Firestore (19 multi-tenant collections), Firebase Storage
- **Security**: Hardened `firestore.rules` with tenant isolation, role-tiered updates, append-only audit logs, and server-side Firebase ID token verification (`firebase-admin/auth`)
- **Testing**: Vitest (`npm test`) and `@firebase/eslint-plugin-security-rules` (`npm run lint:rules`)

---

## Environment Variables

Copy `.env.example` to `.env` for local development. Never commit real secrets to source control.

```bash
APP_URL="http://localhost:3000"
QR_SIGNING_SECRET="replace-with-random-32-byte-hex"

# Optional Cashfree server-side payment gateway (India UPI / Cards / Recurring)
# Online checkout remains honestly unconfigured until these are set.
CASHFREE_APP_ID=""
CASHFREE_SECRET_KEY=""
CASHFREE_WEBHOOK_SECRET=""
CASHFREE_ENV="sandbox"
```

---

## Multi-Tenant Security Model

- Every tenant-owned Firestore document stores `tenantId`, `ownerUid`, and `memberUids`.
- `firestore.rules` enforces default-deny (`allow read, write: if false;`), verified email (`request.auth.token.email_verified == true`), strict field whitelists, and role-tiered update rules.
- Public customers can only read public storefronts/menus, verify an exact table QR token via `get`, place validated `Pending`/`Unpaid` orders for active QR tokens, submit waiter calls, and post reviews. Private sales, staff, settings, payments, and subscriptions are never exposed publicly.
- Cashfree online payment intents and HMAC-SHA256 webhook verification execute strictly on the server (`/api/payments/create-intent` and `/api/payments/cashfree/webhook`). No card details are ever stored.

---

## Local Development, Testing & Deployment

```bash
# 1. Install dependencies
npm install

# 2. Run the full-stack dev server (Express API + Vite SPA on port 3000)
npm run dev

# 3. Run automated tests (tenant isolation, RBAC, GST math, status workflow, Cashfree HMAC, rules audit)
npm test

# 4. Lint TypeScript and Firestore Security Rules
npm run lint
npm run lint:rules

# 5. Build and run production server
npm run build
npm start
```

---

## Demo Restaurants Included

When the platform Super Admin signs in for the first time (or clicks **Initialize / Seed 3 Demo Restaurants** in the Super Admin Console), three independent tenants are provisioned in Firestore:

1. **Spice Courtyard Pune** (`spice-courtyard-pune`, Premium plan, Active)
2. **Dakshin Filter House** (`dakshin-filter-house`, Professional plan, Active)
3. **Konkan Coast Kitchen** (`konkan-coast-kitchen`, Starter plan, Trial with pending UTR verification & open support ticket)

Each demo restaurant has its own isolated menu catalog, dining tables, QR tokens, staff directory, orders, waiter calls, and reviews.
