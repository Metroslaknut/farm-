import { useEffect } from 'react';

const SITE = 'FARM+';

/**
 * The browser tab title (`<title> · FARM+`) and the meta description of a page, for search engines and shared links.
 * Both go back to what they were when the page unmounts.
 */
export function usePageMeta(title: string | undefined, description?: string): void {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = `${title} · ${SITE}`;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const created = !meta;
    const previous = meta?.content;
    if (description) {
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'description';
        document.head.appendChild(meta);
      }
      meta.content = description.slice(0, 160);
    }
    return () => {
      document.title = before;
      if (!description || !meta) return;
      if (created) meta.remove();
      else meta.content = previous ?? '';
    };
  }, [title, description]);
}
