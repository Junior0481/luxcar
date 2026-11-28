import { toUserMessage } from '../../lib/errors';
import { useEffect, useState } from 'react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { AlertCircle, BarChart3, Car, DollarSign, Handshake, RefreshCw, TrendingUp } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Label } from '../components/ui/label';
import { Input } from '../components/ui/input';
import { EmptyState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { formatPercent } from '../../lib/format';
import { getCompanyPlan, getReportData, tenantContextFromProfile } from '../../services';

type MonthSale = { id: string; month: string; vendas: number };
type SellerSale = { id: string; name: string; count: number; revenue: number };
type VehicleSale = { id: string; veículo: string; vendas: number };

const brl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);

const axisStyle = { fill: 'var(--muted-foreground)', fontSize: 12 };
const tooltipStyle = {
  background: 'var(--popover)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius)',
  color: 'var(--popover-foreground)'
};

/** Dados do gráfico em tabela para leitor de tela (o SVG do gráfico fica oculto para ele). */
function ChartTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: Array<Array<string | number>> }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => cellIndex === 0 ? <th key={cellIndex} scope="row">{cell}</th> : <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
    </table>
  );
}

/** Data local (AAAA-MM-DD) no fuso do navegador; toISOString() usaria UTC e pularia o dia à noite. */
const localISODate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function Reports() {
  const { user, profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [reportsEnabled, setReportsEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState({
    start: localISODate(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
    end: localISODate(new Date())
  });
  const [metrics, setMetrics] = useState({
    totalSales: 0,
    totalRevenue: 0,
    totalProfit: 0,
    avgDaysToSell: 0,
    conversionRate: 0
  });
  const [salesByMonth, setSalesByMonth] = useState<MonthSale[]>([]);
  const [salesBySeller, setSalesBySeller] = useState<SellerSale[]>([]);
  const [topVehicles, setTopVehicles] = useState<VehicleSale[]>([]);

  useEffect(() => {
    loadReports();
  }, [dateRange, profile?.company_id]);

  const loadReports = async () => {
    setLoading(true);
    setError(null);
    try {
      const ctx = tenantContextFromProfile(user?.id, profile);
      const plan = await getCompanyPlan(ctx);
      setReportsEnabled(Boolean(plan?.reports_enabled));
      if (!plan?.reports_enabled) return;
      const { sales, negotiations } = await getReportData(ctx, dateRange.start, dateRange.end);

      const totalRevenue = sales.reduce((sum, sale) => sum + Number(sale.final_price || 0), 0);
      const totalProfit = sales.reduce((sum, sale) => {
        const purchasePrice = sale.vehicle?.purchase_price || 0;
        return sum + (Number(sale.final_price || 0) - Number(purchasePrice) - Number(sale.costs_total || 0));
      }, 0);
      // Conversão da mesma safra: negociações abertas no período que viraram venda.
      const closedNegotiations = negotiations.filter((negotiation) => negotiation.stage === 'finalizado').length;

      setMetrics({
        totalSales: sales.length,
        totalRevenue,
        totalProfit,
        avgDaysToSell: 0,
        conversionRate: negotiations.length > 0 ? (closedNegotiations / negotiations.length) * 100 : 0
      });

      const salesByMonthMap = new Map<string, number>();
      sales.forEach(sale => {
        const month = new Date(sale.sale_date).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
        salesByMonthMap.set(month, (salesByMonthMap.get(month) || 0) + 1);
      });
      setSalesByMonth(
        Array.from(salesByMonthMap.entries())
          .map(([month, count]) => ({ month, vendas: count }))
          .sort((a, b) => a.month.localeCompare(b.month))
          .map((item, index) => ({ ...item, id: `month-${index}` }))
      );

      const sellerMap = new Map<string, { name: string; count: number; revenue: number }>();
      sales.forEach(sale => {
        const sellerName = sale.seller?.full_name || 'Sem vendedor';
        const existing = sellerMap.get(sellerName) || { name: sellerName, count: 0, revenue: 0 };
        existing.count += 1;
        existing.revenue += Number(sale.final_price || 0);
        sellerMap.set(sellerName, existing);
      });
      setSalesBySeller(
        Array.from(sellerMap.values())
          .sort((a, b) => b.count - a.count)
          .slice(0, 10)
          .map((seller, index) => ({ ...seller, id: `seller-${index}` }))
      );

      const vehicleMap = new Map<string, number>();
      sales.forEach(sale => {
        const vehicleName = sale.vehicle ? `${sale.vehicle.brand} ${sale.vehicle.model}` : 'Desconhecido';
        vehicleMap.set(vehicleName, (vehicleMap.get(vehicleName) || 0) + 1);
      });
      setTopVehicles(
        Array.from(vehicleMap.entries())
          .map(([name, count]) => ({ veículo: name, vendas: count }))
          .sort((a, b) => b.vendas - a.vendas)
          .slice(0, 10)
          .map((item, index) => ({ ...item, id: `vehicle-${index}` }))
      );
    } catch (err: any) {
      console.error('Error loading reports:', err);
      setError(toUserMessage(err, 'Erro ao carregar dados dos relatórios.'));
    } finally {
      setLoading(false);
    }
  };

  const statCards = [
    { title: 'Vendas no período', value: metrics.totalSales, icon: Handshake, accent: true, description: 'Negócios fechados' },
    { title: 'Receita', value: brl(metrics.totalRevenue), icon: DollarSign, accent: false, description: 'Valor vendido' },
    { title: 'Lucro estimado', value: brl(metrics.totalProfit), icon: TrendingUp, accent: false, description: 'Venda menos compra e custos do carro' },
    { title: 'Conversão', value: formatPercent(Number.isFinite(metrics.conversionRate) ? metrics.conversionRate : 0), icon: Car, accent: false, description: 'Negociações do período que viraram venda' }
  ];

  const emptyState = (
    <EmptyState
      icon={BarChart3}
      title="Sem vendas neste período"
      description="Ajuste o intervalo ou registre uma venda para ver tendências e desempenho."
      className="min-h-64 shadow-none"
    />
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader
          icon={BarChart3}
          eyebrow="Inteligência comercial"
          title="Relatórios"
          description="Entenda receita, lucro, conversão e desempenho da equipe por período."
        />
        <Skeleton className="h-24 w-full" />
        <div className="grid gap-4 md:grid-cols-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (reportsEnabled === false) {
    return (
      <div className="space-y-6">
        <PageHeader icon={BarChart3} eyebrow="Inteligência comercial" title="Relatórios" description="Indicadores de vendas e desempenho da equipe." />
        <EmptyState icon={BarChart3} title="Recurso disponível nos planos Gold e Platinum" description="Faça upgrade do plano da sua concessionária para acessar os relatórios." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={BarChart3}
        eyebrow="Inteligência comercial"
        title="Relatórios"
        description="Entenda receita, lucro, conversão e desempenho da equipe por período."
      />

      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="start_date">Início do período</Label>
            <Input
              type="date"
              id="start_date"
              value={dateRange.start}
              onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="end_date">Fim do período</Label>
            <Input
              type="date"
              id="end_date"
              value={dateRange.end}
              onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
            />
          </div>
        </CardContent>
      </Card>

      {error ? (
        <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-destructive sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 size-5 shrink-0" />
            <div>
              <p className="font-medium">Erro ao carregar relatórios</p>
              <p className="text-sm text-destructive">{error}</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => loadReports()} className="w-fit">
            <RefreshCw className="size-4" />
            Tentar novamente
          </Button>
        </div>
      ) : (
        <>
          <section aria-label="Indicadores do período" className="grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-4">
            {statCards.map((stat) => <div key={stat.title} className="border-b border-r border-border px-4 py-4 last:border-r-0 sm:border-b-0 sm:px-5"><div className="flex items-center gap-2 text-[13px] text-muted-foreground"><stat.icon className="size-4" aria-hidden="true" />{stat.title}</div><p className="mt-2 truncate text-[26px] font-bold leading-none tabular-nums text-foreground [font-family:var(--font-display)]">{stat.value}</p><p className="mt-2 text-xs text-muted-foreground">{stat.description}</p></div>)}
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Tendência de vendas</CardTitle>
            </CardHeader>
            <CardContent>
              {salesByMonth.length === 0 ? emptyState : (
                <>
                <ChartTable caption="Vendas por mês" columns={['Mês', 'Vendas']} rows={salesByMonth.map((item) => [item.month, item.vendas])} />
                <div className="h-72 w-full" aria-hidden="true">
                  <ResponsiveContainer>
                    <LineChart data={salesByMonth}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="month" tick={axisStyle} stroke="var(--border)" />
                      <YAxis tick={axisStyle} stroke="var(--border)" />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend />
                      <Line type="monotone" dataKey="vendas" stroke="var(--primary-text)" strokeWidth={2} name="Vendas" dot={{ fill: 'var(--primary-text)' }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                </>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Desempenho por vendedor</CardTitle>
              </CardHeader>
              <CardContent>
                {salesBySeller.length === 0 ? emptyState : (
                  <>
                  <ChartTable caption="Vendas por vendedor" columns={['Vendedor', 'Vendas']} rows={salesBySeller.map((item) => [item.name, item.count])} />
                  <div className="h-72 w-full" aria-hidden="true">
                    <ResponsiveContainer>
                      <BarChart data={salesBySeller}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="name" tick={axisStyle} stroke="var(--border)" />
                        <YAxis tick={axisStyle} stroke="var(--border)" />
                        <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--accent)' }} />
                        <Legend />
                        <Bar dataKey="count" fill="var(--primary-text)" name="Vendas" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Modelos com melhor giro</CardTitle>
              </CardHeader>
              <CardContent>
                {topVehicles.length === 0 ? emptyState : (
                  <>
                  <ChartTable caption="Modelos mais vendidos" columns={['Modelo', 'Vendas']} rows={topVehicles.map((item) => [item['veículo'], item.vendas])} />
                  <div className="h-80 w-full" aria-hidden="true">
                    <ResponsiveContainer>
                      <BarChart data={topVehicles}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="veículo" angle={-35} textAnchor="end" height={80} interval={0} tick={axisStyle} stroke="var(--border)" />
                        <YAxis tick={axisStyle} stroke="var(--border)" />
                        <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--accent)' }} />
                        <Legend />
                        <Bar dataKey="vendas" fill="var(--muted-foreground)" name="Vendas" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}


