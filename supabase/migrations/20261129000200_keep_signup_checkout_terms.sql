BEGIN;

CREATE OR REPLACE FUNCTION public.keep_signup_checkout_terms()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  checkout public.payment_charges%ROWTYPE;
BEGIN
  IF OLD.status = 'pending_payment' AND NEW.status = 'pending_payment'
    AND (NEW.plan, NEW.billing_cycle, NEW.quoted_amount)
      IS DISTINCT FROM (OLD.plan, OLD.billing_cycle, OLD.quoted_amount)
  THEN
    -- Usar a mesma cobrança que create-charge tentaria reutilizar.
    SELECT * INTO checkout FROM public.payment_charges
    WHERE subscription_request_id = OLD.id AND kind = 'signup' AND status = 'pending'
      AND created_at >= now() - interval '24 hours'
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND AND (NEW.plan, NEW.billing_cycle, NEW.quoted_amount)
      IS DISTINCT FROM (checkout.plan, checkout.billing_cycle, checkout.amount)
    THEN
      RAISE EXCEPTION 'Já existe uma cobrança em aberto. Use o link anterior ou fale com a equipe LuxCar para mudar o plano.'
        USING ERRCODE = 'PT409';
    END IF;
  END IF;

  IF OLD.status = 'pending_payment' AND NEW.status = 'provisioned' THEN
    SELECT * INTO checkout FROM public.payment_charges
    WHERE subscription_request_id = NEW.id AND kind = 'signup'
      AND provider_charge_id = substring(NEW.payment_reference FROM '^abacatepay:(.+)$');

    IF FOUND THEN
      NEW.plan := checkout.plan;
      NEW.billing_cycle := checkout.billing_cycle;
      NEW.quoted_amount := checkout.amount;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.keep_signup_checkout_terms() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS subscription_requests_keep_checkout_terms ON public.subscription_requests;
CREATE TRIGGER subscription_requests_keep_checkout_terms
BEFORE UPDATE ON public.subscription_requests
FOR EACH ROW EXECUTE FUNCTION public.keep_signup_checkout_terms();

CREATE OR REPLACE FUNCTION public.guard_signup_checkout_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  request public.subscription_requests%ROWTYPE;
BEGIN
  IF NEW.kind <> 'signup' THEN
    RETURN NEW;
  END IF;

  -- Serializa o registro do checkout com alterações na mesma solicitação.
  SELECT * INTO request FROM public.subscription_requests
  WHERE id = NEW.subscription_request_id
  FOR NO KEY UPDATE;

  IF NOT FOUND OR request.status <> 'pending_payment'
    OR (NEW.plan, NEW.billing_cycle) IS DISTINCT FROM (request.plan, request.billing_cycle)
    OR (request.quoted_amount IS NOT NULL AND NEW.amount <> request.quoted_amount)
  THEN
    RAISE EXCEPTION 'A solicitação mudou durante a geração da cobrança. Volte ao cadastro e tente novamente.'
      USING ERRCODE = 'PT409';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_signup_checkout_insert() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS payment_charges_guard_signup_insert ON public.payment_charges;
CREATE TRIGGER payment_charges_guard_signup_insert
BEFORE INSERT ON public.payment_charges
FOR EACH ROW EXECUTE FUNCTION public.guard_signup_checkout_insert();

COMMIT;
