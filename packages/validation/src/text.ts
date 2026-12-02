/**
 * User-authored text is stored and shown as plain text. Control characters (other than newline and tab) have no place
 * in it, and bidi override/isolate characters are used to spoof how text reads, so the schemas refuse both.
 */
// eslint-disable-next-line no-control-regex -- refusing control characters is the whole point of this pattern
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const BIDI = /[‪-‮⁦-⁩]/;

/** The validation message for text with refused characters (translated in @farmplus/i18n `validationMessages`). */
export const CONTROL_CHARS_MESSAGE = 'Contains characters that are not allowed';

/**
 * A `.refine()` predicate: true when the text has no control characters and, unless `allowBidi`, no bidi
 * override/isolate characters. Usage: `z.string().refine(noControlChars(), CONTROL_CHARS_MESSAGE)`.
 */
export function noControlChars(options: { allowBidi?: boolean } = {}): (value: string) => boolean {
  return (value) => !CONTROL.test(value) && (options.allowBidi === true || !BIDI.test(value));
}
