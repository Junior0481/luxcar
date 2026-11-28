import { AppError, normalizeSupabaseError, toUserMessage } from '../../lib/errors';
import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router';
import { supabase, Negotiation, Vehicle, Profile, InteractionHistory, TradeInVehicle } from '../../lib/supabase';
import { finalizeSale as finalizeSaleRpc } from '../../services/payments.service';
import {
  ArrowLeft,
  Phone,
  Mail,
  FileText,
  AlertCircle,
  CheckCircle,
  Plus,
  MessageSquare,
  RefreshCw,
  Car,
  Eye,
  EyeOff
} from 'lucide-react';
import { InteractionForm } from '../components/InteractionForm';
import { TradeInVehicleForm } from '../components/TradeInVehicleForm';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { useAuth } from '../../contexts/AuthContext';
import { formatPercent, formatPhone, formatPriority, formatStage, stageLabels } from '../../lib/format';
import { tenantContextFromProfile, updateNegotiation } from '../../services';

type NegotiationWithDetails = Negotiation & {
  vehicle?: Vehicle;
  seller?: Profile;
};

type InteractionWithUser = InteractionHistory & {
  user?: Profile;
};

const brl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

const activeStages = Object.entries(stageLabels).filter(([stage]) => !['finalizado', 'perdido'].includes(stage));

const stageVariant = (stage: string): 'default' | 'secondary' | 'destructive' =>
  stage === 'finalizado' ? 'default' : stage === 'perdido' ? 'destructive' : 'secondary';

const interactionTypeLabels: Record<string, string> = {
  ligacao: 'Ligação',
  whatsapp: 'WhatsApp',
  email: 'Email',
  visita: 'Visita',
  test_drive: 'Test drive',
  proposta: 'Proposta',
  observacao: 'Observação',
  outro: 'Outro'
};

export function NegotiationDetails() {
  const { id } = useParams();
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [negotiation, setNegotiation] = useState<NegotiationWithDetails | null>(null);
  const [interactions, setInteractions] = useState<InteractionWithUser[]>([]);
  const [tradeInVehicles, setTradeInVehicles] = useState<TradeInVehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showInteractionForm, setShowInteractionForm] = useState(false);
  const [showTradeInForm, setShowTradeInForm] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [tradeInAvailable, setTradeInAvailable] = useState(true);
  const [showCpf, setShowCpf] = useState(false);

  useEffect(() => {
    if (id && profile?.company_id) {
      loadNegotiationDetails();
    }
  }, [id, profile?.company_id]);

  const loadNegotiationDetails = async ({ silent = false }: { silent?: boolean } = {}) => {
    try {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      const [negotiationRes, interactionsRes] = await Promise.all([
        supabase
          .from('negotiations')
          .select(`
            *,
            vehicle:vehicles(*),
            seller:profiles(*)
          `)
          .eq('id', id)
          .eq('company_id', profile!.company_id!)
          .single(),
        supabase
          .from('interaction_history')
          .select(`
            *,
            user:profiles(*)
          `)
          .eq('negotiation_id', id)
          .order('created_at', { ascending: false })
      ]);

      if (negotiationRes.error && negotiationRes.error.code !== 'PGRST116') {
        throw negotiationRes.error;
      }
      if (negotiationRes.data) setNegotiation(negotiationRes.data);
      if (interactionsRes.error && interactionsRes.error.code !== '42P01') {
        throw interactionsRes.error;
      }
      if (interactionsRes.data) setInteractions(interactionsRes.data);

      const tradeInRes = await supabase
        .from('trade_in_vehicles')
        .select('*')
        .eq('negotiation_id', id)
        .order('created_at', { ascending: false });

      if (tradeInRes.error?.code === '42P01') {
        setTradeInAvailable(false);
        setTradeInVehicles([]);
      } else if (tradeInRes.error) {
        throw tradeInRes.error;
      } else {
        setTradeInAvailable(true);
        setTradeInVehicles(tradeInRes.data || []);
      }
    } catch (err: any) {
      console.error('Error loading negotiation details:', err);
      const text = toUserMessage(err, 'Erro ao carregar detalhes da negociação.');
      if (silent) {
        setMessage({ type: 'error', text: `Ação concluída, mas não foi possível atualizar a tela: ${text}` });
      } else {
        setError(text);
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  };

  // Venda, estágio e status do veículo são gravados de forma atômica no banco
  // (RPC finalize_sale): exige administrador e pagamentos que cubram o preço acordado.
  const finalizeSale = async (current: NegotiationWithDetails) => {
    const { error } = await finalizeSaleRpc(current.id);
    if (!error) return;
    if (error.code === '42501') {
      throw new AppError('forbidden', { userMessage: 'Apenas o administrador da loja pode finalizar a venda.', cause: error });
    }
    if (error.code === 'PGRST202' || error.code === '42883') {
      throw new AppError('unknown', { userMessage: 'A finalização de vendas está indisponível. Fale com o suporte.', cause: error });
    }
    throw normalizeSupabaseError(error);
  };


  const handleStageUpdate = async (newStage: string) => {
    if (!negotiation) return;

    setUpdating(true);
    setMessage(null);

    try {
      if (newStage === 'finalizado') {
        await finalizeSale(negotiation);
        setMessage({ type: 'success', text: 'Venda finalizada com sucesso.' });
      } else {
        // O status do veículo acompanha o estágio por trigger no banco.
        await updateNegotiation(tenantContextFromProfile(user?.id, profile), negotiation.id, { stage: newStage as Negotiation['stage'] });
        setMessage({ type: 'success', text: 'Estágio atualizado com sucesso.' });
      }
      await loadNegotiationDetails({ silent: true });
    } catch (error: any) {
      setMessage({ type: 'error', text: toUserMessage(error, 'Erro ao atualizar estágio.') });
    } finally {
      setUpdating(false);
    }
  };

  const handlePriorityUpdate = async (newPriority: 'baixa' | 'media' | 'alta') => {
    if (!negotiation) return;

    setMessage(null);

    try {
      await updateNegotiation(tenantContextFromProfile(user?.id, profile), negotiation.id, { priority: newPriority });

      setMessage({ type: 'success', text: 'Prioridade atualizada com sucesso.' });
      await loadNegotiationDetails({ silent: true });
    } catch (error: any) {
      setMessage({ type: 'error', text: toUserMessage(error, 'Erro ao atualizar prioridade.') });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64" role="status">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
        <span className="sr-only">Carregando detalhes da negociação...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="text-center py-12">
        <AlertCircle className="w-16 h-16 text-destructive mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-foreground mb-2">Erro ao carregar negociação</h2>
        <p className="text-sm text-destructive mb-6">{error}</p>
        <div className="flex justify-center gap-3">
          <Button variant="outline" onClick={() => loadNegotiationDetails()}>
            <RefreshCw className="size-4" />
            Tentar novamente
          </Button>
          <Button asChild>
            <Link to="/dashboard/negotiations">Voltar para negociações</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!negotiation) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-foreground mb-2">Negociação não encontrada</h2>
        <Link to="/dashboard/negotiations" className="text-primary-text hover:underline">
          Voltar para negociações
        </Link>
      </div>
    );
  }

  const clientRows = [
    negotiation.client_phone && { icon: Phone, label: 'Telefone', value: formatPhone(negotiation.client_phone) },
    negotiation.client_email && { icon: Mail, label: 'Email', value: negotiation.client_email },
  ].filter(Boolean) as { icon: any; label: string; value: string; accent?: boolean }[];
  const activeStageIndex = activeStages.findIndex(([stage]) => stage === negotiation.stage);
  const announcedPrice = Number(negotiation.vehicle?.sale_price || 0);
  const offeredPrice = Number(negotiation.offered_price || 0);
  const discountPercent = announcedPrice > 0 && offeredPrice > 0 ? ((offeredPrice - announcedPrice) / announcedPrice) * 100 : null;
  const cpfDigits = negotiation.client_cpf?.replace(/\D/g, '').slice(0, 11) || '';
  const maskedCpf = cpfDigits.length === 11
    ? cpfDigits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '•••.$2.$3-••')
    : '•••.•••.•••-••';

  return (
    <div className="space-y-6">
      {message && (
        <div className={`p-4 rounded-lg flex items-start gap-3 border ${
          message.type === 'success'
            ? 'bg-emerald-500/10 border-emerald-500/30'
            : 'bg-destructive/10 border-destructive/30'
        }`}>
          {message.type === 'success' ? (
            <CheckCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
          )}
          <p className={`text-sm ${message.type === 'success' ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive'}`}>
            {message.text}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => navigate('/dashboard/negotiations')} aria-label="Voltar">
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <div className="flex-1 min-w-0">
          <h1 className="truncate text-[32px] font-bold tracking-tight text-foreground [font-family:var(--font-display)]">{negotiation.client_name}</h1>
          <p className="text-muted-foreground mt-1">
            {negotiation.vehicle && `${negotiation.vehicle.brand} ${negotiation.vehicle.model} ${negotiation.vehicle.year}`}
          </p>
        </div>
        <Badge variant={stageVariant(negotiation.stage)} className="text-sm shrink-0">
          {formatStage(negotiation.stage)}
        </Badge>
      </div>

      <ol aria-label="Etapas da negociação" className="grid grid-cols-2 gap-x-2 gap-y-3 sm:grid-cols-4 lg:grid-cols-8">
        {activeStages.map(([stage, label], index) => {
          const complete = activeStageIndex >= 0 && index < activeStageIndex;
          const current = stage === negotiation.stage;
          return <li key={stage} aria-current={current ? 'step' : undefined} className="flex min-w-0 flex-col gap-1.5"><span className={`h-1 rounded-sm ${complete || current ? 'bg-primary' : 'bg-border-strong'}`} /><span className={`truncate text-xs ${current ? 'font-bold text-foreground' : complete ? 'text-foreground' : 'text-muted-foreground'}`}>{label}</span></li>;
        })}
      </ol>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader><CardTitle>Proposta</CardTitle></CardHeader>
            <CardContent>
              {offeredPrice > 0 ? <div className="grid gap-4 sm:grid-cols-3">
                <div><p className="text-xs text-muted-foreground">Valor proposto</p><p className="mt-1 text-2xl font-bold tabular-nums [font-family:var(--font-display)]">{brl(offeredPrice)}</p></div>
                <div><p className="text-xs text-muted-foreground">Preço anunciado</p><p className="mt-1 text-2xl font-semibold tabular-nums text-muted-foreground [font-family:var(--font-display)]">{announcedPrice ? brl(announcedPrice) : '—'}</p></div>
                <div><p className="text-xs text-muted-foreground">Desconto</p><p className="mt-1 text-2xl font-semibold tabular-nums text-muted-foreground [font-family:var(--font-display)]">{discountPercent === null ? '—' : formatPercent(discountPercent)}</p></div>
              </div> : <p className="text-sm text-muted-foreground">Nenhum valor de proposta foi registrado.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Informações do Cliente</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {clientRows.map((row) => (
                  <div key={row.label} className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${row.accent ? 'bg-primary/15 text-primary-text' : 'bg-muted text-muted-foreground'}`}>
                      <row.icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm text-muted-foreground">{row.label}</p>
                      <p className="font-medium text-foreground truncate">{row.value}</p>
                    </div>
                  </div>
                ))}
                {negotiation.client_cpf && (
                  <div className="flex items-center gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <FileText className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-muted-foreground">CPF</p>
                      <p className="font-medium text-foreground tabular-nums">{showCpf ? negotiation.client_cpf : maskedCpf}</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setShowCpf((visible) => !visible)} aria-label={showCpf ? 'Ocultar CPF' : 'Mostrar CPF'}>
                      {showCpf ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      {showCpf ? 'Ocultar' : 'Mostrar'}
                    </Button>
                  </div>
                )}
              </div>

              {negotiation.notes && (
                <div className="mt-4 pt-4 border-t border-border">
                  <p className="text-sm text-muted-foreground mb-1">Observações</p>
                  <p className="text-foreground">{negotiation.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle>Histórico de Interações</CardTitle>
              <Button size="sm" onClick={() => setShowInteractionForm(true)}>
                <Plus className="w-4 h-4" />
                Adicionar
              </Button>
            </CardHeader>
            <CardContent>
              {interactions.length === 0 ? (
                <p className="text-muted-foreground text-sm text-center py-8">Nenhuma interação registrada</p>
              ) : (
                <div className="space-y-4">
                  {interactions.map((interaction) => (
                    <div key={interaction.id} className="flex gap-4 pb-4 border-b border-border last:border-0">
                      <div className="w-10 h-10 bg-muted rounded-full flex items-center justify-center shrink-0">
                        <MessageSquare className="w-5 h-5 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-sm font-medium text-foreground">
                            {interactionTypeLabels[interaction.interaction_type]}
                          </span>
                          <span className="text-xs text-muted-foreground">•</span>
                          <span className="text-xs text-muted-foreground">{interaction.user?.full_name || 'Usuário'}</span>
                        </div>
                        <p className="text-sm text-foreground">{interaction.description}</p>
                        <p className="text-xs text-muted-foreground mt-1">
                          {new Date(interaction.created_at).toLocaleString('pt-BR')}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardContent className="space-y-4 pt-6">
              <div className="space-y-2">
                <label htmlFor="negotiation-stage" className="block font-semibold text-foreground">Atualizar Estágio</label>
                <select
                  id="negotiation-stage"
                  value={negotiation.stage}
                  onChange={(e) => handleStageUpdate(e.target.value)}
                  disabled={updating || negotiation.stage === 'finalizado'}
                  aria-describedby={negotiation.stage === 'finalizado' ? 'negotiation-stage-locked' : undefined}
                  className="w-full h-9 px-3 rounded-md border border-input bg-input-background text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                >
                  {Object.entries(stageLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
                {negotiation.stage === 'finalizado' && (
                  <p id="negotiation-stage-locked" className="text-xs text-muted-foreground">
                    Venda fechada. Para desfazer, cancele ou estorne o pagamento em Pagamentos.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <h3 id="negotiation-priority" className="font-semibold text-foreground">Prioridade</h3>
                <div className="flex gap-2" role="group" aria-labelledby="negotiation-priority">
                  {(['baixa', 'media', 'alta'] as const).map((priority) => (
                    <Button
                      key={priority}
                      variant={negotiation.priority === priority ? (priority === 'alta' ? 'destructive' : 'default') : 'outline'}
                      size="sm"
                      className="flex-1 capitalize"
                      aria-pressed={negotiation.priority === priority}
                      onClick={() => handlePriorityUpdate(priority)}
                    >
                      {formatPriority(priority)}
                    </Button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">Veículos na Troca</CardTitle>
              <Button size="sm" variant="secondary" onClick={() => setShowTradeInForm(true)} disabled={!tradeInAvailable}>
                <Plus className="w-4 h-4" />
                Adicionar
              </Button>
            </CardHeader>
            <CardContent>
              {!tradeInAvailable ? (
                <p className="text-sm text-muted-foreground">
                  Módulo de troca ainda não configurado no banco. Execute o SQL complementar para habilitar esta área.
                </p>
              ) : tradeInVehicles.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Registre o veículo usado que o cliente quer dar como parte do pagamento.
                </p>
              ) : (
                <div className="space-y-4">
                  {tradeInVehicles.map((vehicle) => (
                    <div key={vehicle.id} className="border border-border rounded-lg p-4">
                      <div className="flex items-start gap-3 mb-3">
                        <Car className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-foreground">{vehicle.brand} {vehicle.model}</p>
                          <p className="text-sm text-muted-foreground">{vehicle.version}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2 text-sm">
                        <div className="flex flex-wrap items-baseline gap-1"><span className="text-muted-foreground">Ano:</span> <span className="font-medium text-foreground">{vehicle.year}</span></div>
                        <div className="flex flex-wrap items-baseline gap-1"><span className="text-muted-foreground">KM:</span> <span className="font-medium text-foreground">{vehicle.mileage?.toLocaleString('pt-BR')}</span></div>
                        <div className="flex flex-wrap items-baseline gap-1"><span className="text-muted-foreground">Placa:</span> <span className="font-medium text-foreground">{vehicle.plate}</span></div>
                        <div className="flex flex-wrap items-baseline gap-1"><span className="text-muted-foreground">Cor:</span> <span className="font-medium text-foreground capitalize">{vehicle.color}</span></div>
                        <div className="flex flex-wrap items-baseline gap-1"><span className="text-muted-foreground">Avaliado:</span> <span className="font-semibold text-primary-text">{vehicle.evaluated_value ? brl(vehicle.evaluated_value) : 'Pendente'}</span></div>
                        <div className="flex flex-wrap items-baseline gap-1"><span className="text-muted-foreground">Ofertado:</span> <span className="font-semibold text-foreground">{vehicle.offered_value ? brl(vehicle.offered_value) : '-'}</span></div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Veículo</CardTitle>
            </CardHeader>
            <CardContent>
              {negotiation.vehicle ? (
                <div>
                  <p className="font-medium text-foreground mb-1">
                    {negotiation.vehicle.brand} {negotiation.vehicle.model}
                  </p>
                  <p className="text-sm text-muted-foreground mb-3">{negotiation.vehicle.year}</p>
                  <p className="text-lg font-semibold text-primary-text">{brl(negotiation.vehicle.sale_price)}</p>
                  <Button asChild variant="secondary" className="w-full mt-4">
                    <Link to={`/dashboard/vehicles/${negotiation.vehicle.id}`}>Ver Detalhes do Veículo</Link>
                  </Button>
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">Veículo não encontrado</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Vendedor Responsável</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-foreground">{negotiation.seller?.full_name || 'Não atribuído'}</p>
              <p className="text-sm text-muted-foreground mt-1 capitalize">{negotiation.seller?.role}</p>
            </CardContent>
          </Card>
        </div>
      </div>

      {negotiation && (
        <>
          <InteractionForm
            open={showInteractionForm}
            negotiationId={negotiation.id}
            vehicleId={negotiation.vehicle_id}
            onClose={() => {
              setShowInteractionForm(false);
              loadNegotiationDetails({ silent: true });
            }}
          />

          <TradeInVehicleForm
            open={showTradeInForm}
            negotiationId={negotiation.id}
            companyId={negotiation.company_id || ''}
            onClose={() => {
              setShowTradeInForm(false);
              loadNegotiationDetails({ silent: true });
            }}
          />
        </>
      )}
    </div>
  );
}



