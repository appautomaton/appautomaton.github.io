export const escapeHTML = value => String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
export const editorial = value => String(value??'').replace(/\s*[—–]\s*/g, ', ').replaceAll(';', ',').trim()
const paths={
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2.1 2.1m11.4 11.4 2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
 moon:'<path d="M16 3A9 9 0 1 0 21 17 9 9 0 0 1 16 3Z"/>',
 pause:'<path d="M9 5v14M15 5v14"/>',
 play:'<path d="m7 4 13 8-13 8Z"/>',
}
export function icon(name, cls='') { return `<svg class="icon ${cls}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>` }
export function logo() { return '<svg class="brand-mark" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true"><rect x="6" y="6" width="36" height="36" rx="10" fill="none" stroke="currentColor" stroke-width="4.5"/><circle class="brand-core" cx="24" cy="24" r="7.5" fill="currentColor"/></svg>' }
