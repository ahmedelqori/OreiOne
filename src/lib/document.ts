// Documents the app saves: a page that opens in any browser and in Word, and prints.

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const htmlTable = (head: readonly string[], rows: readonly (string | number | null)[][]) =>
  `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(String(c ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

/** `body` is HTML: escape what goes in it. */
export const htmlPage = (title: string, body: string) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:14px/1.5 -apple-system,"Segoe UI",Arial,sans-serif;color:#1d1d1f;max-width:1200px;margin:40px auto;padding:0 24px}
h1{font-size:26px;margin:0}h2{font-size:17px;margin:32px 0 10px}p{margin:6px 0}.quiet{color:#6e6e73}.note,td{white-space:pre-wrap}img{display:block;max-width:100%;margin:0 0 16px;border:1px solid #d9d9de}
table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{text-align:left;vertical-align:top;padding:7px 10px 7px 0;border-bottom:1px solid #d9d9de;overflow-wrap:anywhere}th{font-weight:600}
@media print{body{margin:0;padding:0;max-width:none}thead{display:table-header-group}tr{break-inside:avoid}}
</style></head><body>
${body}
</body></html>
`;
