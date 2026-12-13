// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_QUALIFICATIONS } from '@/lib/qualifications';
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
const search = () =>
  screen.getByRole('searchbox', { name: 'Busca tu actividad, hasta tres' });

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
    expect(onSubmit).toHaveBeenCalledWith(
      {
        categoryIds: ['aseo'],
        description: '',
        departments: [],
        minCop: 50_000_000,
        maxCop: 500_000_000,
      },
      EMPTY_QUALIFICATIONS,
    );
  });

  it('department checkboxes appear only after Elegir departamentos', async () => {
    const { user } = setup();
    expect(screen.queryByLabelText('Meta')).toBeNull();
    expect(
      (screen.getByLabelText('Todo el país') as HTMLInputElement).checked,
    ).toBe(true);
    await user.click(screen.getByLabelText('Elegir departamentos'));
    expect(screen.getByLabelText('Meta')).toBeTruthy();
  });

  it('going back to Todo el país submits no departments', async () => {
    const { user, onSubmit } = setup({ categoryIds: ['aseo'] });
    await user.click(screen.getByLabelText('Elegir departamentos'));
    await user.click(screen.getByLabelText('Meta'));
    await user.click(screen.getByLabelText('Todo el país'));
    await user.click(submit());
    expect(onSubmit.mock.calls[0]![0].departments).toEqual([]);
  });

  it('a profile saved with departments opens on Elegir departamentos', () => {
    setup({ categoryIds: ['aseo'], departments: ['Meta'] });
    expect(
      (screen.getByLabelText('Elegir departamentos') as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect((screen.getByLabelText('Meta') as HTMLInputElement).checked).toBe(
      true,
    );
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
    expect(onSubmit).toHaveBeenCalledWith(
      {
        categoryIds: ['software'],
        description: 'hacemos apps',
        departments: ['Huila'],
        minCop: null,
        maxCop: 50_000_000,
      },
      EMPTY_QUALIFICATIONS,
    );
  });

  it('Enter in the search box does not submit the form', async () => {
    const { user, onSubmit } = setup({ categoryIds: ['aseo'] });
    await user.type(search(), 'soft{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('removing a chip moves focus to the search box', async () => {
    const { user } = setup({ categoryIds: ['aseo'] });
    await user.click(
      screen.getByRole('button', { name: 'Quitar Aseo y limpieza' }),
    );
    expect(document.activeElement).toBe(search());
  });

  it('the limit hint and empty result are polite live regions', async () => {
    const { user } = setup();
    expect(
      screen.getByText('Elige hasta 3 actividades.').getAttribute('aria-live'),
    ).toBe('polite');
    await user.type(search(), 'zzzz');
    expect(
      screen
        .getByText('No encontramos esa actividad.')
        .closest('[aria-live="polite"]'),
    ).toBeTruthy();
  });

  it('the optional section is collapsed and labelled', () => {
    setup();
    const details = document.getElementById('mejora') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe(
      'Mejora tus resultados (opcional)',
    );
    expect(
      screen.getByText(
        'Estos datos se guardan solo en este navegador y se envían con tus preguntas al chat.',
      ),
    ).toBeTruthy();
  });

  it('submits the qualifications with the profile', async () => {
    const { user, onSubmit } = setup({ categoryIds: ['aseo'] });
    await user.type(screen.getByLabelText(/Años de experiencia/), '5');
    await user.type(
      screen.getByLabelText(/Códigos UNSPSC/),
      '43211500, 81111500',
    );
    await user.click(screen.getByLabelText('Sí'));
    await user.click(submit());
    expect(onSubmit.mock.calls[0]![1]).toEqual({
      rupRegistered: true,
      rupCodes: ['43211500', '81111500'],
      yearsExperience: 5,
      pastContracts: '',
      assetsCop: null,
      liquidityRatio: null,
      debtRatio: null,
      teamSize: null,
      certifications: '',
    });
  });

  it('opens the optional section when a field inside it is invalid', async () => {
    const { user, onSubmit } = setup({ categoryIds: ['aseo'] });
    const details = document.getElementById('mejora') as HTMLDetailsElement;
    await user.type(screen.getByLabelText(/Años de experiencia/), '500');
    details.open = false;
    await user.click(submit());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(details.open).toBe(true);
  });

  it('lists the typed codes it will not use', async () => {
    const { user } = setup();
    await user.click(screen.getByText('Mejora tus resultados (opcional)'));
    await user.type(
      screen.getByLabelText(/Códigos UNSPSC/),
      '432115, abc, 1234',
    );
    expect(screen.getByText('No se tendrán en cuenta: abc, 1234')).toBeTruthy();
  });
});
