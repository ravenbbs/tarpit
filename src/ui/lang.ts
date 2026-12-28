import type { Msg } from '../compiler/diag';

export type Lang = 'es' | 'en';
const listeners: (() => void)[] = [];

/** localStorage puede no existir o lanzar dentro de un marco aislado. */
export const store = {
  get(k: string): string | null { try { return localStorage.getItem('tarpit:' + k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem('tarpit:' + k, v); } catch { /* sin memoria */ } },
};
export let lang: Lang = (store.get('lang') as Lang) || (navigator.language.startsWith('es') ? 'es' : 'en');
document.documentElement.lang = lang;

export const tr = (es: string, en: string) => (lang === 'es' ? es : en);
export const say = (m: Msg) => m[lang];
export const onLang = (f: () => void) => { listeners.push(f); };
export function toggleLang(): void {
  lang = lang === 'es' ? 'en' : 'es';
  document.documentElement.lang = lang;
  store.set('lang', lang);
  listeners.forEach((f) => f());
}
