/**
 * A guest who taps "Save post" signs in first; the post id waits here (this tab only) and the feed saves it once the
 * user is back signed in. Storage can be unavailable (private mode, blocked site data): then the save is simply lost
 * and the user taps again.
 */
const KEY = 'farmplus.pendingSave';

export function rememberPendingSave(postId: string): void {
  try {
    sessionStorage.setItem(KEY, postId);
  } catch {
    // storage unavailable: nothing to remember
  }
}

export function takePendingSave(): string | undefined {
  try {
    const id = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return id && /^[a-f0-9]{24}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
