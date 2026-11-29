BEGIN;

-- A chave estrangeira impede excluir um veículo que ainda possui negociações.
ALTER TABLE public.negotiations
  DROP CONSTRAINT IF EXISTS negotiations_vehicle_company_fkey,
  ADD CONSTRAINT negotiations_vehicle_company_fkey
    FOREIGN KEY (vehicle_id, company_id)
    REFERENCES public.vehicles(id, company_id);

CREATE OR REPLACE FUNCTION public.guard_payment_confirmation_balance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  paid_total numeric;
BEGIN
  -- O preço acordado pode vir do veículo. Mantém esse preço estável até finalizar a venda.
  PERFORM v.id FROM public.vehicles v
  JOIN public.negotiations n ON n.vehicle_id = v.id
  WHERE n.id = NEW.negotiation_id
  FOR NO KEY UPDATE OF v;

  SELECT COALESCE(SUM(amount), 0) INTO paid_total
  FROM public.payments
  WHERE negotiation_id = NEW.negotiation_id AND status = 'paid';

  IF paid_total + NEW.amount > public.negotiation_amount_due(NEW.negotiation_id) THEN
    RAISE EXCEPTION 'O pagamento ultrapassa o saldo atual. Cancele este registro e cadastre o valor correto.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_payment_confirmation_balance() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS payments_guard_confirmation_balance ON public.payments;
CREATE TRIGGER payments_guard_confirmation_balance
BEFORE UPDATE OF status ON public.payments
FOR EACH ROW WHEN (NEW.status = 'paid' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.guard_payment_confirmation_balance();

CREATE OR REPLACE FUNCTION public.guard_trade_in_business_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_negotiation uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.negotiation_id ELSE NEW.negotiation_id END;
BEGIN
  -- Usa a mesma trava de set_payment_status para que o crédito não mude durante o fechamento.
  PERFORM id FROM public.negotiations WHERE id = target_negotiation FOR NO KEY UPDATE;

  IF EXISTS (SELECT 1 FROM public.sales WHERE negotiation_id = target_negotiation) THEN
    RAISE EXCEPTION 'A troca não muda depois da venda fechada.' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  -- Avaliação é do administrador: o vendedor cadastra a troca, a avaliação fica pendente.
  IF TG_OP = 'INSERT' AND current_setting('role', true) IN ('authenticated', 'anon')
     AND NOT public.is_company_admin(NEW.company_id) THEN
    NEW.evaluated_value := NULL;
    NEW.evaluator_name := NULL;
    NEW.evaluation_date := NULL;
    NEW.needs_evaluation := true;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
