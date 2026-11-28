import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicHome } from './PublicHome';

vi.mock('../../contexts/CompanyContext', () => ({ useCompany: () => ({ company: null }) }));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({
            data: [
              { id: 'car', brand: 'Porsche', model: 'Cayenne Híbrido', year: 2024, sale_price: 100000 },
              { id: 'other', brand: 'Porsche', model: '911', year: 2024, sale_price: 200000 },
            ],
          }),
        }),
      }),
    }),
  },
}));
vi.mock('../../services/storage.service', () => ({ thumbUrl: (url: string) => url }));

afterEach(cleanup);

function VehicleDetailsStub() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Voltar</button>;
}

it('finds a vehicle across brand and model and keeps the search after going back', async () => {
  render(
    <MemoryRouter initialEntries={['/estoque']}>
      <Routes>
        <Route path="/estoque" element={<PublicHome />} />
        <Route path="/vehicles/:id" element={<VehicleDetailsStub />} />
      </Routes>
    </MemoryRouter>
  );

  const vehicle = { name: /Porsche Cayenne Híbrido/ };
  await screen.findByRole('link', vehicle);
  const search = screen.getByRole('textbox', { name: /buscar veículos/i });
  fireEvent.change(search, { target: { value: ' Porsche  Cayenne Hibrido ' } });

  fireEvent.click(await screen.findByRole('link', vehicle));
  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

  expect(screen.getByRole('textbox', { name: /buscar veículos/i })).toHaveValue(' Porsche  Cayenne Hibrido ');
  expect(await screen.findByRole('link', vehicle)).toBeVisible();
});


it('keeps the complete price range on return and clears it in one action', async () => {
  render(
    <MemoryRouter initialEntries={['/estoque']}>
      <Routes>
        <Route path="/estoque" element={<PublicHome />} />
        <Route path="/vehicles/:id" element={<VehicleDetailsStub />} />
      </Routes>
    </MemoryRouter>
  );

  const vehicle = { name: /Porsche Cayenne Híbrido/ };
  const other = { name: /Porsche 911/ };
  await screen.findByRole('link', other);
  const range = screen.getAllByRole('button', { name: 'R$ 80–150 mil' })[0];
  fireEvent.click(range);
  await waitFor(() => expect(screen.queryByRole('link', other)).toBeNull());

  fireEvent.click(screen.getByRole('link', vehicle));
  fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

  expect(await screen.findByRole('link', vehicle)).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('link', other)).toBeNull());
  expect(screen.getAllByRole('spinbutton', { name: 'Mínimo' })[0]).toHaveValue(80000);
  expect(screen.getAllByRole('spinbutton', { name: 'Máximo' })[0]).toHaveValue(150000);

  fireEvent.click(screen.getAllByRole('button', { name: 'Limpar filtros' })[0]);
  expect(await screen.findByRole('link', other)).toBeVisible();
});
