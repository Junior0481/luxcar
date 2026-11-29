import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../contexts/AuthContext';
import { AuthLayout } from '../components/layouts/AuthLayout';
import { Login } from './Login';

const { signInWithPassword } = vi.hoisted(() => ({ signInWithPassword: vi.fn() }));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signInWithPassword,
    },
  },
}));
vi.mock('../components/ThemeToggle', () => ({ ThemeToggle: () => null }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('preserves the login form and reports rejected credentials', async () => {
  signInWithPassword.mockResolvedValueOnce({ error: { code: 'invalid_credentials' } });

  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/auth/login']}>
        <Routes>
          <Route element={<AuthLayout />}>
            <Route path="/auth/login" element={<Login />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );

  const email = await screen.findByLabelText('Email', { exact: true });
  fireEvent.change(email, { target: { value: 'piloto@example.com' } });
  fireEvent.change(screen.getByLabelText('Senha', { exact: true }), { target: { value: 'incorreta' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));

  expect(await screen.findByText(/E-mail ou senha incorretos/i)).toBeVisible();
  expect(screen.getByLabelText('Email', { exact: true })).toHaveValue('piloto@example.com');
});
