import type { Config } from 'tailwindcss';
import { BREAKPOINTS } from './src/themes/breakpoints';

/**
 * Tailwind 3.4, added ALONGSIDE the existing CSS (src/styles/*.css and the per-area stylesheets) — not a rewrite.
 *  - `preflight` is off, so Tailwind never resets elements that the existing CSS already styles.
 *  - Semantic colours point at the existing `--ds-*` tokens (src/styles/tokens.css), so there is still ONE source of
 *    truth and light/dark keeps working through `light-dark()` + `data-theme`. Those tokens are opaque colours, so
 *    opacity modifiers (`bg-surface/50`) only work on the static scales (primary, gray).
 *  - `dark:` follows the same rule as the tokens: `<html data-theme="dark">`, or the OS when no choice is saved.
 *  - Never build class names from strings (`bg-${tone}-500`): Tailwind only finds classes written out in full.
 */
const px = (n: number) => `${n}px`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  corePlugins: { preflight: false },
  darkMode: [
    'variant',
    [
      '&:is([data-theme="dark"] *)',
      '@media (prefers-color-scheme: dark) { &:not([data-theme="light"] *) }',
    ],
  ],
  theme: {
    screens: {
      sm: px(BREAKPOINTS.sm),
      md: px(BREAKPOINTS.md),
      lg: px(BREAKPOINTS.lg),
      xl: px(BREAKPOINTS.xl),
      '2xl': '1440px',
    },
    extend: {
      colors: {
        /** FARM+ green (#4f7f1c = 600: buttons and links, AA on white; 500 = lines and icons). */
        primary: {
          50: '#f3f8ec',
          100: '#e3efd3',
          200: '#c8e0a9',
          300: '#a5cc76',
          400: '#84b64b',
          500: '#629d23',
          600: '#4f7f1c',
          700: '#426b17',
          800: '#365615',
          900: '#2e4714',
          DEFAULT: 'var(--ds-primary)',
          foreground: 'var(--ds-on-primary)',
        },
        background: 'var(--ds-bg)',
        surface: { DEFAULT: 'var(--ds-surface)', 2: 'var(--ds-surface-2)' },
        border: { DEFAULT: 'var(--ds-border)', strong: 'var(--ds-border-strong)' },
        foreground: 'var(--ds-text)',
        muted: 'var(--ds-text-muted)',
        link: 'var(--ds-link)',
        focus: 'var(--ds-focus)',
        success: {
          DEFAULT: 'var(--ds-success-fg)',
          soft: 'var(--ds-success-bg)',
          border: 'var(--ds-success-border)',
        },
        warning: {
          DEFAULT: 'var(--ds-warning-fg)',
          soft: 'var(--ds-warning-bg)',
          border: 'var(--ds-warning-border)',
        },
        danger: {
          DEFAULT: 'var(--ds-danger-fg)',
          soft: 'var(--ds-danger-bg)',
          border: 'var(--ds-danger-border)',
        },
        info: {
          DEFAULT: 'var(--ds-info-fg)',
          soft: 'var(--ds-info-bg)',
          border: 'var(--ds-info-border)',
        },
      },
      fontFamily: {
        sans: [
          'Barlow',
          '"Noto Sans Thai"',
          'system-ui',
          '-apple-system',
          '"Segoe UI"',
          'sans-serif',
        ],
      },
      boxShadow: {
        /** White card on the grey canvas: soft, borderless. */
        card: 'var(--ds-shadow-card)',
        'card-hover': 'var(--ds-shadow-md)',
      },
      spacing: { sidebar: '16rem', topbar: '4rem', touch: '2.75rem' },
      minHeight: { touch: '2.75rem' },
      minWidth: { touch: '2.75rem' },
    },
  },
} satisfies Config;
