// What the people behind a website need to send to a form handler: its fields as HTML, and the code for a server.

import type { Identifier, Identifying } from './form-desk';
import type { Question } from './form-desk-try';
import { esc } from './migration-flow';
import { LONGEST_ANSWER } from './migration-forms';

/** Two hyphens end a comment. */
const remark = (s: string) => `<!-- ${s.replace(/-{2,}/g, '-').replace(/[<>]/g, '')} -->`;
const js = (s: string) => JSON.stringify(s).replaceAll('</', '<\\/');

export function fieldHtml(q: Question): string {
  const id = `f-${q.name.replace(/\W/g, '-')}`;
  const must = q.required ? ' required' : '';
  const label = `<label for="${esc(id)}">${esc(q.label)}${q.required ? ' *' : ''}</label>`;
  const name = `id="${esc(id)}" name="${esc(q.name)}"${must}`;
  if (q.kind === 'box') return `  <p><input type="checkbox" ${name} value="${esc(q.yes)}"> ${label}</p>`;
  if (q.kind === 'choice' || q.kind === 'choices')
    return [`  <p>${label}<br>`, `    <select ${name}${q.kind === 'choices' ? ' multiple' : ''}>`, ...(q.kind === 'choice' ? ['      <option value="">Choose…</option>'] : []), ...q.options.map((o) => `      <option value="${esc(o)}">${esc(o)}</option>`), '    </select></p>'].join('\n');
  const type = { email: 'email', date: 'date', number: 'number', text: 'text' }[q.kind];
  return `  <p>${label}<br>\n    <input type="${type}" ${name}${type === 'text' || type === 'email' ? ` maxlength="${LONGEST_ANSWER}"` : ''}></p>`;
}
export const hiddenHtml = (input: string, x: Pick<Identifier, 'value' | 'campaign'>) => `<input type="hidden" name="${esc(input)}" value="${esc(x.value)}">${x.campaign ? ` ${remark(x.campaign.name)}` : ''}`;

/** The form for the page. The two snippets only Salesforce has go where the comments say. */
export function formHtml(questions: readonly Question[], ids: Identifying | null, chosen: string): string {
  const one = ids?.values.find((v) => v.value === chosen);
  return [
    remark('1. Paste the Tracking Script here. In Salesforce: open the form handler, section Code Snippet.'),
    '',
    remark('2. Paste the Form Attributes here, in place of the lines that open and close the form. They say where it goes.'),
    '<form>',
    ...questions.flatMap((q) => (q.identifies ? [`  ${remark('Which form this is. Every page has its own value.')}`, `  ${hiddenHtml(q.name, one ?? { value: chosen, campaign: null })}`] : [fieldHtml(q)])),
    '  <p><button type="submit">Send</button></p>',
    '</form>',
  ].join('\n');
}

/** The code for a server of the website: a browser can't use the address alone, it needs a sign-in. */
export const serverJs = (address: string, questions: readonly Question[]) => `// For a server (Node 18 or newer). Never in a page: the token would be public.
// site: your website's address. It has to be on the org's CORS list, in Setup.
export async function sendToSalesforce(answers, { token, site }) {
  const names = ${js(questions.map((q) => q.name).join(' '))}.split(' ');
  // Only the names the form handler knows. A box nobody ticked isn't sent.
  const formData = Object.fromEntries(names.filter((n) => answers[n] !== undefined).map((n) => [n, String(answers[n])]));
  const answer = await fetch(${js(address)}, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: \`Bearer \${token}\`, Origin: site, Referer: site },
    body: JSON.stringify({ formData, uniqueId: crypto.randomUUID() }),
  });
  const said = await answer.json().catch(() => null);
  // isSuccess says it was received, not that it was saved: the flow runs after that.
  if (!answer.ok || said?.isSuccess === false) throw new Error(\`Salesforce refused it (\${answer.status}): \${JSON.stringify(said)}\`);
  return said;
}`;

export const WRONG_MOST = (identifier: string): string[] => [
  'A name spelled differently, also in upper or lower case. That answer is lost, and nobody is told.',
  ...(identifier ? [`${identifier} missing or misspelled: the submission isn’t counted for its form.`] : []),
  'A date that isn’t written like 2026-12-31.',
  `One answer over ${LONGEST_ANSWER.toLocaleString()} characters: Salesforce refuses the whole submission. Keep the maxlength.`,
  'A box nobody ticked sends nothing at all. That’s right: don’t send “no” in its place unless the flow expects it.',
  'The website’s address isn’t on the org’s CORS list, in Setup.',
];
