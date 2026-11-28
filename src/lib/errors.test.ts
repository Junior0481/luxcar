import { describe, expect, it } from 'vitest';
import { AppError, normalizeSupabaseError, toFunctionUserMessage, toUserMessage } from './errors';

describe('messages shown to users', () => {
  it('keeps row security details out of the interface', () => {
    const message = 'new row violates row-level security policy for table "negotiations"';
    const error = normalizeSupabaseError({ code: '42501', message });
    expect(toUserMessage(error)).toBe('Você não tem permissão para esta ação.');
    expect(error.technical).toBe(message);
  });

  it('uses the operation fallback for unknown errors', () => {
    expect(toUserMessage({ code: 'PGRST202', message: 'Could not find function internal_rpc' }, 'Não foi possível concluir a venda.'))
      .toBe('Não foi possível concluir a venda.');
  });

  it('distinguishes invalid credentials from an expired session', () => {
    expect(toUserMessage({ code: 'invalid_credentials', status: 401 })).toBe('E-mail ou senha incorretos. Confira os dados e tente novamente.');
    expect(toUserMessage({ code: 'session_expired', status: 401 })).toBe('Sua sessão expirou. Faça login novamente.');
  });

  it('keeps a known business validation actionable and hides unknown exceptions', () => {
    expect(toUserMessage({ code: 'P0001', message: 'O pagamento ultrapassa o valor a pagar. Saldo disponível: R$ 45000.00' }))
      .toBe('O pagamento ultrapassa o valor a pagar. Saldo disponível: R$ 45000.00');
    expect(toUserMessage({ code: 'P0001', message: 'unexpected internal exception' }))
      .toBe('Algo deu errado. Tente novamente em instantes.');
  });

  it('hides technical function details and preserves partial-success guidance', async () => {
    const fallback = 'Não foi possível renovar a assinatura.';
    const validation = new AppError('validation', { userMessage: 'Informe um e-mail válido.' });
    expect(await toFunctionUserMessage(validation, fallback)).toBe('Informe um e-mail válido.');
    const technical = new Response(JSON.stringify({ error: 'duplicate key value violates unique constraint' }), { status: 500 });
    expect(await toFunctionUserMessage({ context: technical }, fallback)).toBe(fallback);

    const partial = new Response(JSON.stringify({ error: 'Pagamento registrado, mas a renovação falhou: internal database error' }), { status: 500 });
    expect(await toFunctionUserMessage({ context: partial }, fallback))
      .toBe('O pagamento foi registrado. Confira a assinatura antes de tentar renovar novamente.');
  });
});
