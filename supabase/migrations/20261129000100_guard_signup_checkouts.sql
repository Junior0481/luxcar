BEGIN;

CREATE TABLE IF NOT EXISTS public.checkout_generation_locks (
  target text PRIMARY KEY,
  lease_id uuid NOT NULL,
  expires_at timestamptz NOT NULL
);

ALTER TABLE public.checkout_generation_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.checkout_generation_locks FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.checkout_generation_locks TO service_role;

CREATE OR REPLACE FUNCTION public.claim_checkout_generation(p_target text, p_lease_id uuid)
RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH claimed AS (
    INSERT INTO public.checkout_generation_locks AS locks (target, lease_id, expires_at)
    VALUES (p_target, p_lease_id, clock_timestamp() + interval '90 seconds')
    ON CONFLICT (target) DO UPDATE
    SET lease_id = EXCLUDED.lease_id, expires_at = EXCLUDED.expires_at
    WHERE locks.expires_at <= clock_timestamp()
    RETURNING target
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

REVOKE ALL ON FUNCTION public.claim_checkout_generation(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_checkout_generation(text, uuid) TO service_role;

-- Mantém a reconciliação original e resolve um endereço ocupado depois de emitir o checkout.
CREATE OR REPLACE FUNCTION public.apply_paid_checkout(p_provider_charge_id text, p_paid_amount numeric)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  charge public.payment_charges%ROWTYPE;
  req public.subscription_requests%ROWTYPE;
  alternative_slug text;
BEGIN
  SELECT * INTO charge FROM public.payment_charges
  WHERE provider_charge_id = p_provider_charge_id
  FOR UPDATE;

  IF charge.kind = 'signup' AND charge.status <> 'paid' AND p_paid_amount >= charge.amount THEN
    SELECT * INTO req FROM public.subscription_requests
    WHERE id = charge.subscription_request_id
    FOR UPDATE;
    IF req.status = 'pending_payment' AND EXISTS (SELECT 1 FROM public.companies WHERE slug = req.slug) THEN
      alternative_slug := rtrim(left(req.slug, 43), '-') || '-' || gen_random_uuid()::text;
      UPDATE public.subscription_requests SET slug = alternative_slug WHERE id = req.id;
    END IF;
  END IF;

  RETURN public.apply_paid_charge(p_provider_charge_id, p_paid_amount);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_paid_checkout(text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_paid_checkout(text, numeric) TO service_role;

COMMIT;
