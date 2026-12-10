import { ValueTransformer } from 'typeorm';

/**
 * PostgreSQL renvoie les colonnes BIGINT sous forme de chaîne.
 * Les montants sont des entiers en francs CFA (XOF n'a pas de centimes),
 * on les convertit donc en `number` côté application.
 */
export const bigintTransformer: ValueTransformer = {
  to: (value?: number | null) => value,
  from: (value?: string | number | null) =>
    value === null || value === undefined ? value : Number(value),
};
