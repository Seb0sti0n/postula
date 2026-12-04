'use client';

import { useState } from 'react';
import {
  NUMBER_LIMITS,
  TEXT_MAX,
  parseCodes,
  type Qualifications,
} from '@/lib/qualifications';

const INPUT =
  'min-h-12 w-full rounded-lg border border-gray-400 px-3 py-2 user-invalid:border-red-700 dark:user-invalid:border-red-400';

const NUMBERS = [
  ['yearsExperience', 'Años de experiencia (0 a 100)'],
  ['assetsCop', 'Activos totales en pesos (COP)'],
  [
    'liquidityRatio',
    'Índice de liquidez (activo corriente / pasivo corriente)',
  ],
  ['debtRatio', 'Nivel de endeudamiento en % (0 a 1000)'],
  ['teamSize', 'Personas en tu equipo'],
] as const;

export function QualificationsFields({
  value,
  onChange,
}: {
  value: Qualifications;
  onChange: (q: Qualifications) => void;
}) {
  // Kept as typed: re-joining the parsed codes would eat a trailing comma.
  const [codes, setCodes] = useState(value.rupCodes.join(', '));
  const { ignored } = parseCodes(codes);
  return (
    <div className="space-y-4 pt-4">
      <fieldset className="space-y-1">
        <legend className="font-semibold">¿Estás inscrito en el RUP?</legend>
        {(
          [
            ['Sí', true],
            ['No', false],
            ['Sin responder', null],
          ] as const
        ).map(([label, v]) => (
          <label
            key={label}
            className="mr-4 inline-flex min-h-12 items-center gap-2"
          >
            <input
              type="radio"
              name="rup"
              checked={value.rupRegistered === v}
              onChange={() => onChange({ ...value, rupRegistered: v })}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <div className="space-y-1">
        <label htmlFor="rup-codes" className="block font-semibold">
          Códigos UNSPSC de tu RUP (6 u 8 dígitos, separados por comas)
        </label>
        <input
          id="rup-codes"
          type="text"
          value={codes}
          onChange={(e) => {
            setCodes(e.target.value);
            onChange({ ...value, rupCodes: parseCodes(e.target.value).codes });
          }}
          maxLength={400}
          className={INPUT}
        />
        {ignored.length > 0 && (
          <p
            aria-live="polite"
            className="text-sm text-gray-600 dark:text-gray-400"
          >
            No se tendrán en cuenta: {ignored.join(', ')}
          </p>
        )}
      </div>

      {NUMBERS.map(([key, label]) => (
        <div key={key} className="space-y-1">
          <label htmlFor={key} className="block font-semibold">
            {label}
          </label>
          <input
            id={key}
            type="number"
            min={0}
            max={NUMBER_LIMITS[key].max}
            step={NUMBER_LIMITS[key].int ? 1 : 'any'}
            value={value[key] ?? ''}
            onChange={(e) =>
              onChange({
                ...value,
                [key]: e.target.value === '' ? null : Number(e.target.value),
              })
            }
            className={INPUT}
          />
        </div>
      ))}

      {(
        [
          ['pastContracts', 'Contratos anteriores relevantes'],
          ['certifications', 'Certificaciones (ISO, etc.)'],
        ] as const
      ).map(([key, label]) => (
        <div key={key} className="space-y-1">
          <label htmlFor={key} className="block font-semibold">
            {label}
          </label>
          <textarea
            id={key}
            rows={3}
            maxLength={TEXT_MAX[key]}
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            className={INPUT}
          />
        </div>
      ))}
    </div>
  );
}
