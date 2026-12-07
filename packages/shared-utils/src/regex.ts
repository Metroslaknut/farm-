/** Escape a user-supplied string so it matches literally inside a RegExp (or a MongoDB `$regex`). */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
