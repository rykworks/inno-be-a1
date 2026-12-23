function hasUniqueSqlState(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'sqlState' in value &&
    value.sqlState === '23505'
  );
}

export function isPgUniqueViolation(error: unknown): boolean {
  if (hasUniqueSqlState(error)) {
    return true;
  }

  return (
    typeof error === 'object' &&
    error !== null &&
    'cause' in error &&
    hasUniqueSqlState(error.cause)
  );
}
