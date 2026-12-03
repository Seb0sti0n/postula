'use client';

import { useState } from 'react';
import { parseCodes, type Qualifications } from '@/lib/qualifications';

const INPUT = 'w-full rounded-lg border border-gray-400 px-3 py-2';

type NumberKey =
  'yearsExperience' | 'assetsCop' | 'liquidityRatio' | 'debtRatio' | 'teamSize';
const NUMBERS: {
  key: NumberKey;
  label: string;
  max: number;
  step: number | 'any';
}[] = [
  {
    key: 'yearsExperience',
    label: 'Años de experiencia (0 a 100)',
    max: 100,
    step: 1,
  },
  {
    key: 'assetsCop',
    label: 'Activos totales en pesos (COP)',
    max: Number.MAX_SAFE_INTEGER,
    step: 1,
  },
  {
    key: 'liquidityRatio',
    label: 'Índice de liquidez (activo corriente / pasivo corriente)',
    max: Number.MAX_VALUE,
    step: 'any',
  },
  {
    key: 'debtRatio',
    label: 'Nivel de endeudamiento en % (0 a 1000)',
    max: 1000,
    step: 'any',
  },
  { key: 'teamSize', label: 'Personas en tu equipo', max: 100000, step: 1 },
];

export function QualificationsFields({
  value,
  onChange,
}: {
  value: Qualifications;
  onChange: (q: Qualifications) => void;
}) {
  // Kept as typed: re-joining the parsed codes would eat a trailing comma.
  const [codes, setCodes] = useState(value.rupCodes.join(', '));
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
          <label key={label} className="mr-4 inline-flex items-center gap-2">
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
          Códigos UNSPSC de tu RUP (8 dígitos, separados por comas)
        </label>
        <input
          id="rup-codes"
          type="text"
          value={codes}
          onChange={(e) => {
            setCodes(e.target.value);
            onChange({ ...value, rupCodes: parseCodes(e.target.value) });
          }}
          className={INPUT}
        />
      </div>

      {NUMBERS.map(({ key, label, max, step }) => (
        <div key={key} className="space-y-1">
          <label htmlFor={key} className="block font-semibold">
            {label}
          </label>
          <input
            id={key}
            type="number"
            min={0}
            max={max}
            step={step}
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
          ['pastContracts', 'Contratos anteriores relevantes', 1000],
          ['certifications', 'Certificaciones (ISO, etc.)', 500],
        ] as const
      ).map(([key, label, max]) => (
        <div key={key} className="space-y-1">
          <label htmlFor={key} className="block font-semibold">
            {label}
          </label>
          <textarea
            id={key}
            rows={3}
            maxLength={max}
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            className={INPUT}
          />
        </div>
      ))}
    </div>
  );
}
