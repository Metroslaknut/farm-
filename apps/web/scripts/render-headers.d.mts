export const THIRD_PARTY_CONNECT: string[];
export const THIRD_PARTY_FRAMES: string[];
export const ANY_STREAM_HOST: string;
export function streamHostOf(customerCode: string | undefined): string;
export function originOf(url: string | undefined, label: string): string | null;
export function inlineScriptHashes(html: string): string[];
export function buildCsp(options: {
  apiOrigin: string | null;
  mediaHosts?: string[];
  scriptHashes?: string[];
}): string;
export function buildHeaders(options: {
  html: string;
  apiBase?: string | undefined;
  mediaHosts?: string[] | undefined;
  /** CLOUDFLARE_STREAM_CUSTOMER_CODE: narrows the Stream wildcard to this deployment's host. */
  streamCustomerCode?: string | undefined;
}): {
  headers: string;
  redirects: string;
  csp: string;
  /** The `/*` security headers plus `Cache-Control: no-cache`, for pages the web Worker builds itself. */
  workerHeaders: Record<string, string>;
};
