BEGIN;

ALTER TABLE public.payment_charges
  ADD COLUMN IF NOT EXISTS welcome_email_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS welcome_email_sent_at timestamptz;

CREATE OR REPLACE FUNCTION public.queue_signup_welcome_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.kind = 'signup' AND NEW.status = 'paid' AND OLD.status <> 'paid'
     AND NEW.company_id IS NOT NULL AND NEW.welcome_email_sent_at IS NULL THEN
    NEW.welcome_email_due_at := now();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_signup_welcome_email() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS payment_charges_queue_welcome_email ON public.payment_charges;
CREATE TRIGGER payment_charges_queue_welcome_email
BEFORE UPDATE OF status ON public.payment_charges
FOR EACH ROW EXECUTE FUNCTION public.queue_signup_welcome_email();

CREATE OR REPLACE FUNCTION public.claim_signup_welcome_email(p_provider_charge_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  recipient text;
  lease_until timestamptz;
BEGIN
  UPDATE public.payment_charges AS charge
  SET welcome_email_due_at = now() + interval '2 minutes'
  FROM public.subscription_requests AS req
  JOIN public.companies AS company ON company.id = req.company_id
  JOIN auth.users AS owner ON owner.id = company.owner_user_id
  JOIN public.profiles AS profile ON profile.id = owner.id AND profile.company_id = company.id
  WHERE charge.provider_charge_id = p_provider_charge_id
    AND charge.kind = 'signup' AND charge.status = 'paid'
    AND charge.welcome_email_due_at <= now() AND charge.welcome_email_sent_at IS NULL
    AND charge.subscription_request_id = req.id AND charge.company_id = company.id
    AND req.status = 'provisioned' AND company.status = 'active'
    AND profile.role = 'administrador'
    AND owner.email_confirmed_at IS NOT NULL AND lower(owner.email) = lower(req.owner_email)
  RETURNING owner.email, charge.welcome_email_due_at INTO recipient, lease_until;

  IF FOUND THEN
    RETURN jsonb_build_object('status', 'claimed', 'email', recipient, 'lease_until', lease_until);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payment_charges
    WHERE provider_charge_id = p_provider_charge_id AND welcome_email_due_at > now()
  ) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  RETURN jsonb_build_object('status', 'skipped');
END;
$$;

REVOKE ALL ON FUNCTION public.claim_signup_welcome_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_signup_welcome_email(text) TO service_role;

COMMIT;
