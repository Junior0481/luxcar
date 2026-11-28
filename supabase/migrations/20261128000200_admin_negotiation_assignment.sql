-- Administradores também podem aparecer como responsáveis nas negociações da própria loja.
BEGIN;

DROP POLICY IF EXISTS negotiations_tenant_insert ON public.negotiations;
CREATE POLICY negotiations_tenant_insert ON public.negotiations
FOR INSERT TO authenticated
WITH CHECK (
  company_id = public.current_company_id()
  AND EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.id = vehicle_id AND v.company_id = negotiations.company_id
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles seller
    WHERE seller.id = negotiations.seller_id
      AND seller.company_id = negotiations.company_id
      AND (
        seller.role = 'vendedor'
        OR (seller.role = 'administrador' AND public.is_company_admin(negotiations.company_id))
      )
  )
  AND (
    seller_id = auth.uid()
    OR public.is_company_admin(company_id)
  )
);

DROP POLICY IF EXISTS negotiations_tenant_update ON public.negotiations;
CREATE POLICY negotiations_tenant_update ON public.negotiations
FOR UPDATE TO authenticated
USING (
  company_id = public.current_company_id()
  AND (seller_id = auth.uid() OR public.is_company_admin(company_id))
)
WITH CHECK (
  company_id = public.current_company_id()
  AND EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.id = vehicle_id AND v.company_id = negotiations.company_id
  )
  AND EXISTS (
    SELECT 1 FROM public.profiles seller
    WHERE seller.id = negotiations.seller_id
      AND seller.company_id = negotiations.company_id
      AND (
        seller.role = 'vendedor'
        OR (seller.role = 'administrador' AND public.is_company_admin(negotiations.company_id))
      )
  )
  AND (
    seller_id = auth.uid()
    OR public.is_company_admin(company_id)
  )
);

COMMIT;
