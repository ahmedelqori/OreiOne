// Syntax colors for Marketing Cloud code: HTML, with AMPscript, SSJS, GTL and Handlebars in it.
// Like highlight.ts, it's a scanner that never fails.

import { pieces } from './amp-parse';
import { jsWords } from './code-check-ssjs';
import type { TokenKind } from './highlight';

type Add = (kind: TokenKind, text: string) => void;

const AMP_KEYWORDS = /^(set|var|if|then|elseif|else|endif|for|to|downto|do|next|and|or|not)$/i;
const AMP_PART = /\/\*[\s\S]*?(?:\*\/|$)|"[^"]*"?|'[^']*'?|@@?\w+|\[[^\]\n]*\]|\d+(?:\.\d+)?|[A-Za-z_][\w.]*|\s+|[^]/g;
const JS_KEYWORDS = /^(var|let|const|function|return|if|else|for|while|do|switch|case|default|break|continue|try|catch|finally|throw|new|delete|typeof|instanceof|in|of|this|void|with)$/;
const HTML_PART = /<!--[\s\S]*?(?:-->|$)|\{\{!--[\s\S]*?(?:--\}\}|$)|\{\{[\s\S]*?(?:\}\}\}?|$)|\{!\$?[\w.]+\}|<\/?[A-Za-z][\w:-]*|"[^"<>]*"|'[^'<>]*'|\/?>|[^<>{"']+|[^]/g;
const BRACE_PART = /"[^"]*"?|'[^']*'?|[#/^>&=]?[@$A-Za-z_][\w.$/-]*(=(?!=))?|\d+(?:\.\d+)?|\s+|[^]/g;

function amp(code: string, add: Add) {
  let after = '';
  for (const m of code.matchAll(AMP_PART)) {
    const w = m[0];
    const c = w[0];
    if (w.startsWith('/*')) add('c', w);
    else if (c === '"' || c === "'") add('s', w);
    else if (c === '@') add('v', w);
    else if (c === '[' && w.length > 1) add('t', w);
    else if (/\d/.test(c)) add('n', w);
    else if (/[A-Za-z_]/.test(c)) add(AMP_KEYWORDS.test(w) && !(after === '(' && /^(to|next)$/i.test(w)) ? 'k' : /^(true|false)$/i.test(w) ? 'b' : /^\s*\(/.test(code.slice(m.index + w.length, m.index + w.length + 20)) ? 'f' : 't', w);
    else add('', w);
    if (w.trim()) after = w;
  }
}

function js(code: string, add: Add) {
  let at = 0;
  const words = jsWords(code, 0, code.length);
  words.forEach((w, i) => {
    // Between two words is only space and comments.
    if (w.from > at) add(code.slice(at, w.from).trim() ? 'c' : '', code.slice(at, w.from));
    at = w.to;
    if (w.kind === 'str' || w.kind === 'template' || w.kind === 'regex') add('s', w.text);
    else if (w.kind === 'num') add('n', w.text);
    else if (w.kind === 'word') add(JS_KEYWORDS.test(w.text) && words[i - 1]?.text !== '.' ? 'k' : /^(true|false|null|undefined)$/.test(w.text) ? 'b' : words[i + 1]?.text === '(' ? 'f' : /^(Platform|DataExtension|Script|Variable|Request|Subscriber)$/.test(w.text) ? 't' : '', w.text);
    else add('', w.text);
  });
  if (at < code.length) add(code.slice(at).trim() ? 'c' : '', code.slice(at));
}

function braces(tag: string, add: Add) {
  const open = /^\{\{\{?~?/.exec(tag)![0];
  const close = /~?\}?\}\}$/.exec(tag)?.[0] ?? '';
  add('a', open);
  const inside = tag.slice(open.length, tag.length - close.length);
  if (inside[0] === '!') add('c', inside);
  else {
    let first = true;
    for (const m of inside.matchAll(BRACE_PART)) {
      const w = m[0];
      const c = w[0];
      if (c === '"' || c === "'") add('s', w);
      else if (/^\d/.test(w)) add('n', w);
      else if (/^[#/^>&=]?[@$A-Za-z_]/.test(w)) {
        const name = w.replace(/^[#/^>&=]/, '');
        const more = inside.slice(m.index + w.length).trim();
        add(w.endsWith('=') ? 't' : /^(#|\/|\^)/.test(w) || name === 'else' ? 'k' : /^(true|false|null|as)$/.test(name) ? 'b' : first && more && !more.startsWith('|') ? 'f' : 'v', w);
      } else add('', w);
      // The word after ( is a helper too.
      if (w.trim()) first = c === '(' || /^else$/.test(w);
    }
  }
  if (close) add('a', close);
}

function html(text: string, add: Add) {
  let inTag = false;
  for (const m of text.matchAll(HTML_PART)) {
    const w = m[0];
    if (w.startsWith('<!--') || w.startsWith('{{!')) add('c', w);
    else if (w.startsWith('{{')) braces(w, add);
    else if (w.startsWith('{!')) add('v', w);
    else if (/^<\/?[A-Za-z]/.test(w)) {
      add('k', w);
      inTag = true;
    } else if (w === '>' || w === '/>') {
      add(inTag ? 'k' : '', w);
      inTag = false;
    } else if (inTag && w.length > 1 && /^["']/.test(w)) {
      // Values can hold {{ }} too.
      const parts = w.split(/(\{\{[\s\S]*?\}\}\}?)/);
      parts.forEach((p, i) => p && (i % 2 ? braces(p, add) : add('s', p)));
    } else add('', w);
  }
}

export function marketing(text: string, add: Add) {
  // A script on its own, without tags.
  if (!/<script|%%[[=]|^\s*</i.test(text) && /\bPlatform\s*\.|\bScript\.Util\b|\bDataExtension\.Init\b/.test(text)) {
    js(text, add);
    return;
  }
  for (const p of pieces(text)) {
    const all = text.slice(p.from, p.to);
    if (p.kind === 'html') html(all, add);
    else if (p.kind === 'personal') add('v', all);
    else {
      const [open, code, close] = [text.slice(p.from, p.codeFrom), text.slice(p.codeFrom, p.codeTo), text.slice(p.codeTo, p.to)];
      add('a', open);
      if (p.kind === 'ssjs') js(code, add);
      else amp(code, add);
      if (close) add('a', close);
    }
  }
}
