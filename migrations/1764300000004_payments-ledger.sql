-- Up Migration
-- One row per money-in event. Subscription state (subscriptions) says what
-- a user has now; this says what was actually paid and when, so revenue
-- (and therefore artist payouts) no longer depends on current state.
CREATE TABLE payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id),
  provider            varchar(20)  NOT NULL DEFAULT 'RAZORPAY',
  provider_payment_id varchar(100) NOT NULL,
  provider_order_id   varchar(100),
  purpose             varchar(30)  NOT NULL DEFAULT 'SUBSCRIPTION',
  plan                varchar(30),
  amount              numeric(10,2) NOT NULL CHECK (amount >= 0),
  currency            char(3)      NOT NULL DEFAULT 'INR',
  paid_at             timestamptz  NOT NULL,
  period_start        timestamptz,
  period_end          timestamptz,
  created_at          timestamptz  NOT NULL DEFAULT now(),
  -- A provider payment can be applied once, however often it is reported.
  CONSTRAINT payments_provider_payment_uniq UNIQUE (provider, provider_payment_id)
);
CREATE INDEX payments_user_idx ON payments (user_id);
CREATE INDEX payments_paid_at_idx ON payments (purpose, paid_at);

-- Razorpay retries webhooks; each event id is processed once.
CREATE TABLE webhook_events (
  provider    varchar(20)  NOT NULL,
  event_id    varchar(100) NOT NULL,
  event_type  varchar(100) NOT NULL,
  received_at timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

-- Keep revenue history: one ledger row per real payment already recorded
-- on a subscription (admin grants have no payment and are skipped).
INSERT INTO payments (user_id, provider, provider_payment_id, purpose, plan, amount, paid_at, period_start, period_end)
SELECT user_id, 'RAZORPAY', razorpay_payment_id, 'SUBSCRIPTION', plan, COALESCE(amount, 0),
       COALESCE(started_at, now()), started_at, expires_at
FROM subscriptions
WHERE razorpay_payment_id IS NOT NULL
  AND user_id IS NOT NULL
  AND razorpay_payment_id <> 'admin-grant'
  AND COALESCE(provider, 'RAZORPAY') = 'RAZORPAY'
ON CONFLICT DO NOTHING;

-- Down Migration
DROP TABLE webhook_events;
DROP TABLE payments;
