/** Code PostgreSQL d'une violation de contrainte d'unicité */
const UNIQUE_VIOLATION = '23505';

/**
 * Vrai si l'erreur vient d'une contrainte UNIQUE. TypeORM range le code tantôt à la racine,
 * tantôt dans driverError selon la version : on lit les deux emplacements.
 */
export function isUniqueViolation(error: unknown): boolean {
  const candidate = error as { code?: string; driverError?: { code?: string } } | undefined;
  const code = candidate?.driverError?.code ?? candidate?.code;
  return code === UNIQUE_VIOLATION;
}
