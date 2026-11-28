BEGIN;

-- Uma oportunidade não pode entrar no funil enquanto a venda do mesmo veículo fecha.
CREATE OR REPLACE FUNCTION public.lock_vehicle_for_active_opportunity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_status text;
BEGIN
  IF NEW.stage IN ('perdido', 'finalizado') OR (TG_OP = 'UPDATE' AND OLD.stage <> 'perdido') THEN
    RETURN NEW;
  END IF;

  IF current_setting('role', true) IN ('authenticated', 'anon')
     AND NEW.company_id IS DISTINCT FROM public.current_company_id() THEN
    RETURN NEW; -- A política de escrita decide a autorização.
  END IF;

  SELECT status INTO current_status
  FROM public.vehicles
  WHERE id = NEW.vehicle_id AND company_id = NEW.company_id
  FOR NO KEY UPDATE NOWAIT;

  IF current_status = 'vendido' THEN
    RAISE EXCEPTION 'Este veículo já foi vendido.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_vehicle_for_active_opportunity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS negotiations_lock_vehicle_for_active_opportunity ON public.negotiations;
CREATE TRIGGER negotiations_lock_vehicle_for_active_opportunity
BEFORE INSERT OR UPDATE OF stage ON public.negotiations
FOR EACH ROW EXECUTE FUNCTION public.lock_vehicle_for_active_opportunity();

CREATE OR REPLACE FUNCTION public.close_competing_negotiations_on_sale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  competitors uuid[];
BEGIN
  -- Os pagamentos também travam a negociação. Falhar imediatamente evita espera circular
  -- com outra finalização e mantém todo o fechamento em uma única transação.
  SELECT array_agg(locked.id) INTO competitors
  FROM (
    SELECT n.id
    FROM public.negotiations n
    WHERE n.company_id = NEW.company_id
      AND n.vehicle_id = NEW.vehicle_id
      AND n.id <> NEW.negotiation_id
      AND n.stage NOT IN ('finalizado', 'perdido')
    ORDER BY n.id
    FOR UPDATE NOWAIT
  ) locked;

  IF competitors IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.company_id = NEW.company_id AND p.negotiation_id = ANY (competitors) AND p.status = 'paid'
  ) THEN
    RAISE EXCEPTION 'Estorne o pagamento confirmado na outra negociação deste veículo antes de concluir a venda.'
      USING ERRCODE = 'P0001';
  END IF;

  WITH closed AS (
    UPDATE public.negotiations
    SET stage = 'perdido'
    WHERE id = ANY (competitors)
    RETURNING id, vehicle_id
  )
  INSERT INTO public.interaction_history (negotiation_id, vehicle_id, user_id, interaction_type, description)
  SELECT id, vehicle_id, COALESCE(auth.uid(), NEW.seller_id), 'observacao', 'Veículo vendido em outra negociação.'
  FROM closed;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.close_competing_negotiations_on_sale() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sales_close_competing_negotiations ON public.sales;
CREATE TRIGGER sales_close_competing_negotiations
AFTER INSERT ON public.sales
FOR EACH ROW EXECUTE FUNCTION public.close_competing_negotiations_on_sale();

COMMIT;
