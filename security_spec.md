# RestaurantOS Security Specification (Phase 0 — Payload-First Security TDD)

## 1. Core Multi-Tenant & RBAC Data Invariants

1. **Tenant Isolation**: Every restaurant record carries a unique immutable `tenantId`, `ownerUid`, and bounded `memberUids` (`<= 50`). A user belonging to Tenant A can never read, list, create, update, or delete private records belonging to Tenant B.
2. **No Self-Assigned Super Admin or Role Escalation**: Users registering in `/users/{uid}` cannot assign `primaryRole: "super_admin"`; only verified Super Admins (`admins/{uid}` or bootstrapped verified platform owner email) can grant Super Admin privileges or activate subscriptions.
3. **Verified QR Order Integrity**: Unauthenticated QR customers can only create orders with `orderSource: "qr"`, `status: "Pending"`, `paymentStatus: "Unpaid"`, a valid active `qrTokenId` matching both `tenantId` and `tableId`, and server-timestamped `createdAt == request.time`.
4. **Terminal Order Locking**: Once an order reaches a terminal state (`Completed`, `Rejected`, `Cancelled`), non-admin writes to the order status are rejected.
5. **Payment Honesty & Subscription Gating**: Clients cannot forge `status: "Paid"` or `status: "Verified"` on subscription payments or self-activate subscriptions; only verified Super Admin (or verified server webhook) can mark subscription payments as `Verified`/`Paid` and set `subscriptions.status = "active"`.
6. **PII Isolation**: `/users/{uid}` and `/staff/{staffId}` are strictly restricted to the profile owner, authorized tenant owner/manager, or Super Admin. No public `list` is ever allowed on `users`, `staff`, `orders`, `payments`, `subscriptions`, `qrTokens`, `waiterCalls`, `auditLogs`, or `supportTickets`.
7. **Immutable Audit Trail**: `/auditLogs/{logId}` documents are append-only (`update` and `delete` strictly denied).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Shadow Field Injection on Menu Item**: Adding `isVerified: true` or `discountOverride: 99` to `/menuItems/{id}`. Must fail via `keys().hasOnly(...)`.
2. **Cross-Tenant Menu Mutation**: Authenticated Owner of `tenant_spice_courtyard` attempting to update a menu item belonging to `tenant_dakshin_filter`. Must fail via membership check.
3. **Self-Assigned Super Admin Profile**: Newly signed-in user attempting to create `/users/{uid}` with `primaryRole: "super_admin"`. Must fail via role allowlist on self-registration.
4. **Unverified Email Admin Spoof**: Token with admin email string but `email_verified: false`. Must fail via `request.auth.token.email_verified == true`.
5. **Forged Paid QR Order**: Public QR customer creating `/orders/{id}` with `paymentStatus: "Paid"` and `status: "Completed"`. Must fail because QR creates require `status == "Pending"` and `paymentStatus == "Unpaid"`.
6. **Invalid / Cross-Tenant QR Token Order**: Public customer using a QR token from Table 1 of Restaurant A to create an order for `tenantId: "tenant_b"`. Must fail via `get(qrTokens/qrTokenId)` tenantId + tableId match.
7. **Terminal Order Tampering**: Waiter or Kitchen staff trying to reopen a `Completed` order back to `Pending`. Must fail via terminal state lock.
8. **Kitchen Staff Billing Tampering**: Kitchen user attempting to update `paymentStatus` or `totalInr` on an order. Must fail via Tiered Action `affectedKeys().hasOnly(['status', 'updatedAt'])`.
9. **ID Poisoning / Oversized Payload**: Document ID with `../../evil` or 2KB string, or `name` exceeding `maxLength`. Must fail via `isValidId()` and `.size()` checks.
10. **PII Blanket Read on Users/Staff**: Authenticated user attempting to `get` or `list` another user's `/users/{otherUid}` or another tenant's `/staff/{id}`. Must fail via PII isolation rules.
11. **Subscription Self-Activation**: Restaurant owner attempting to update `/subscriptions/{id}` `status` to `"active"` and extend `expiryDateIso` without Super Admin verification. Must fail because subscription activation is Super Admin only.
12. **Audit Log Erasure / Client Timestamp Spoof**: Any user attempting to delete `/auditLogs/{id}` or supply a backdated `createdAt` not equal to `request.time`. Must fail via immutable rules and `incoming().createdAt == request.time`.
