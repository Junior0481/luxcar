/**
 * Tratamento de erro centralizado da LuxCar.
 *
 * Objetivo: nunca vazar detalhe técnico do Supabase/Postgres para a interface,
 * mas preservar o detalhe real para log/diagnóstico. A camada de UI deve exibir
 * `error.userMessage`; o log usa `error.cause` / `error.technical`.
 *
 * Este módulo é aditivo e não altera contratos existentes. Serviços novos o usam;
 * chamadas legadas (páginas) podem migrar gradualmente.
 */

export type AppErrorKind =
  | 'auth'          // não autenticado
  | 'forbidden'     // autenticado, sem permissão / fora do tenant
  | 'validation'    // entrada inválida
  | 'not_found'     // recurso inexistente
  | 'conflict'      // violação de regra de negócio / constraint
  | 'network'       // falha de rede / indisponibilidade
  | 'unknown';      // não classificado

const DEFAULT_USER_MESSAGE: Record<AppErrorKind, string> = {
  auth: 'Sua sessão expirou. Faça login novamente.',
  forbidden: 'Você não tem permissão para esta ação.',
  validation: 'Verifique os dados informados e tente novamente.',
  not_found: 'Registro não encontrado.',
  conflict: 'Não foi possível concluir: esta ação conflita com dados existentes.',
  network: 'Falha de conexão. Verifique sua internet e tente novamente.',
  unknown: 'Algo deu errado. Tente novamente em instantes.',
};

const businessMessages = new Set([
  'Este veículo já foi vendido.',
  'Estorne o pagamento confirmado na outra negociação deste veículo antes de concluir a venda.',
  'Este veículo já foi vendido em outra negociação.',
  'Este veículo já foi vendido; a negociação não pode ser reaberta.',
  'O veículo da negociação não pode ser trocado. Crie uma nova negociação.',
  'Venda fechada não muda de etapa. Para desfazer, cancele ou estorne o pagamento.',
  'Há pagamento confirmado nesta negociação. Estorne-o antes de marcá-la como perdida.',
  'O valor proposto fica fixo depois do primeiro pagamento confirmado.',
  'Negociação finalizada ou perdida não recebe novos pagamentos.',
  'O pagamento ultrapassa o saldo atual. Cancele este registro e cadastre o valor correto.',
  'A troca não muda depois da venda fechada.',
  'Relatórios não estão disponíveis no plano atual.',
  'Selecione um veículo disponível desta loja.',
  'Este lead já foi encerrado ou escalado para negociação.',
]);

const functionMessages = new Set([
  'Este endereço de loja já está em uso. Escolha outro.',
  'A cobrança está sendo gerada. Aguarde alguns segundos e tente novamente.',
  'Já existe uma cobrança em aberto. Use o link anterior ou fale com a equipe LuxCar para mudar o plano.',
  'Informe e-mail ou telefone para contato.',
  'Informe um nome com até 120 caracteres.',
  'E-mail inválido.',
  'Telefone inválido.',
  'A mensagem excede o limite de 2000 caracteres.',
  'Este veículo não está disponível para contato.',
  'Informe uma referência de pagamento e um valor válido.',
  'Entregue o acesso e aguarde o primeiro login do proprietário antes de concluir a implantação.',
  'Solicitação não encontrada, já processada ou em processamento.',
  'O email já está vinculado a uma conta que não pode ser usada como proprietário.',
  'Limite de usuários do plano atingido.',
  'Já existe uma conta com este email.',
  'A senha inicial deve ter pelo menos 8 caracteres.',
  'Confirme seu email antes de pagar.',
  'Confirme seu email antes de enviar a solicitação.',
  'Confira os dados obrigatórios e tente novamente.',
  'O endereço curto da loja contém caracteres inválidos.',
  'O email confirmado não corresponde ao cadastro.',
  'Use um email que não seja temporário ou descartável.',
  'Esta conta não pode ser usada para solicitar uma nova loja.',
  'O CEP não corresponde à cidade e ao estado selecionados.',
  'Plano selecionado indisponível. Atualize a página e tente novamente.',
  'Já existe uma solicitação com este endereço curto. Escolha outro.',
  'Nenhuma solicitação aguardando pagamento para este email.',
  'Assinatura cancelada não pode ser renovada por aqui.',
]);

export class AppError extends Error {
  readonly kind: AppErrorKind;
  /** Mensagem segura, pronta para exibir ao usuário final. */
  readonly userMessage: string;
  /** Detalhe técnico original (nunca exibir na UI). */
  readonly technical?: string;
  /** Erro/estrutura original que originou este AppError. */
  readonly cause?: unknown;

  constructor(
    kind: AppErrorKind,
    opts?: { userMessage?: string; technical?: string; cause?: unknown }
  ) {
    super(opts?.technical || opts?.userMessage || DEFAULT_USER_MESSAGE[kind]);
    this.name = 'AppError';
    this.kind = kind;
    this.userMessage = opts?.userMessage || DEFAULT_USER_MESSAGE[kind];
    this.technical = opts?.technical;
    this.cause = opts?.cause;
  }
}

/**
 * Mapeia um erro do Supabase (PostgrestError / AuthError / genérico) para AppError.
 * Não lança — retorna sempre um AppError classificado.
 */
export function normalizeSupabaseError(error: unknown): AppError {
  if (error instanceof AppError) return error;

  const e = error as { code?: string; message?: string; status?: number; details?: string } | null;
  const code = e?.code;
  const message = typeof e?.message === 'string' ? e.message : undefined;
  const status = e?.status;

  if (code === 'invalid_credentials' || message === 'Invalid login credentials') {
    return new AppError('auth', { userMessage: 'E-mail ou senha incorretos. Confira os dados e tente novamente.', technical: message, cause: error });
  }
  if (code === 'email_not_confirmed') {
    return new AppError('auth', { userMessage: 'Confirme seu e-mail antes de entrar. Confira também a caixa de spam.', technical: message, cause: error });
  }
  if (code === 'user_already_exists' || code === 'email_exists') {
    return new AppError('conflict', { userMessage: 'Já existe uma conta com este e-mail. Entre ou recupere sua senha.', technical: message, cause: error });
  }
  if (code === 'weak_password') {
    return new AppError('validation', { userMessage: 'Escolha uma senha mais forte e tente novamente.', technical: message, cause: error });
  }
  if (status === 429 || code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') {
    return new AppError('validation', { userMessage: 'Muitas tentativas. Aguarde alguns instantes antes de tentar novamente.', technical: message, cause: error });
  }
  if (message && (code === 'P0001' || code === '23514')) {
    let userMessage = businessMessages.has(message) ? message : undefined;
    if (/^O pagamento ultrapassa o valor a pagar\. Saldo disponível: R\$ \d+(\.\d+)?\.?$/.test(message) ||
        /^Limite de \d+ veículos do plano atingido\.$/.test(message)) userMessage = message;
    if (message.startsWith('Pagamentos pagos (') || message === 'A negociação é finalizada quando os pagamentos confirmados cobrem o valor.') {
      userMessage = 'Ainda há saldo a receber. Confirme os pagamentos restantes para concluir a venda.';
    }
    if (message === 'Negociação perdida não recebe pagamento. Reabra a negociação antes.') {
      userMessage = 'Esta negociação está encerrada e não recebe novos pagamentos.';
    }
    if (message === 'Transição de pagamento inválida') {
      userMessage = 'Este pagamento já mudou de status. Atualize a lista antes de tentar novamente.';
    }
    if (userMessage) return new AppError('conflict', { userMessage, technical: message, cause: error });
  }
  if (code === '55P03') {
    return new AppError('conflict', { userMessage: 'Outra operação está atualizando este veículo. Tente novamente em instantes.', technical: message, cause: error });
  }

  // Sem linha em .single() → PGRST116
  if (code === 'PGRST116') {
    return new AppError('not_found', { technical: message, cause: error });
  }
  // Violações de constraint do Postgres
  if (code === '23505') {
    return new AppError('conflict', {
      userMessage: /(?:vehicles.*plate|plate.*vehicles)/i.test(message ?? '')
        ? 'Placa já cadastrada. Confira a placa ou procure o veículo no estoque.'
        : 'Já existe um registro com esses dados.',
      technical: message,
      cause: error,
    });
  }
  if (code === '23503') {
    return new AppError('conflict', {
      userMessage: 'Não é possível concluir: existem registros vinculados.',
      technical: message,
      cause: error,
    });
  }
  // RLS / permissão
  if (code === '42501' || status === 403 || /row.level security policy/i.test(message ?? '')) {
    return new AppError('forbidden', { technical: message, cause: error });
  }
  if (status === 401 || code === 'PGRST301' || code === 'session_expired') {
    return new AppError('auth', { technical: message, cause: error });
  }
  if (status === 404) {
    return new AppError('not_found', { technical: message, cause: error });
  }
  if (message && /fetch|network|Failed to fetch|timeout/i.test(message)) {
    return new AppError('network', { technical: message, cause: error });
  }

  return new AppError('unknown', { technical: message, cause: error });
}

/** Extrai uma mensagem segura e usa a ação da tela quando a causa é desconhecida. */
export function toUserMessage(error: unknown, fallback = DEFAULT_USER_MESSAGE.unknown): string {
  const normalized = normalizeSupabaseError(error);
  return normalized.userMessage === DEFAULT_USER_MESSAGE.unknown ? fallback : normalized.userMessage;
}

/** Respostas de funções legadas podem incluir detalhes internos em `error`. */
export async function toFunctionUserMessage(error: unknown, fallback: string, responseError?: unknown): Promise<string> {
  const original = error instanceof AppError ? error.cause : error;
  const context = (original as { context?: unknown } | null)?.context;
  const response = context instanceof Response ? context : null;
  const body = response && !response.bodyUsed ? await response.clone().json().catch(() => null) : null;
  const message: unknown = responseError ?? body?.error;

  if (typeof message === 'string') {
    if (functionMessages.has(message)) return message;
    if (message.startsWith('Cobrança criada, mas não foi registrada:')) {
      return 'A cobrança foi criada, mas falta confirmar o registro. Confira o histórico antes de gerar outra.';
    }
    if (message.startsWith('Pagamento registrado, mas a renovação falhou:')) {
      return 'O pagamento foi registrado. Confira a assinatura antes de tentar renovar novamente.';
    }
    if (/^(Status atualizado|Renovação concluída|Acesso marcado|Implantação concluída|Concessionária provisionada|Link gerado), mas /.test(message)) {
      return 'A ação foi realizada, mas o histórico não foi atualizado. Confira o resultado antes de repetir.';
    }
  }

  return toUserMessage(response ? { status: response.status } : error, fallback);
}
