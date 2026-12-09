# ADR 0006 — Typed lifecycle events and a transactional outbox

Hosts need a stable boundary for CRM, email, alerts, and entitlement reactions. Payvora writes a typed domain event in the same database transaction as the billing change. A rollback leaves no row and does not call listeners.

Listeners registered with `events.on` run after commit. The outbox row stays until a listener succeeds. A thrown listener increments `attempts`, sets `next_attempt_at` with exponential backoff, and becomes `dead_letter` after `max_attempts`. `outbox.processBatch` leases due rows so two workers do not publish the same event. Admin replay and `payvora worker run` use that same delivery. Doctor and reconcile report the pending backlog and dead letters.

Schema 7 adds the delivery columns. External vendor adapters stay in the host. Reserved event names for later steps are part of the type and are not emitted yet.
