// Site-wide color themes. Each sets the same color variables the whole UI uses.
// The current look ("speakeasy") is the default and lives in styles.css @theme.
export const THEMES = [
  { id: 'speakeasy', name: 'Speakeasy', blurb: 'Black, oxblood and gold', swatch: ['#14110F', '#5B1A22', '#C9A24B', '#F5EEDC'] },
  { id: 'midnight', name: 'Midnight', blurb: 'Navy and silver', swatch: ['#0B1020', '#243A66', '#C7D0DD', '#F3F5F9'] },
  { id: 'emerald', name: 'Emerald', blurb: 'Deep green and gold', swatch: ['#0B1611', '#1E4A37', '#D4AF37', '#F5F1E4'] },
  { id: 'rose', name: 'Rosé', blurb: 'Plum and rose gold', swatch: ['#170E14', '#6E2F4B', '#E7B3A1', '#FBF1EC'] },
] as const;

export type ThemeId = (typeof THEMES)[number]['id'];
const KEY = 'pb_theme';

export function applyTheme(id: string | undefined | null) {
  const t = THEMES.some((x) => x.id === id) ? (id as ThemeId) : 'speakeasy';
  const el = document.documentElement;
  if (t === 'speakeasy') delete el.dataset.theme; else el.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch {}
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEMES.find((x) => x.id === t)!.swatch[0]);
}
