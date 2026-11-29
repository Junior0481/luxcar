begin;
\ir _fixtures.psql
select plan(15);

set local role service_role;
select ok(public.claim_checkout_generation('request:fixture', 'e0000000-0000-0000-0000-000000000001'),
  'primeira requisição reserva a criação do checkout');
select isnt(public.claim_checkout_generation('request:fixture', 'e0000000-0000-0000-0000-000000000002'),
  true, 'segunda requisição não reserva o mesmo checkout durante o processamento');
update public.checkout_generation_locks set expires_at = now() - interval '1 second' where target = 'request:fixture';
select ok(public.claim_checkout_generation('request:fixture', 'e0000000-0000-0000-0000-000000000002'),
  'reserva abandonada permite tentar novamente depois que expira');
:as_postgres

set local session_replication_role = replica;
insert into auth.users (id, email, email_confirmed_at)
values ('e0000000-0000-0000-0000-000000000003', 'dono@slug-ocupado.test', now());
insert into public.profiles (id, email, full_name, role)
values ('e0000000-0000-0000-0000-000000000003', 'dono@slug-ocupado.test', 'Dono', 'vendedor');
set local session_replication_role = origin;

insert into public.subscription_requests (id, company_name, slug, owner_name, owner_email, postal_code, address, address_number, neighborhood, city, state, plan, billing_cycle, quoted_amount, status)
values ('e0000000-0000-0000-0000-000000000004', 'Nova loja', 'loja-a-test', 'Dono', 'dono@slug-ocupado.test',
  '01001000', 'Praça da Sé', '10', 'Sé', 'São Paulo', 'SP', 'silver', 'monthly', 400, 'pending_payment');
insert into public.payment_charges (provider_charge_id, kind, subscription_request_id, plan, billing_cycle, amount, checkout_url)
values ('slug_occupied_checkout', 'signup', 'e0000000-0000-0000-0000-000000000004', 'silver', 'monthly', 400, 'https://pay.test/occupied');

set local role service_role;
select throws_ok($$update public.subscription_requests set plan = 'gold', billing_cycle = 'annual', quoted_amount = 900
  where id = 'e0000000-0000-0000-0000-000000000004'$$, 'PT409', null,
  'checkout pendente preserva as condições da solicitação');
select throws_ok($$insert into public.payment_charges
  (provider_charge_id, kind, subscription_request_id, plan, billing_cycle, amount, checkout_url)
  values ('stale_checkout', 'signup', 'e0000000-0000-0000-0000-000000000004', 'gold', 'annual', 900, 'https://pay.test/stale')$$,
  'PT409', null, 'checkout com condições desatualizadas não é registrado');
:as_postgres

-- Simula uma solicitação que já divergia antes da migração.
set local session_replication_role = replica;
update public.subscription_requests set plan = 'gold', billing_cycle = 'annual', quoted_amount = 900
where id = 'e0000000-0000-0000-0000-000000000004';
set local session_replication_role = origin;

set local role service_role;
select throws_ok($$select public.apply_paid_checkout('slug_occupied_checkout', 399)$$, '23514', null,
  'pagamento insuficiente não provisiona endereço alternativo');
select is((select slug from public.subscription_requests where id = 'e0000000-0000-0000-0000-000000000004'),
  'loja-a-test', 'pagamento insuficiente não muda o endereço solicitado');
select is(public.apply_paid_checkout('slug_occupied_checkout', 400)->>'status', 'applied',
  'Pix pago provisiona mesmo se o endereço ficar ocupado depois do checkout');
select is((select plan || ':' || billing_cycle || ':' || quoted_amount::text from public.subscription_requests
  where id = 'e0000000-0000-0000-0000-000000000004'), 'silver:monthly:400.00',
  'provisionamento reconcilia uma solicitação antiga com a cobrança paga');
select is((select plan || ':' || billing_cycle from public.companies
  where owner_user_id = 'e0000000-0000-0000-0000-000000000003'), 'silver:monthly',
  'loja é provisionada nas condições efetivamente pagas');
select matches((select slug from public.companies where owner_user_id = 'e0000000-0000-0000-0000-000000000003'),
  '^loja-a-test-[0-9a-f-]+$', 'nova loja recebe endereço alternativo');
select is((select slug from public.companies where id = 'a0000000-0000-0000-0000-000000000001'),
  'loja-a-test', 'loja anterior mantém seu endereço');
select is(public.claim_signup_welcome_email('slug_occupied_checkout')->>'email', 'dono@slug-ocupado.test',
  'loja com endereço alternativo mantém o e-mail de boas-vindas');
select is(public.apply_paid_checkout('slug_occupied_checkout', 400)->>'status', 'already_processed',
  'reentrega do Pix permanece idempotente');

:as_admin_a
select throws_ok($$select public.claim_checkout_generation('request:fixture', 'e0000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'usuário da loja não pode reservar criação de cobrança diretamente');

select * from finish();
rollback;
