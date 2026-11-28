import { toFunctionUserMessage, toUserMessage } from '../../lib/errors';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Building2, CheckCircle, Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { EmptyState } from '../components/ui/empty-state';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { formatPhone } from '../../lib/format';
import { createRenewalCharge, type Charge } from '../../services/subscription.service';

type Request = { id: string; company_name: string; slug: string; owner_name: string; owner_email: string; phone: string | null; postal_code: string | null; address: string | null; address_number: string | null; neighborhood: string | null; city: string | null; state: string | null; acquisition_source: string | null; plan: string | null; plan_name: string; plan_amount: number | null; billing_cycle: string | null; payment_reference: string | null; status: string; created_at: string };
type Payment = { id: string; payment_reference: string | null; amount: number | null; period_start: string; period_end: string; status: string; created_at: string };
type Company = { id: string; name: string; slug: string; email?: string; phone?: string; city?: string; state?: string; status: string; plan: string; created_at: string; subscription_status: string; billing_cycle: string; subscription_started_at: string | null; current_period_end: string | null; grace_ends_at: string | null; cancelled_at: string | null; owner_access_delivered_at: string | null; owner_first_login_at: string | null; onboarding_completed_at: string | null; owner: { email: string; full_name: string } | null; member_count: number; vehicle_count: number; payments: Payment[] };
type Audit = { id: string; event_type: string; details: Record<string, unknown>; created_at: string; company_id: string | null; actor: { email: string; full_name: string } | null };
const subscriptionStatusLabel = (status: string) => ({ active: 'Ativa', past_due: 'Em atraso', blocked: 'Bloqueada', cancelled: 'Cancelada' } as Record<string, string>)[status] || status;
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleString('pt-BR') : '—';
const labels: Record<string, string> = { subscription_payment_confirmed: 'Pagamento confirmado', subscription_updated: 'Assinatura atualizada', company_status_changed: 'Status da concessionária alterado', owner_access_marked_delivered: 'Acesso do proprietário entregue', owner_first_login: 'Primeiro acesso do proprietário', onboarding_completed: 'Implantação concluída', owner_recovery_link_generated: 'Link de recuperação gerado' };

export function Platform() {
  const { profile } = useAuth();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [credentials, setCredentials] = useState<{ company: string; email: string; password: string } | null>(null);
  const [recovery, setRecovery] = useState<{ company: string; email: string; link: string } | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState('');
  const [payment, setPayment] = useState({ reference: '', amount: '' });
  const [charge, setCharge] = useState<(Charge & { companyId: string }) | null>(null);
  const selected = companies.find((item) => item.id === selectedId) || null;
  const pending = requests.filter((item) => item.status === 'pending_payment');
  const stats = useMemo(() => ({ active: companies.filter((item) => item.subscription_status === 'active').length, late: companies.filter((item) => item.subscription_status === 'past_due' || item.subscription_status === 'blocked').length, suspended: companies.filter((item) => item.status === 'suspended').length, onboarding: companies.filter((item) => !item.onboarding_completed_at).length }), [companies]);

  async function load() {
    setLoading(true); setError(null);
    const { data, error: invokeError } = await supabase.functions.invoke('admin-provision', { body: { action: 'platform_overview' } });
    if (invokeError || data?.error) setError(await toFunctionUserMessage(invokeError, 'Não foi possível carregar a plataforma. Tente novamente.', data?.error));
    else { setCompanies(data.companies || []); setRequests(data.requests || []); setAudit(data.audit || []); }
    setLoading(false);
  }
  useEffect(() => { if (profile?.role === 'platform_admin') void load(); else if (profile) setLoading(false); }, [profile?.role]);
  async function act(action: string, args: Record<string, unknown> = {}) {
    setSaving(action); setMessage(''); setError(null);
    const { data, error: invokeError } = await supabase.functions.invoke('admin-provision', { body: { action, ...args } });
    setSaving('');
    if (invokeError || data?.error) { setError(await toFunctionUserMessage(invokeError, 'Não foi possível concluir a ação. Confira os dados e tente novamente.', data?.error)); return null; }
    return data;
  }
  async function provision(event: FormEvent, request: Request) {
    event.preventDefault(); const password = passwords[request.id] || '';
    if (password.length < 8) { setError('A senha temporária precisa ter pelo menos 8 caracteres.'); return; }
    const data = await act('confirm_payment_and_provision', { requestId: request.id, adminPassword: password });
    if (data) { setMessage('Pagamento confirmado e concessionária provisionada. Copie e envie o acesso ao proprietário.'); setCredentials({ company: request.company_name, email: request.owner_email, password }); setPasswords((current) => ({ ...current, [request.id]: '' })); await load(); }
  }
  async function confirmRenewal(event: FormEvent) {
    event.preventDefault(); if (!selected) return;
    const data = await act('confirm_renewal_payment', { companyId: selected.id, paymentReference: payment.reference, amount: payment.amount });
    if (data) { setMessage(`Renovação registrada. Novo vencimento: ${dateLabel(data.payment?.period_end)}.`); setPayment({ reference: '', amount: '' }); await load(); }
  }
  async function generateCharge() {
    if (!selected) return;
    setSaving('create_charge'); setMessage(''); setError(null);
    try {
      const created = await createRenewalCharge(selected.id);
      setCharge({ ...created, companyId: selected.id });
      setMessage(created.reused ? 'Já existia uma cobrança pendente: o mesmo link foi reaproveitado.' : 'Cobrança gerada. Envie o link ao lojista.');
    } catch (chargeError) {
      setError(toUserMessage(chargeError, 'Não foi possível gerar a cobrança.'));
    } finally {
      setSaving('');
    }
  }
  async function mark(action: string) { if (!selected) return; const data = await act(action, { companyId: selected.id }); if (data) { setMessage('Checklist atualizado.'); await load(); } }
  async function recover() { if (!selected) return; const data = await act('create_owner_recovery_link', { companyId: selected.id }); if (data) setRecovery({ company: data.company, email: data.email, link: data.action_link }); }
  async function changeStatus(status: string) { if (!selected) return; const data = await act('set_company_status', { companyId: selected.id, status }); if (data) { setMessage('Status da concessionária atualizado.'); await load(); } }

  if (profile?.role !== 'platform_admin') return <div className="space-y-6"><PageHeader icon={Building2} eyebrow="Administração do SaaS" title="Plataforma" description="Acesso exclusivo à administração da plataforma." /><EmptyState icon={Building2} title="Acesso restrito" description="Somente administradores da plataforma podem acessar esta área." /></div>;
  if (loading) return <div className="space-y-6"><PageHeader icon={Building2} eyebrow="Administração do SaaS" title="Painel da plataforma" description="Concessionárias, assinaturas e implantação." /><Skeleton className="h-80 w-full" /></div>;

  return <div className="space-y-6">
    <PageHeader icon={Building2} eyebrow="Administração do SaaS" title="Painel da plataforma" description="Acompanhe clientes, pagamentos, implantação e suporte às concessionárias." />
    <div className="flex justify-end"><Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw className="size-4" />Atualizar painel</Button></div>
    {error && <div role="alert" className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"><AlertCircle className="size-5 shrink-0" />{error}</div>}
    {message && <p role="status" className="rounded-xl border border-border bg-muted p-3 text-sm">{message}</p>}
    {credentials && <Card className="border-primary/30"><CardHeader><CardTitle className="flex items-center gap-2"><CheckCircle className="size-5 text-primary-text" />Acesso inicial · {credentials.company}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm"><p>Email: <strong>{credentials.email}</strong></p><p>Senha temporária: <strong>{credentials.password}</strong></p><p className="text-muted-foreground">Envie estes dados ao proprietário por canal seguro. A senha só fica visível nesta tela.</p><Button variant="outline" onClick={() => void navigator.clipboard.writeText(`LuxCar — ${credentials.company}\nEmail: ${credentials.email}\nSenha temporária: ${credentials.password}`)}><Copy className="size-4" />Copiar acesso</Button></CardContent></Card>}
    {recovery && <Card className="border-primary/30"><CardHeader><CardTitle>Recuperação de acesso · {recovery.company}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm"><p>Envie este link de recuperação para <strong>{recovery.email}</strong>. Ele é de uso único e não é salvo no histórico.</p><Input readOnly value={recovery.link} /><Button variant="outline" onClick={() => void navigator.clipboard.writeText(recovery.link)}><Copy className="size-4" />Copiar link</Button></CardContent></Card>}

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{[['Solicitações pendentes', pending.length], ['Assinaturas ativas', stats.active], ['Em atraso ou bloqueadas', stats.late], ['Concessionárias suspensas', stats.suspended], ['Implantação pendente', stats.onboarding]].map(([label, value]) => <Card key={label}><CardContent className="p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold">{value}</p></CardContent></Card>)}</div>

    <Card><CardHeader><CardTitle>Solicitações de assinatura · {pending.length} aguardando pagamento</CardTitle></CardHeader><CardContent>{pending.length === 0 ? <EmptyState icon={Building2} title="Nenhuma solicitação pendente" description="Novas solicitações aparecerão aqui." className="min-h-36 border-0 shadow-none" /> : <div className="space-y-4">{pending.map((request) => <article key={request.id} className="rounded-2xl border p-4"><div className="grid gap-3 sm:grid-cols-2"><div><h3 className="font-semibold">{request.company_name}</h3><p className="text-sm text-muted-foreground">{request.slug} · {request.city || 'Cidade não informada'}{request.state ? `, ${request.state}` : ''}</p></div><div className="text-sm">{request.owner_name}<p className="text-muted-foreground">{request.owner_email}{request.phone ? ` · ${formatPhone(request.phone)}` : ''}</p></div><p className="rounded-xl bg-muted/50 p-3 text-sm"><strong>{request.plan_name} · {request.billing_cycle === 'annual' ? 'anual' : 'mensal'}</strong><span className="block">{request.plan_amount == null ? 'Preço indisponível' : Number(request.plan_amount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span><span className="block text-xs text-muted-foreground">Origem: {request.acquisition_source || '—'} · Recebido em {dateLabel(request.created_at)}</span></p><p className="rounded-xl bg-muted/50 p-3 text-sm"><strong>Endereço</strong><span className="block">{[request.address, request.address_number, request.neighborhood, request.postal_code].filter(Boolean).join(', ') || '—'}</span></p></div><form onSubmit={(event) => void provision(event, request)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"><div className="flex-1 space-y-2"><Label htmlFor={`password-${request.id}`}>Senha temporária do proprietário</Label><Input id={`password-${request.id}`} type="password" minLength={8} autoComplete="new-password" required value={passwords[request.id] || ''} onChange={(event) => setPasswords({ ...passwords, [request.id]: event.target.value })} /></div><Button type="submit" disabled={saving === 'confirm_payment_and_provision'}>{saving === 'confirm_payment_and_provision' ? 'Provisionando…' : 'Confirmar pagamento e provisionar'}</Button></form></article>)}</div>}</CardContent></Card>

    <Card><CardHeader><CardTitle>Concessionárias e ficha operacional</CardTitle></CardHeader><CardContent className="space-y-4"><select aria-label="Concessionária" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">Selecione uma concessionária</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name} · {company.owner?.email || 'sem proprietário'}</option>)}</select>
      {!selected ? <EmptyState icon={Building2} title="Selecione uma concessionária" description="A ficha mostra proprietário, equipe, estoque, pagamentos, implantação e auditoria." className="min-h-32 border-0 shadow-none" /> : <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Proprietário</p><p className="font-medium">{selected.owner?.full_name || '—'}</p><p className="text-sm text-muted-foreground">{selected.owner?.email || selected.email || '—'}</p></div><div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Operação</p><p>{selected.member_count} usuários · {selected.vehicle_count} veículos</p><p className="text-sm text-muted-foreground">{selected.city || '—'}{selected.state ? `, ${selected.state}` : ''}</p></div><div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Assinatura</p><p><span className="capitalize">{selected.plan}</span> · {subscriptionStatusLabel(selected.subscription_status)} · {selected.billing_cycle === 'annual' ? 'anual' : 'mensal'}</p><p className="text-sm text-muted-foreground">Renova: {dateLabel(selected.current_period_end)}</p></div><div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Conta</p><p className="capitalize">{selected.status}</p><p className="text-sm text-muted-foreground">Criada {dateLabel(selected.subscription_started_at || selected.created_at)}</p></div></div>

        <div className="grid gap-5 xl:grid-cols-2"><Card><CardHeader><CardTitle>Ciclo e estado da assinatura</CardTitle></CardHeader><CardContent className="space-y-4"><dl className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl bg-muted/50 p-3"><dt className="text-xs text-muted-foreground">Status</dt><dd className="font-medium">{subscriptionStatusLabel(selected.subscription_status)}</dd></div><div className="rounded-xl bg-muted/50 p-3"><dt className="text-xs text-muted-foreground">Ciclo</dt><dd className="font-medium">{selected.billing_cycle === 'annual' ? 'Anual' : 'Mensal'}</dd></div><div className="rounded-xl bg-muted/50 p-3"><dt className="text-xs text-muted-foreground">Vencimento</dt><dd className="font-medium">{dateLabel(selected.current_period_end)}</dd></div><div className="rounded-xl bg-muted/50 p-3"><dt className="text-xs text-muted-foreground">Bloqueio após tolerância</dt><dd className="font-medium">{dateLabel(selected.grace_ends_at)}</dd></div></dl><p className="text-sm text-muted-foreground">O status é calculado pelas datas: em atraso após o vencimento e bloqueado depois de 7 dias. O ciclo vem do cadastro.</p><Button type="button" variant="outline" onClick={() => void changeStatus(selected.status === 'suspended' ? 'active' : 'suspended')} disabled={!!saving}>{selected.status === 'suspended' ? 'Reativar concessionária' : 'Suspender concessionária'}</Button></CardContent></Card>
        <Card><CardHeader><CardTitle>Cobrança da renovação</CardTitle></CardHeader><CardContent className="space-y-5"><div className="space-y-3"><Button type="button" onClick={() => void generateCharge()} disabled={!!saving}>{saving === 'create_charge' ? 'Gerando…' : 'Gerar link de pagamento'}</Button>{charge && charge.companyId === selected.id && <div className="space-y-2 rounded-xl bg-muted/50 p-3 text-sm"><p><strong>{charge.plan} · {charge.cycle === 'annual' ? 'anual' : 'mensal'} · {Number(charge.amount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong></p><p className="break-all font-mono text-xs">{charge.url}</p><Button type="button" size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(`Olá! Segue o link para pagar a assinatura LuxCar ${charge.plan} (${charge.cycle === 'annual' ? 'anual' : 'mensal'}) de ${Number(charge.amount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}: ${charge.url}`); setMessage('Mensagem com valor e link copiada.'); }}>Copiar mensagem para o lojista</Button></div>}<p className="text-xs text-muted-foreground">Quando a AbacatePay confirmar, a renovação entra sozinha. Use o registro manual abaixo só para pagamento feito por fora.</p></div><p className="border-t pt-4 text-sm font-medium">Registrar pagamento recebido por fora</p><form className="space-y-3" onSubmit={(event) => void confirmRenewal(event)}><div className="space-y-2"><Label htmlFor="platform-payment-reference">Referência do pagamento</Label><Input id="platform-payment-reference" required value={payment.reference} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} placeholder="ID da transação ou observação" /></div><div className="space-y-2"><Label htmlFor="platform-payment-amount">Valor (opcional)</Label><Input id="platform-payment-amount" type="number" min="0" step="0.01" value={payment.amount} onChange={(event) => setPayment({ ...payment, amount: event.target.value })} /></div><p className="text-sm text-muted-foreground">O novo vencimento é calculado pelo ciclo, no mesmo dia do vencimento atual.</p><Button type="submit" disabled={!!saving}>Confirmar renovação</Button></form></CardContent></Card></div>

        <Card><CardHeader><CardTitle className="flex items-center gap-2"><CheckCircle className="size-5" />Checklist de implantação</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm">Acesso entregue: <strong>{selected.owner_access_delivered_at ? `Sim · ${dateLabel(selected.owner_access_delivered_at)}` : 'Pendente'}</strong></p><p className="text-sm">Primeiro login do proprietário: <strong>{selected.owner_first_login_at ? dateLabel(selected.owner_first_login_at) : 'Aguardando login'}</strong></p><p className="text-sm">Implantação: <strong>{selected.onboarding_completed_at ? `Concluída · ${dateLabel(selected.onboarding_completed_at)}` : 'Em andamento'}</strong></p><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void mark('mark_owner_access_delivered')} disabled={!!selected.owner_access_delivered_at || !!saving}>Marcar acesso como entregue</Button><Button onClick={() => void mark('mark_onboarding_ready')} disabled={!selected.owner_access_delivered_at || !selected.owner_first_login_at || !!selected.onboarding_completed_at || !!saving}>Concluir implantação</Button></div></CardContent></Card>

        <div className="grid gap-5 xl:grid-cols-2"><Card><CardHeader><CardTitle>Pagamentos registrados</CardTitle></CardHeader><CardContent>{selected.payments.length ? <div className="divide-y">{selected.payments.map((item) => <div key={item.id} className="py-3 text-sm"><div className="flex justify-between gap-3"><strong>{item.payment_reference || 'Pagamento confirmado'}</strong><span>{item.amount == null ? 'Valor não informado' : item.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span></div><p className="text-muted-foreground">Período até {dateLabel(item.period_end)} · {dateLabel(item.created_at)}</p></div>)}</div> : <p className="text-sm text-muted-foreground">Nenhum pagamento registrado.</p>}</CardContent></Card>
          <Card><CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="size-5" />Suporte seguro ao proprietário</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm text-muted-foreground">Gere um link de recuperação para o email cadastrado. A ação fica registrada na auditoria; o link não é armazenado.</p><Button variant="outline" onClick={() => void recover()} disabled={!!saving}>Gerar link de recuperação</Button></CardContent></Card></div>
        <Card><CardHeader><CardTitle>Histórico de auditoria · {selected.name}</CardTitle></CardHeader><CardContent>{audit.filter((entry) => entry.company_id === selected.id).length ? <div className="divide-y">{audit.filter((entry) => entry.company_id === selected.id).map((entry) => <div key={entry.id} className="py-3 text-sm"><p className="font-medium">{labels[entry.event_type] || entry.event_type}</p><p className="text-muted-foreground">{entry.actor?.full_name || entry.actor?.email || 'Sistema'} · {dateLabel(entry.created_at)}</p></div>)}</div> : <p className="text-sm text-muted-foreground">Nenhuma atividade administrativa registrada.</p>}</CardContent></Card>
      </div>}
    </CardContent></Card>
    <Card><CardHeader><CardTitle>Auditoria recente da plataforma</CardTitle></CardHeader><CardContent>{audit.length ? <div className="divide-y">{audit.slice(0, 20).map((entry) => <div key={entry.id} className="flex flex-col justify-between gap-1 py-3 text-sm sm:flex-row"><span><strong>{labels[entry.event_type] || entry.event_type}</strong>{entry.company_id ? ` · ${companies.find((item) => item.id === entry.company_id)?.name || 'Concessionária'}` : ''}<span className="block text-muted-foreground">{entry.actor?.full_name || entry.actor?.email || 'Sistema'}</span></span><span className="text-muted-foreground">{dateLabel(entry.created_at)}</span></div>)}</div> : <p className="text-sm text-muted-foreground">As ações administrativas aparecerão aqui.</p>}</CardContent></Card>
  </div>;
}
