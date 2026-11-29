begin;
\ir _fixtures.psql
select plan(6);

:as_admin_a
insert into public.vehicles (id, company_id, brand, model, year, purchase_price, sale_price)
values ('a0000000-0000-0000-0000-00000000f003', 'a0000000-0000-0000-0000-000000000001', 'Fiat', 'Uno', 2019, 30000, 38000);
select public.convert_lead_to_negotiation(
  'a0000000-0000-0000-0000-00000000f201', 'a0000000-0000-0000-0000-00000000f003', '52998224725'
) as converted_negotiation \gset

select throws_ok($$delete from public.vehicles where id = 'a0000000-0000-0000-0000-00000000f003'$$,
  '23503', null, 'veículo com negociação não pode ser excluído');
select is((select converted_negotiation_id from public.leads where id = 'a0000000-0000-0000-0000-00000000f201'),
  :'converted_negotiation'::uuid, 'lead mantém o vínculo com a negociação');

insert into public.vehicles (id, company_id, brand, model, year, purchase_price, sale_price)
values ('a0000000-0000-0000-0000-00000000f002', 'a0000000-0000-0000-0000-000000000001', 'VW', 'Polo', 2021, 50000, 60000);
with removed as (
  delete from public.vehicles where id = 'a0000000-0000-0000-0000-00000000f002' returning id
) select is((select count(*) from removed), 1::bigint, 'veículo sem negociação pode ser excluído');

insert into public.payments (id, company_id, negotiation_id, amount, method, created_by)
values ('a0000000-0000-0000-0000-00000000e599', 'a0000000-0000-0000-0000-000000000001',
  'a0000000-0000-0000-0000-00000000f101', 50000, 'pix', 'a0000000-0000-0000-0000-0000000000ad');
insert into public.trade_in_vehicles (negotiation_id, company_id, brand, model, year, offered_value, evaluated_value, needs_evaluation)
values ('a0000000-0000-0000-0000-00000000f101', 'a0000000-0000-0000-0000-000000000001',
  'Fiat', 'Palio', 2012, 10000, 10000, false);

select throws_ok($$select public.set_payment_status('a0000000-0000-0000-0000-00000000e599', 'paid')$$,
  'P0001', null, 'pagamento acima do saldo após aprovar a troca não é confirmado');
select is((select status from public.payments where id = 'a0000000-0000-0000-0000-00000000e599'),
  'pending', 'pagamento pode ser cancelado e substituído');
select is((select count(*) from public.sales where vehicle_id = 'a0000000-0000-0000-0000-00000000f001'),
  0::bigint, 'não finaliza a venda com o pagamento excedente');

select * from finish();
rollback;
