// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ProfileForm } from './profile-form';

const categories = [
  { id: 'aseo', name: 'Aseo y limpieza', description: 'Servicios de aseo' },
  {
    id: 'electrico',
    name: 'Material eléctrico e iluminación',
    description:
      'Venta e instalación de luminarias y sistemas de energía solar',
  },
  { id: 'software', name: 'Software', description: 'Desarrollo' },
  { id: 'obras', name: 'Obras civiles', description: 'Vías' },
];
const departments = ['Meta', 'Huila'];

const setup = (initial?: Parameters<typeof ProfileForm>[0]['initial']) => {
  const onSubmit = vi.fn();
  render(
    <ProfileForm
      categories={categories}
      departments={departments}
      initial={initial}
      onSubmit={onSubmit}
    />,
  );
  return { onSubmit, user: userEvent.setup() };
};
const submit = () => screen.getByRole('button', { name: 'Ver procesos' });
const search = () => screen.getByRole('searchbox', { name: '¿Qué vendes?' });

describe('ProfileForm', () => {
  it('submit is disabled until an activity is picked', async () => {
    const { user } = setup();
    expect(submit()).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('button', { name: /Aseo y limpieza/ }));
    expect(submit()).toHaveProperty('disabled', false);
  });

  it('search ignores accents', async () => {
    const { user } = setup();
    await user.type(search(), 'energia');
    expect(
      screen.getByRole('button', { name: /Material eléctrico/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Aseo/ })).toBeNull();
  });

  it('a fourth activity cannot be picked', async () => {
    const { user } = setup();
    for (const n of ['Aseo', 'Material', 'Software']) {
      await user.click(screen.getByRole('button', { name: new RegExp(n) }));
    }
    expect(
      screen.getByRole('button', { name: /Obras civiles/ }),
    ).toHaveProperty('disabled', true);
    expect(screen.getByText('Máximo 3 actividades')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Quitar Software' }));
    expect(
      screen.getByRole('button', { name: /Obras civiles/ }),
    ).toHaveProperty('disabled', false);
  });

  it('submits the chosen budget range as minCop and maxCop', async () => {
    const { user, onSubmit } = setup();
    await user.click(screen.getByRole('button', { name: /Aseo/ }));
    await user.selectOptions(
      screen.getByLabelText('¿Qué tamaño de contrato puedes manejar?'),
      '$50 a $500 millones',
    );
    await user.click(submit());
    expect(onSubmit).toHaveBeenCalledWith({
      categoryIds: ['aseo'],
      description: '',
      departments: [],
      minCop: 50_000_000,
      maxCop: 500_000_000,
    });
  });

  it('Todo el país submits no departments', async () => {
    const { user, onSubmit } = setup({
      categoryIds: ['aseo'],
      departments: ['Meta'],
    });
    await user.click(screen.getByLabelText('Todo el país'));
    await user.click(submit());
    expect(onSubmit.mock.calls[0]![0].departments).toEqual([]);
  });

  it('pre-fills from initial', async () => {
    const { user, onSubmit } = setup({
      categoryIds: ['software'],
      description: 'hacemos apps',
      departments: ['Huila'],
      minCop: null,
      maxCop: 50_000_000,
    });
    expect(
      (
        screen.getByLabelText(
          /Cuéntanos con tus palabras/,
        ) as HTMLTextAreaElement
      ).value,
    ).toBe('hacemos apps');
    expect((screen.getByLabelText('Huila') as HTMLInputElement).checked).toBe(
      true,
    );
    await user.click(submit());
    expect(onSubmit).toHaveBeenCalledWith({
      categoryIds: ['software'],
      description: 'hacemos apps',
      departments: ['Huila'],
      minCop: null,
      maxCop: 50_000_000,
    });
  });
});
