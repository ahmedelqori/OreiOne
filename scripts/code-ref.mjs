// Refreshes what the Marketing Code page knows about Salesforce's functions:
// their parameters, where they work and since when.
//
//   node scripts/code-ref.mjs <folder with the documentation pages>
//
// The folder has the pages of developer.salesforce.com as Markdown (each page's
// address with .md at its end): amp/ for AMPscript and hbs/ for Handlebars. The
// facts come from the pages. The words are ours: they stay as they are in
// src/lib/code-ref-*.ts, and a function without words is named here, to write.
// SSJS pages list their parameters in too many ways, so code-ref-ssjs.ts is
// kept by hand.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const docs = process.argv[2];
if (!docs) {
  console.error('Say where the documentation pages are: node scripts/code-ref.mjs <folder>');
  process.exit(1);
}
const lib = fileURLToPath(new URL('../src/lib/', import.meta.url));
const letter = (type) => {
  const t = type.toLowerCase().replace(/`/g, '');
  if (/ or |any|condition/.test(t)) return 'a';
  if (/variable|function/.test(t)) return 'v';
  if (/object|map/.test(t)) return 'o';
  if (/array|list/.test(t)) return 'l';
  if (/number|integer/.test(t)) return 'n';
  if (/bool/.test(t)) return 'b';
  return 's';
};

// The pages put it differently for these: the pairs that find a row come before the pairs that change it,
// or a value the pages call needed is left out by most code that works.
const AMP_PARAMS = {
  updatede: 'dataExt:s howManyToFind:n (column:s value:a)+',
  updatedata: 'dataExt:s howManyToFind:n (column:s value:a)+',
  upsertde: 'dataExt:s howManyToFind:n (column:s value:a)+',
  upsertdata: 'dataExt:s howManyToFind:n (column:s value:a)+',
  upsertmscrmrecord: 'entityName:s sortField:s sortType:s howManyToFind:n attribute:s value:a (more:a)+',
  buildrowsetfromjson: 'jsonData:s jsonPath:s emptyOnError:b?',
  buildrowsetfromxml: 'xmlData:s xPath:s emptyOnError:b?',
  contentimagebykey: 'imageKey:s otherImageKey:s?',
  contentimagebyid: 'imageId:s otherImageId:s?',
  cloudpagesurl: 'pageId:n (name:s value:a)*',
  micrositeurl: 'pageId:n (name:s value:a)*',
  getjwt: 'secret:s algorithm:s payload:s',
  getjwtbykeyname: 'keyName:s algorithm:s payload:s',
  invokeupdate: 'apiObject:o statusMessage:v errorCode:v options:o?',
  invokecreate: 'apiObject:o statusMessage:v errorCode:v options:o?',
  invokedelete: 'apiObject:o statusMessage:v errorCode:v options:o?',
  contentarea: 'contentAreaId:a region:s? failWhenMissing:b? errorMessage:s? statusCode:v?',
  contentareabyname: 'contentAreaName:s region:s? failWhenMissing:b? errorMessage:s? statusCode:v?',
  httpget: 'url:s continueOnError:b? emptyContent:n? statusCode:v?',
  httppost: 'url:s contentType:s content:s response:v? (headerName:s headerValue:s)*',
  httppost2: 'url:s contentType:s content:s errorStops:b? response:v? responseRows:v? (headerName:s headerValue:s)*',
  httppostwithretry: 'url:s contentType:s content:s retries:n? tryLater:b? errorStops:b? status:v? response:v? (headerName:s headerValue:s)*',
  retrievesalesforceobjects: 'objectName:s fields:s (field:s operator:s value:a)+',
  updatesinglesalesforceobject: 'objectName:s recordId:s (field:s value:a)+',
  concat: '(text:a)+',
  replacelist: 'text:s newText:s (oldText:s)+',
  wat: 'parameterSetKey:s (value:s)+',
  row: 'rows:r position:n',
  empty: 'value:a',
  isnull: 'value:a',
  regexmatch: 'text:s pattern:s returnValue:a (option:s)*',
  createsalesforceobject: 'objectName:s howManyFields:n (field:s value:a)+',
  rowcount: 'rows:r',
  field: 'row:w column:a failWhenMissing:b?',
  substring: 'text:s start:n length:n?',
  char: 'code:n howOften:n?',
  output: 'value:a',
  outputline: 'value:a',
  iif: 'condition:a whenTrue:a whenFalse:a',
  length: 'text:a',
  msg: 'zero:n',
  upsertcontact: 'channel:s attribute:s phoneNumber:a (name:s value:a)*',
  buildoptionlist: 'chosen:a (value:a text:a)+',
};

function ampParams(name, page) {
  const known = AMP_PARAMS[name.toLowerCase()];
  if (known !== undefined) return known;
  const fence = /## Syntax\s+```[a-z]*\n([\s\S]*?)```/.exec(page)?.[1] ?? '';
  const section = page.split('## Syntax')[1]?.split('\n## ')[0] ?? '';
  const facts = new Map([...section.matchAll(/^[-*] +`([^`]+)`[^(\n]*\(([^)]*)\):? *(Required)?/gm)].map((m) => [m[1].replace(/\d+$/, '').toLowerCase(), { type: letter(m[2]), needed: !!m[3] }]));
  const inside = fence.slice(fence.indexOf('(') + 1);
  const cut = inside.indexOf('[');
  const plain = (cut < 0 ? inside.replace(/\)[^)]*$/, '') : inside.slice(0, cut)).split(',').map((x) => x.trim()).filter(Boolean);
  const more = cut < 0 ? 0 : inside.slice(cut + 1).split(']')[0].split(',').map((x) => x.replace(/[^A-Za-z0-9]/g, '')).filter(Boolean).length;
  const one = (raw) => {
    const n = raw.replace(/\d+$/, '');
    const f = facts.get(n.toLowerCase());
    const text = /value$/i.test(n) ? 'a' : (f?.type ?? 's');
    return `${n.replace(/^(bool|enum)([A-Z])/, (_, __, c) => c.toLowerCase())}:${/^(start|end)?date$|^timeToConvert$|systemTime|dateString/i.test(n) ? 'd' : text}${!more && f && !f.needed ? '?' : ''}`;
  };
  const all = plain.map(one);
  if (!more) return all.join(' ');
  return [...all.slice(0, -more), `(${all.slice(-more).join(' ')})+`].join(' ');
}

function hbsParams(page) {
  const fence = (/## Syntax[\s\S]*?```[a-z]*\n([\s\S]*?)```/.exec(page)?.[1] ?? '').split('}}')[0];
  const rows = [...(page.split('## Parameters')[1] ?? '').split('\n## ')[0].split(/\n#{3}/)[0].matchAll(/^\| *`([^`]+)` *\| *([^|]+?) *\| *(Required)?/gm)];
  const out = [];
  for (const [, raw, type, needed] of rows) {
    if (raw.includes(',') || raw === '...') continue;
    const named = new RegExp(`(^|[\\s\\[])${raw}=`).test(fence);
    if (/^[A-Z_]+$/.test(raw) && named) continue;
    out.push(`${/^[A-Z_]+$/.test(raw) ? 'text' : raw}${named ? '=' : ''}:${letter(type)}${needed ? '' : '?'}`);
  }
  if (/\.\.\.\]/.test(fence) && !/=/.test(fence)) return '(value:a)*';
  return out.join(' ');
}
const HBS_PARAMS = {
  concat: '(value:a)+',
  set: '',
  hash: '',
  equals: 'value1:a value2:a compareAs:s?',
  isEmpty: 'input:a',
  not: 'value:a',
  dateDiff: 'date1:d date2:d interval:s version=:s?',
  dateAdd: 'date:d number:n interval:s',
  datePart: 'date:d datePart:s',
  regExMatch: 'text:s pattern:s returnValue:a explicitCapture=:b? ignoreCase=:b? ignorePatternWhitespace=:b? multiline=:b?',
};

const since = (page) => /became available[^.\n]*? in (?:Marketing Cloud Next in )?((?:Spring|Summer|Winter) ’\d\d)/.exec(page)?.[1] ?? '';

function refresh(file, folder, find, make) {
  const at = path.join(lib, file);
  const text = readFileSync(at, 'utf8');
  const [, head, body, tail] = /^([\s\S]*?String\.raw`\n)([\s\S]*?)(`;[\s\S]*)$/.exec(text);
  const names = readdirSync(path.join(docs, folder)).filter((f) => f.endsWith('.md'));
  const pages = new Map();
  for (const f of names) {
    const page = readFileSync(path.join(docs, folder, f), 'utf8');
    const name = find(f, page);
    if (name) pages.set(name.toLowerCase(), { page, slug: f.replace(/\.md$/, '') });
  }
  const seen = new Set();
  const lines = body.trimEnd().split('\n').map((line) => {
    const cells = line.split('|');
    const got = pages.get(cells[0].toLowerCase());
    seen.add(cells[0].toLowerCase());
    if (!got) {
      console.log(`${file}: the documentation has no page for ${cells[0]}`);
      return line;
    }
    return make(cells, got.page, got.slug).join('|');
  });
  for (const name of pages.keys()) if (!seen.has(name)) console.log(`${file}: ${name} is new. Write its line.`);
  writeFileSync(at, `${head}${lines.join('\n')}\n${tail}`);
}

const NOT_FUNCTIONS = /-(noun|nouns|verb)\.md$/;
refresh(
  'code-ref-amp.ts',
  'amp',
  (f, page) => (/^mc-ampscript-reference-/.test(f) && !NOT_FUNCTIONS.test(f) ? /^# ([A-Za-z0-9_]+)(?=\(|\s*$)/m.exec(page)?.[1] : undefined),
  (c, page, slug) => {
    const next = /Marketing Cloud Next<\/td>\s*<td>✅/.test(page) ? since(page) || 'yes' : '';
    return [c[0], c[1], ampParams(c[0], page), c[3], c[4], next, slug.replace('mc-ampscript-reference-', ''), c[7], c.slice(8).join('|')];
  },
);
refresh(
  'code-ref-hbs.ts',
  'hbs',
  (f) => (/^mcn-handlebars-reference-[a-z]+(-time)?-./.test(f) && !/reference-(index|date-time)\.md$/.test(f) ? f.replace(/\.md$/, '').split('-').pop() : undefined),
  (c, page, slug) => [c[0], c[1], HBS_PARAMS[c[0]] ?? hbsParams(page), c[3], c[4], since(page), slug.replace('mcn-handlebars-reference-', ''), c[7], c.slice(8).join('|')],
);
