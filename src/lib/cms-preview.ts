// A marketing email as a page to look at. An email made of blocks is put together
// here, close to what Salesforce sends. The page goes in a sandboxed frame, where
// nothing runs and nothing loads: its own rules say so before any of the email.

import { htmlSource, type Body, type Field } from './cms';

interface Block {
  definition?: string;
  attributes?: Record<string, unknown>;
  children?: Block[];
}
const text = (x: unknown) => (typeof x === 'string' ? x : '');
const quoted = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The address of a picture that is content itself. Its key says which. */
export const CMS = 'cms:';

/** `blockOf` finds a content block by key. Null: it's not there, or not read. */
export function htmlOf(body: Body, blockOf: (key: string) => Body | null = () => null): string {
  const raw = htmlSource(body);
  if (raw) return raw;
  const drawn = (b: Block, inside: readonly string[]): string => {
    const a = b.attributes ?? {};
    const kids = (b.children ?? []).map((c) => drawn(c, inside)).join('');
    const align = /^(?:left|right|center|justify)$/.test(text(a.align) || text(a['lightning:horizontalAlignment'])) ? text(a.align) || text(a['lightning:horizontalAlignment']) : 'left';
    const linked = (to: string, x: string) => (to ? `<a href="${quoted(to)}">${x}</a>` : x);
    switch ((b.definition ?? '').replace(/^\w+\//, '')) {
      case 'rootContentBlock':
        return `<div style="max-width:600px;margin:0 auto">${kids}</div>`;
      case 'section':
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${kids}</tr></table>`;
      case 'column':
        return `<td class="${a.stackOnMobile === false ? '' : 'stack'}" width="${Math.round(((Number(a.columnWidth) || 12) / 12) * 100)}%" valign="top" style="padding:8px">${kids}</td>`;
      case 'paragraph':
        return `<div style="margin:0 0 12px;text-align:${align}">${text(a.text)}</div>`;
      case 'heading': {
        const h = `h${Math.min(6, Math.max(1, Number(a.level) || 3))}`;
        return `<${h} style="margin:0 0 12px;text-align:${align}">${linked(text(a.url), text(a.text))}</${h}>`;
      }
      case 'image': {
        const info = (a.imageInfo ?? {}) as { altText?: string; url?: string; source?: { type?: string; ref?: unknown; url?: string } };
        const ref = info.source?.ref;
        const key = ref && typeof ref === 'object' ? text((ref as { contentKey?: string }).contentKey) : '';
        const fit = (a.imageFitConfig as { width?: { value?: number; unit?: string } } | undefined)?.width;
        const width = fit?.value && (fit.unit === '%' || fit.unit === 'px') ? `${Number(fit.value)}${fit.unit}` : '100%';
        const alt = typeof info.altText === 'string' ? ` alt="${quoted(info.altText)}"` : '';
        return `<div style="text-align:${align === 'left' ? 'center' : align};margin:0 0 12px">${linked(text(a.linkUrl), `<img src="${quoted(key ? CMS + key : text(ref) || text(info.source?.url) || text(info.url))}"${alt} style="width:${width};max-width:100%">`)}</div>`;
      }
      case 'actionButton':
        return `<div style="text-align:${align};margin:0 0 12px"><a href="${quoted(text(a.uri) || text(a.url))}" style="display:inline-block;padding:10px 20px;background:#0b5cab;color:#fff;border-radius:4px;text-decoration:none">${text(a.text)}</a></div>`;
      case 'divider':
        return '<hr style="border:0;border-top:1px solid #c9c9c9;margin:12px 0">';
      case 'html':
        return text(a.rawHtml);
      default: {
        const key = /"contentKey":"(MC[A-Za-z0-9]+)"/.exec(JSON.stringify(a))?.[1] ?? '';
        const inner = key && !inside.includes(key) ? blockOf(key) : null;
        if (inner) return drawn((inner['sfdc_cms:block'] ?? {}) as Block, [...inside, key]);
        return a['sfdc_cms:formInputLabelProperty']
          ? `<label style="display:block;margin:0 0 12px">${quoted(text(a['sfdc_cms:formInputLabelProperty']))}<br><input disabled style="width:100%;box-sizing:border-box"></label>`
          : `${kids || `<div style="margin:0 0 12px;padding:8px;border:1px dashed #999;color:#666">A block that can’t be shown here: ${quoted(b.definition ?? 'unknown')}</div>`}`;
      }
    }
  };
  const root = body['sfdc_cms:block'] as Block | undefined;
  return root?.children?.length ? drawn(root, []) : '';
}

/** Each merge field as its default, or its name in brackets when nothing else would show. */
export function filled(html: string, fields: readonly Field[]): string {
  const shown = new Map(fields.map((f) => [f.key, f.fallback || `[${f.label}]`]));
  return html
    .replace(/\{!\$?([^}]+)\}/g, (all, key: string) => (/^(?:brand|link|form|page)\b/.test(key) ? (key.startsWith('brand') ? '' : all) : quoted(shown.get(key) ?? shown.get(`$${key}`) ?? `[${key}]`)))
    .replace(/\{\{\{?[\s\S]*?\}\}\}?/g, (code) => (shown.has(code) ? quoted(shown.get(code)!) : /^\{+\s*\$link/.test(code) ? code : ''));
}

/** Every picture's address as the HTML has it: tags, backgrounds and styles. */
export function pictureAddresses(html: string): string[] {
  const out = new Set<string>();
  const live = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of live.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')|\sbackground\s*=\s*(?:"([^"]*)"|'([^']*)')|url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) {
    const at = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').trim();
    if (at && !/^data:|\{[!{]|\.(?:woff2?|ttf|otf|eot)\b/i.test(at)) out.add(at);
  }
  return [...out];
}

export const RULES = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/** Whether the email says how it looks on a dark screen. */
export const hasDark = (html: string) => /prefers-color-scheme\s*:\s*dark/i.test(html);

/**
 * The page for the frame. `pictures` has the ones that were loaded, by the address the
 * HTML has. Links keep their look and go nowhere.
 */
export function framePage(html: string, dark: boolean, pictures: ReadonlyMap<string, string> = new Map()): string {
  let body = html
    .replace(/(<a(?:rea)?\b[^>]*?\s)(?:xlink:)?href(\s*=)/gi, '$1data-to$2')
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, '')
    // The Mac's own setting doesn't decide which look shows: the page does.
    .replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_, which: string) => ((which.toLowerCase() === 'dark') === dark ? '(min-width: 0)' : '(max-width: 0)'));
  for (const [at, data] of pictures) body = body.split(at).join(data);
  const style = `:root{color-scheme:${dark ? 'dark' : 'light'}}body{margin:0;background:${dark ? '#1b1b1b' : '#fff'};font:14px/1.5 Arial,sans-serif;color:${dark ? '#eee' : '#111'}}:where(a[data-to]){color:${dark ? '#8ab4ff' : '#0b5cab'};text-decoration:underline}@media (max-width:480px){td.stack{display:block;width:auto}}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${RULES}"><style>${style}</style></head><body>${body}</body></html>`;
}

/** An SMS as its text: how many characters, and how many messages the phone company counts. */
export function smsParts(message: string): { characters: number; parts: number; unicode: boolean } {
  const GSM = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ^{}\\[~\]|€ÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà]*$/;
  const unicode = !GSM.test(message);
  // These take two places in the plain alphabet.
  const characters = unicode ? message.length : message.length + (message.match(/[\^{}\\[~\]|€]/g)?.length ?? 0);
  const [one, more] = unicode ? [70, 67] : [160, 153];
  return { characters, parts: characters <= one ? 1 : Math.ceil(characters / more), unicode };
}
