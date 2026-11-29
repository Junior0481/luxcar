# Supabase migrations

Aplicar apenas os arquivos numerados, em ordem crescente, com Supabase CLI em ambiente controlado. Não aplique `REFERENCE_MODELO_FISICO_COMPLETO.sql`: ele preserva um modelo alternativo antigo, não uma etapa. Scripts anteriores não estabelecem o estado real do banco; audite/alinhe qualquer banco existente antes da primeira aplicação.

1. `20261007000100_initial_schema.sql` — tabelas centrais, índices, funções, triggers e views iniciais.
2. `20261007000200_multitenant.sql` — companies, vínculo de tenant, clientes, leads, trocas, triggers e view pública; semente fixa de empresa legada.
3. `20261007000300_platform_admin.sql` — papel de plataforma, helpers de autorização e criação de venda.
4. `20261007000400_white_label.sql` — branding, pagamentos, preferências, funções de tenant, policies (incluindo as dependentes do papel da plataforma) e views públicas com colunas explícitas; precisa vir após a migration 3.
5. `20261007000500_feature_alignment.sql` — complementos de schema para funcionalidades do frontend e triggers compatíveis.
6. `20261007000600_policy_fixes.sql` — concede acesso à view pública segura criada na migration 4; policies permissivas legadas foram omitidas.
7. `20261007000700_storage.sql` — bucket de imagens e policies do Storage.
8. `20261007000800_rls_hardening.sql` — remove policies públicas anteriores nas tabelas de negócio e instala regras por tenant/ownership e papel.
9. `20261007000900_profile_guard.sql` — bloqueia alterações de `role` e `company_id` em perfis, exceto para `platform_admin` e `service_role`.
10. `20261007001000_signup_lockdown.sql` — redefine `handle_new_user` para criar todo perfil como `vendedor` sem empresa, ignorando `role` e `company_id` dos metadados de signup. O provisionamento administrativo define esses campos explicitamente após criar o usuário.
11. `20261007001200_rls_views_ownership.sql` — aplica RLS às views de relatório, retira leitura anônima, corrige bypass administrativo do guard e limita leads/negociações de vendedores aos próprios registros.
12. `20261007001300_tenant_integrity_storage.sql` — adiciona chaves estrangeiras compostas para vínculos entre tenants, restringe escrita no Storage pelo prefixo da empresa e limita `EXECUTE` das funções `SECURITY DEFINER`.
13. `20261007001400_public_lead_captcha.sql` — remove a inserção pública direta em `leads`; novos leads devem passar pela Edge Function `public-lead`, que valida o Turnstile e grava com `service_role`. Restringe também registros financeiros e de troca ao ownership das negociações.
14. `20261007001600_t9_security.sql` — permite que administradores atribuam negociações a vendedores da própria loja, restringe vendedores aos próprios registros relacionados e endurece o guard de perfil.
15. `20261007001700_manual_lead_insert.sql` — libera criação autenticada de leads dentro da loja, valida atribuição de vendedor e permite lead manual sem veículo.
16. `20261007001800_composite_fk_relationships.sql` — remove as FKs simples duplicadas: `negotiations_vehicle_id_fkey`, `sales_negotiation_id_fkey`, `sales_vehicle_id_fkey`, `payments_negotiation_id_fkey`, `payments_sale_id_fkey`, `trade_in_vehicles_negotiation_id_fkey`, `interaction_history_negotiation_id_fkey` e `interaction_history_vehicle_id_fkey`. Mantém as FKs compostas correspondentes; exige `company_id NOT NULL` em veículos, negociações, vendas, pagamentos e trocas.
17. `20261007001900_platform_companies.sql` — restaura leitura e atualização de empresas por `platform_admin`, mantendo o acesso tenant dos demais usuários.
18. `20261013002000_subscription_requests.sql` — fila pública de solicitações da assinatura completa, consultável apenas por administradores da plataforma.
19. `20261014002100_platform_operations.sql` — ciclo de assinatura, pagamentos de renovação, checklist de implantação e trilha de auditoria administrativa.
20. `20261014002200_company_branding_assets.sql` — bucket público de identidade visual, PNG até 2 MB e operações restritas ao administrador da própria concessionária.
21. `20261014002300_company_leads_visibility.sql` — permite que usuários autenticados da loja vejam todos os leads; `assigned_to` continua indicando o vendedor responsável.
22. `20261014002400_lead_negotiation_conversion.sql` — adiciona a ação transacional para escalar um lead a uma negociação, atualizando o veículo e preservando o vínculo entre os registros.
23. `20261014002500_lead_conversion_cpf.sql` — preserva o CPF validado no formulário ao converter o lead em negociação.
24. `20261109000100_subscription_plans.sql` — tabela `plans` (Silver, Gold, Platinum) com limites e preços; `companies.plan` vira FK; triggers bloqueiam veículos, administradores e vendedores acima do limite; só a plataforma altera o plano; campos do novo cadastro em `companies` e `subscription_requests`, cuja inserção passa a ser só pela Edge Function `subscription-register`.
25. `20261117000100_plan_limits_fixes.sql` — restaura a leitura de vendas e negociações em todos os planos e move o bloqueio de relatórios para a RPC `report_data`; guard de plano passa a liberar `postgres`/`service_role`; empresas existentes vão para Platinum; limite de veículos também vale ao trocar a empresa do veículo.
26. `20261123000100_subscription_status_automation.sql` — status da assinatura calculado pelas datas (`active` → `past_due` após o vencimento → `blocked` 7 dias depois); trigger recalcula ao mudar `current_period_end`; job `pg_cron` diário (`refresh_subscription_statuses`, 00:05 de Brasília) audita as mudanças em `platform_admin_audit`; empresa bloqueada perde o tenant em `current_company_id()`/`is_company_admin()`; RPC `current_company_subscription()` informa o status ao lojista. **Ao aplicar, empresas com `current_period_end` vencido há mais de 7 dias ficam bloqueadas na hora.**
27. `20261123000200_abacatepay_payments.sql` — `payment_charges` (cobranças AbacatePay de cadastro e renovação), `abacatepay_products` (produto por plano/ciclo/preço) e `subscription_payments.provider_charge_id` único; `apply_paid_charge()` (só `service_role`) cria a empresa do cadastro ou renova o período no mesmo dia do vencimento, de forma idempotente; administradores da loja leem o próprio histórico de pagamentos.

28. `20261126000100_security_hardening.sql` — administrador da loja deixa de alterar cobrança, status, plano, slug e domínio próprio da empresa (só plataforma/`service_role`); `profiles.email` passa a espelhar o email de login (`auth.users`) e `apply_paid_charge` escolhe o dono por ele e exige o valor pago; empresa suspensa ou inativa perde o tenant e `current_company_subscription()` devolve `company_status`; `negotiation_agreed_price` sai da API; fotos do estoque só por administrador (troca continua aberta à loja); uma solicitação de assinatura pendente por email. **Ao aplicar, perfis com email divergente do login são realinhados.** Publique junto as Edge Functions `abacatepay-webhook`, `subscription-register` e `admin-provision`.
29. `20261126000200_negotiation_vehicle_status.sql` — trigger `negotiations_sync_vehicle_status` mantém o status do veículo pelas negociações (nova ou em andamento → `em_negociacao`; última perdida → `disponivel`), para o vendedor mudar o estágio sem precisar editar o veículo.
30. `20261126000300_revert_sale_on_payment_cancel.sql` — `set_payment_status` desfaz a venda quando um pagamento é cancelado/estornado e o total pago deixa de cobrir o preço: apaga a venda, devolve a negociação à etapa anterior (`negotiations.stage_before_sale`, guardada ao finalizar) e o veículo a `em_negociacao`.

Após aplicar a migration 19, publique a Edge Function `admin-provision` atualizada. Ela fornece o resumo administrativo, o ciclo de renovação, suporte por link de recuperação e auditoria.

## Formulário público de leads

- A função `supabase/functions/public-lead` exige uma empresa ativa e um veículo disponível pertencente à empresa antes de inserir o lead. A verificação Turnstile foi retirada; o formulário usa só um campo isca invisível (`website`) para descartar robôs simples. `TURNSTILE_SECRET_KEY` e `VITE_TURNSTILE_SITE_KEY` não são mais usados.

## Pagamento AbacatePay (Edge Functions)

- `create-charge`: gera o checkout do cadastro (`kind: 'signup'`, usuário com email confirmado) ou da renovação (administrador da loja, ou plataforma com `companyId`). Secrets: `ABACATEPAY_API_KEY` (chave dev para sandbox), `SITE_URL`, opcional `ABACATEPAY_METHODS` (`PIX` ou `PIX,CARD`).
- `abacatepay-webhook`: publicar com `supabase functions deploy abacatepay-webhook --no-verify-jwt`. Secrets: `ABACATEPAY_WEBHOOK_SECRET` (o mesmo definido ao criar o webhook no painel AbacatePay) e `ABACATEPAY_PUBLIC_KEY` (chave HMAC pública e global, publicada em docs.abacatepay.com/pages/webhooks/security; não é a chave da conta). No painel AbacatePay, cadastre o endpoint `https://<projeto>.supabase.co/functions/v1/abacatepay-webhook`, o mesmo secret e o evento `checkout.completed`; a AbacatePay acrescenta `?webhookSecret=` sozinha em cada entrega.
- As chaves ficam só nos secrets das Edge Functions, nunca em variáveis `VITE_*`.

### E-mail de primeiro acesso após o Pix

1. Aplique `20261128000400_signup_welcome_email.sql` antes de publicar a versão nova de `abacatepay-webhook`.
2. Em **Authentication → URL Configuration**, confira o **Site URL** da LuxCar e a URL permitida `<SITE_URL>/auth/update-password`. A Edge Function usa o mesmo `SITE_URL` de `create-charge`.
3. Em **Authentication → Email Templates → Reset password**, use o assunto **Defina sua senha LuxCar** e cole `supabase/templates/recovery.html`. O modelo também atende à recuperação pedida pelo cliente. Use o SMTP já configurado para o projeto.
4. Publique a Edge Function e a aplicação. Valide um cadastro novo em sandbox. A entrega já confirmada fica registrada em `payment_charges.welcome_email_sent_at`. Se o envio falhar, a AbacatePay pode repetir o webhook sem reaplicar o pagamento. Cobranças anteriores e renovações não disparam boas-vindas.

### Endereço da loja e criação do checkout

Aplique `20261129000100_guard_signup_checkouts.sql` antes de publicar `subscription-register`, `create-charge` e `abacatepay-webhook`. O cadastro e o checkout recusam um endereço já usado por outra loja. Se o endereço for ocupado após a emissão de um checkout, a confirmação provisiona a loja com um endereço alternativo e preserva o envio de boas-vindas. A criação do checkout usa uma reserva por cadastro ou loja e reaproveita a cobrança pendente recente para os mesmos termos.
