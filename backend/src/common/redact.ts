/**
 * Replaces the password in any `scheme://user:password@host` it finds, so error text can be logged without
 * leaking a connection string. Applied to everything the backend writes to its logs from a caught error.
 */
export function redactSecrets(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*):[^\s@/]+@/gi, '$1:***@');
}
