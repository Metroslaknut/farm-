const NOTICE_KEY = 'farmplus.mfaNotice.';

/** "No more codes at sign-in" is shown once per person in this browser; with storage blocked, never. */
export const mfaNotice = {
  isNew(userId: string): boolean {
    try {
      return localStorage.getItem(NOTICE_KEY + userId) !== '1';
    } catch {
      return false;
    }
  },
  markSeen(userId: string): void {
    try {
      localStorage.setItem(NOTICE_KEY + userId, '1');
    } catch {
      /* storage blocked: nothing to remember */
    }
  },
};
