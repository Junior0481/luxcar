-- Administradores também podem aparecer como responsáveis nas negociações da própria loja.
BEGIN;

CREATE OR REPLACE FUNCTION public.can_assign_negotiation(
  target_company_id uuid,
  target_vehicle_id uuid,
  target_seller_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT target_company_id = public.current_company_id()
    AND (target_seller_id = auth.uid() OR public.is_company_admin(target_company_id))
    AND EXISTS (
      SELECT 1 FROM public.vehicles v
      WHERE v.id = target_vehicle_id AND v.company_id = target_company_id
    )
    AND EXISTS (
      SELECT 1 FROM public.profiles assignee
      WHERE assignee.id = target_seller_id
        AND assignee.company_id = target_company_id
        AND (
          assignee.role = 'vendedor'
          OR (assignee.role = 'administrador' AND public.is_company_admin(target_company_id))
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_assign_negotiation(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_assign_negotiation(uuid, uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS negotiations_tenant_insert ON public.negotiations;
CREATE POLICY negotiations_tenant_insert ON public.negotiations
FOR INSERT TO authenticated
WITH CHECK (public.can_assign_negotiation(company_id, vehicle_id, seller_id));

DROP POLICY IF EXISTS negotiations_tenant_update ON public.negotiations;
CREATE POLICY negotiations_tenant_update ON public.negotiations
FOR UPDATE TO authenticated
USING (
  company_id = public.current_company_id()
  AND (seller_id = auth.uid() OR public.is_company_admin(company_id))
)
WITH CHECK (public.can_assign_negotiation(company_id, vehicle_id, seller_id));

COMMIT;
