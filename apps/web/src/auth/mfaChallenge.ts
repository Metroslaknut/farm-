/**
 * The administrator's pending second step (short-lived, memory only: never storage or the URL). A reload loses it, so
 * a sign-in page shows the code box only while there is one.
 */
let pending: string | null = null;

export const mfaChallenge = {
  get: () => pending,
  set: (token: string) => {
    pending = token;
  },
  clear: () => {
    pending = null;
  },
};

/** Not the code but the sign-in itself is over (the challenge expired, the account got locked): start again. */
export function mustSignInAgain(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    code === 'INVALID_TOKEN' ||
    code === 'INVALID_CREDENTIALS' ||
    (typeof code === 'string' && code.startsWith('ACCOUNT_'))
  );
}
