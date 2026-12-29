/** Not the code but the sign-in itself is over (the challenge expired, the account got locked): start again. */
export function mustSignInAgain(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    code === 'INVALID_TOKEN' ||
    code === 'INVALID_CREDENTIALS' ||
    (typeof code === 'string' && code.startsWith('ACCOUNT_'))
  );
}
