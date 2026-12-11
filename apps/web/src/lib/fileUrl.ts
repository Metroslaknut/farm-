const baseUrl = import.meta.env.VITE_API_BASE_URL ?? '';

/**
 * URL for a file the API serves itself (paths such as `/api/v1/animal-photos/…`); other URLs are returned unchanged.
 * A relative path must go to the API host: on the web host it would load the SPA's index.html (staging QA Q1).
 * Lives here, not in `src/api.ts`, because tests replace that module with a mock.
 */
export const apiFileUrl = (url: string): string => (url.startsWith('/') ? `${baseUrl}${url}` : url);
