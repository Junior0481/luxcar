import { toUserMessage } from '../../lib/errors';
﻿import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { AlertCircle, CheckCircle, Lock, Mail } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const paymentReturned = new URLSearchParams(window.location.search).get('pagamento') === 'confirmado';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await signIn(email, password);
      navigate('/dashboard');
    } catch (err: any) {
      setError(toUserMessage(err, 'Não foi possível entrar. Verifique suas credenciais.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="rounded-xl shadow-none">
      <CardHeader>
        <CardTitle as="h1" className="text-[34px] font-bold leading-tight [font-family:var(--font-display)]">Entrar no painel</CardTitle>
        <CardDescription>Use o e-mail cadastrado pela sua loja.</CardDescription>
      </CardHeader>
      <CardContent>
        {paymentReturned && (
          <div role="status" className="mb-4 space-y-2 rounded-2xl border border-primary/20 bg-accent p-4">
            <p className="flex items-center gap-2 font-medium text-accent-foreground"><CheckCircle className="size-5 shrink-0 text-primary-text" />Pagamento recebido.</p>
            <p className="text-sm text-muted-foreground">Quando a AbacatePay confirmar, sua loja será liberada e você receberá um e-mail para definir sua senha. Se precisar de outro link, use <Link to="/auth/forgot-password" className="font-medium text-primary-text hover:underline">Esqueceu sua senha?</Link> com o e-mail do cadastro.</p>
          </div>
        )}
        {error && (
          <div role="alert" className="mb-4 flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="email"
                type="email" autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="pl-10"
                placeholder="seu@email.com"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Senha</Label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="password"
                type="password" autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="pl-10"
                placeholder="Sua senha"
              />
            </div>
          </div>

          <Button type="submit" disabled={loading} className="w-full" size="lg">
            {loading ? 'Entrando...' : 'Entrar'}
          </Button>
        </form>

        <p className="mt-4 text-right text-sm">
          <Link to="/auth/forgot-password" className="font-medium text-primary-text hover:underline">Esqueceu sua senha?</Link>
        </p>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          Sua loja ainda não usa a LuxCar?{' '}
          <Link to="/auth/register" className="font-medium text-primary-text hover:underline">
            Falar com vendas
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}


