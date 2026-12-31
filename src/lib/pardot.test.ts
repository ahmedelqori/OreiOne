import { describe, expect, it } from 'vitest';
import { assetKey, type Asset } from './assets';
import { ACME_UNIT, acmePardot } from './mock-pardot';
import { emptyReading, handlerUrl, linksOf, readSaved, runState, savedText, useOf, type Reading, userName } from './pardot';
import { audit, isConsent, NOT_TRIED, pictureTrials, redirectTrials } from './pardot-audit';
import { addedSaid, addExport, inOrder, joinFiles, matchColumns, readExport, toAssets, when, type Export } from './pardot-csv';
import { detailCalls, DETAILS, FIRST_CALLS, isBudget, pardotError, readDetails, reader, readLists, type Get, type PardotAnswer } from './pardot-read';
import { auditReport, countKinds, findingRows } from './pardot-report';
import { REFS, WORDS } from './pardot-words';

const acme: Get = async (path) => acmePardot(path, ACME_UNIT);
const open = (get: Get = acme, most = 5000, stopped = () => false) => reader(get, { most, stopped, wait: async () => {} });
const ALL = DETAILS.map((d) => d.key);
const everything = async () => (await readDetails(open(), await readLists(open(), 'x'), ALL, { months: 12 })).reading;
const the = (r: Reading, kind: string, name: string): Asset => r.assets.find((a) => a.kind === kind && a.name === name)!;
const file = (name: string, text: string): Export => readExport(name, text)!;
const add = (r: Reading, e: Export) => addExport(r, e, e.kind!, matchColumns(e.columns, e.kind!));
const ok = (values: unknown[], more: object = {}): PardotAnswer => ({ status: 200, body: { nextPageToken: null, nextPageUrl: null, values, ...more }, cut: false, usage: null });

describe('reading the API', () => {
  it('reads the lists of everything, and one refusal hides nothing', async () => {
    const c = open();
    const r = await readLists(c, 'Mine');
    expect([r.name, r.edition]).toEqual(['Acme', 'Plus']);
    // The refused one was tried again with only its names.
    expect(c.meter).toMatchObject({ calls: FIRST_CALLS + 1, most: 25000 });
    expect(r.unread).toEqual([{ what: 'Dynamic content', why: expect.stringContaining('Pardot says: This API user lacks') }]);
    expect(r.from['dynamic-content']).toBeUndefined();
    const f = the(r, 'form', 'Contact us');
    expect(f).toMatchObject({ createdBy: 'Dana (dana.reyes)', uses: ['pardot:layout:1'] });
    expect([{ id: 7, firstName: 'Dana', username: 'dana.reyes@acme.example' }, { id: 8, firstName: 'Sam', username: 'sam@acme.example' }, { id: 9, username: 'kim@acme.example' }, { id: 10 }].map(userName)).toEqual(['Dana (dana.reyes)', 'Sam', 'kim', 'User 10']);
    expect(f.detail!.fields![2]).toMatchObject({ label: 'What is it about?', storedIn: 'Subject__c', type: 'dropdown', options: [] });
    const h = the(r, 'form-handler', 'Quote from the shop');
    expect(h).toMatchObject({ folder: 'Acme/Website', campaign: 'Website', detail: { url: 'https://go.acme.example/l/1/2023/h204' } });
    expect(h.detail!.fields!.map((x) => `${x.name} ${x.storedIn}`)).toContain('input_3 company');
    expect(the(r, 'email-template', 'Newsletter').lastUsedAt).toBe(the(r, 'email-sent', 'Newsletter May').lastUsedAt);
    expect(r.users!.filter((u) => u.gone).map((u) => u.name)).toEqual(['Kim (kim.old)']);
  });

  it('reads the details, and says how many calls they take', async () => {
    const lists = await readLists(open(), 'x');
    expect(detailCalls(lists, 'emails')).toBe(4);
    expect(detailCalls(lists, 'choices')).toBe(3);
    expect(detailCalls(lists, 'use')).toBeNull();
    const r = await everything();
    expect(r.details.sort()).toEqual([...ALL].sort());
    expect(the(r, 'list', 'WEB_Newsletter_2023').usage).toEqual({ members: 2300 });
    expect(the(r, 'form', 'Contact us').usage).toEqual({ submissions: 60, views: 700 });
    expect(the(r, 'form', 'Newsletter').usage).toEqual({ submissions: 0, views: 0 });
    expect(the(r, 'redirect', 'Shop from the flyer').usage).toEqual({ clicks: 48 });
    expect(the(r, 'email-template', 'Newsletter')).toMatchObject({ usage: { sent: 41434 }, detail: { text: 'Hello' } });
    expect(the(r, 'program', 'Welcome').uses).toEqual(['pardot:list:603', 'pardot:list:604']);
    expect(r.prospects).toMatchObject({ total: 2300, whole: true, optedOut: 256, lone: 192 });
    expect(the(r, 'field', 'Shoe size').usage).toEqual({ filled: 0 });
    // Pardot doesn't give these for many prospects at a time.
    expect(the(r, 'field', 'Interests').usage).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain('"prospectId"');
  });

  it('stops at the calls it may use, and keeps what it read', async () => {
    const lists = await readLists(open(), 'x');
    const { reading, ended } = await readDetails(open(acme, 6), lists, ['members', 'emails'], { months: 12 });
    expect(isBudget(ended)).toBe(true);
    expect(reading.assets.filter((a) => a.usage?.members !== undefined).length).toBeGreaterThan(0);
    expect(reading.details).not.toContain('emails');
    expect(reading.unread.at(-1)!.why).toContain('Stopped at the 6 calls');
  });

  it('counts use only since when it was read', async () => {
    const pages: unknown[] = [Array.from({ length: 1000 }, (_, i) => ({ id: 5000 - i, formId: 101, createdAt: '2026-05-01T10:00:00Z' }))];
    const get: Get = async (path) => (/visitor-activities/.test(path) ? ok((pages.shift() as unknown[]) ?? []) : acme(path));
    const lists = await readLists(open(), 'x');
    // The first call asks which account this is.
    const { reading } = await readDetails(open(get, 2), lists, ['use'], { months: 12 });
    expect(reading.counted).toEqual({ submissions: { since: '2026-05-01T10:00:00Z' } });
    expect(the(reading, 'form', 'Contact us').usage).toEqual({ submissions: 1000 });
  });

  it('follows the pages, and goes on by ID where Pardot’s own links end', async () => {
    const asked: string[] = [];
    const get: Get = async (path) => {
      asked.push(path);
      if (asked.length === 1) return ok([{ id: 1 }, { id: 2 }], { nextPageUrl: 'https://pi.pardot.com/api/v5/objects/lists?fields=id&nextPageToken=abc%3D' });
      if (asked.length === 2) return ok([{ id: 3 }, { id: 4 }]);
      return ok([{ id: 5 }]);
    };
    const rows = await open(get).all('objects/lists', 'id', { limit: 2 });
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
    expect(asked).toEqual(['/api/v5/objects/lists?fields=id&limit=2&orderBy=id', '/api/v5/objects/lists?fields=id&nextPageToken=abc%3D', '/api/v5/objects/lists?fields=id&limit=2&orderBy=id&idGreaterThan=4']);
  });

  it('waits and asks again when Pardot is busy, and stops when a sign-in is refused', async () => {
    let n = 0;
    const busy: Get = async () => (++n < 3 ? { status: 429, body: { code: 66, message: 'x' }, cut: false, usage: null } : ok([{ id: 1 }]));
    expect(await open(busy).all('objects/lists', 'id')).toHaveLength(1);
    let calls = 0;
    const refused: Get = async () => (calls++, { status: 401, body: { code: 184, message: 'access_token is invalid' }, cut: false, usage: null });
    await expect(readLists(open(refused), 'x')).rejects.toMatchObject({ name: '184' });
    expect(calls).toBe(1);
    expect(pardotError({ status: 400, body: { code: 122 }, cut: false }).message).toContain('tomorrow');
    await expect(open(acme, 10, () => true).one('/x')).rejects.toMatchObject({ kind: 'cancelled' });
  });

  it('reads details only in the account the lists came from', async () => {
    const lists = await readLists(open(), 'x');
    expect(lists.account).toBe('1');
    const asked: string[] = [];
    const other: Get = async (path) => {
      asked.push(path);
      return { status: 200, body: { id: 2, company: 'Acme Care' }, cut: false, usage: null };
    };
    await expect(readDetails(open(other), { ...lists, unit: 'unit-a' }, ['use', 'prospects'], { months: 12 })).rejects.toMatchObject({ message: expect.stringMatching(/from Acme \(business unit unit-a\).*Acme Care.*Nothing was read/) });
    expect(asked).toEqual(['/api/v5/objects/account?fields=id,company']);
    // A reading saved without it can't be checked.
    await expect(readDetails(open(), { ...lists, account: undefined }, ['use'], { months: 12 })).rejects.toMatchObject({ message: expect.stringContaining('read the lists again') });
    expect(readSaved(savedText(lists))!.account).toBe('1');
  });

  it('asks only for documented fields, and gives times with their offset', async () => {
    const asked: string[] = [];
    const get: Get = async (path) => (asked.push(path), acme(path));
    await readDetails(open(get), await readLists(open(get), 'x'), ['use'], { months: 12 });
    const of = (object: string) => asked.find((p) => p.includes(`/${object}?`))!;
    expect(of('users')).not.toContain('lastName');
    expect(of('form-handlers')).not.toContain('updatedAt');
    expect(of('dynamic-contents')).not.toContain('campaignId');
    expect(of('visitor-activities')).toMatch(/createdAtAfter=[\d-]+T[\d:]+-00:00&/);
  });

  it('doesn’t guess “Not sent” or “not dynamic” when only names came', async () => {
    const get: Get = async (path) => (/(list-emails|\/lists)\?fields=id,name,[a-z]+,/i.test(path) ? { status: 400, body: { code: 214, message: 'x' }, cut: false, usage: null } : acme(path));
    const { reading } = await readDetails(open(get), await readLists(open(get), 'x'), ALL, { months: 12 });
    const email = the(reading, 'email-sent', 'Newsletter May');
    expect([email.state, the(reading, 'list', 'WEB_Customers_dynamic').dynamic]).toEqual([undefined, undefined]);
    expect(useOf(email, reading, linksOf(reading))).toEqual({ use: 'unknown', why: 'Its state wasn’t read' });
    const a = audit(reading, 'en');
    expect(a.findings.some((f) => f.ref === 'L2')).toBe(false);
    expect(a.unchecked.find((u) => u.ref === 'L2')!.why).toContain('list emails couldn’t all be read');
  });

  it('doesn’t call a detail read when nothing of it came', async () => {
    const lists = await readLists(open(), 'x');
    const failing: Get = async (path) => (/visitor-activities|\/email-templates\/\d+\/stats/.test(path) ? { status: 400, body: { code: 57, message: 'x' }, cut: false, usage: null } : acme(path));
    const { reading } = await readDetails(open(failing), lists, ['use', 'sends', 'members'], { months: 12 });
    expect(reading.details).toEqual(['members']);
    expect(reading.unread.map((u) => u.what)).toContain('Views, submissions and clicks');
  });

  it('keeps the details when the lists are read again, except for what changed', async () => {
    const before = await everything();
    const same = joinFiles(await readLists(open(), 'x'), before);
    expect([same.details, same.counted, same.prospects]).toEqual([before.details, before.counted, before.prospects]);
    expect(same.assets).toEqual(before.assets);
    const changed: Get = async (path) => {
      const a = await acme(path);
      if (/objects\/email-templates\?/.test(path)) (a.body as { values: { id: number; updatedAt: string }[] }).values[0].updatedAt = '2030-01-01T00:00:00-05:00';
      return a;
    };
    const next = joinFiles(await readLists(open(changed), 'x'), before);
    expect(the(next, 'email-template', 'Newsletter').detail!.html).toBeUndefined();
    expect(the(next, 'email-template', 'Welcome 1').detail!.text).toBe('Hello');
    // What misses an item has to be read again.
    expect(next.details).not.toContain('emails');
    expect(next.details).not.toContain('sends');
    expect(next.details).toContain('use');
    // Another business unit of the same name has other IDs.
    const unit = await readLists(open(), 'x');
    expect(joinFiles({ ...unit, account: '2' }, before).details).toEqual([]);
  });

  it('finds a handler’s address in its code', () => {
    expect(handlerUrl('<form action="https://go.acme.example/l/1/a?b=1&amp;c=2" method="post">')).toBe('https://go.acme.example/l/1/a?b=1&c=2');
    expect(handlerUrl(null)).toBeUndefined();
  });
});

describe('reading the exports', () => {
  const LISTS = '\uFEFF"Nom","Étiquette","Prospects","Public","Visible dans CRM","Dynamique","Créée à","Mis à jour à","Mis à jour par"\n"Clients","","1,204","Non","Oui","Oui","2023-02-01 10:00:00","2024-02-01 10:00:00","Dana Reyes"\n"Salon","","0","Non","Non","Non","2021-02-01 10:00:00","2021-02-01 10:00:00",""\n"Salon","","3","Non","Non","Non","2021-02-01 10:00:00","2021-02-01 10:00:00",""\n';
  const RULES = '"Nom","Interrompu","Prospects correspondants","Créé","Mis à jour","Créé par","Mis à jour par"\n"Score","Oui","12","2021-02-01 10:00:00","2021-02-01 10:00:00","Dana Reyes","Dana Reyes"\n"Pays","Non","0","2021-02-01 10:00:00","2021-02-01 10:00:00","Dana Reyes","Dana Reyes"\n';
  const SENT = '"IP d’e-mail","Nom","Prospect / Liste","De","Objet","Créé par","Date / heure"\n"1.2.3.4","News","Clients","Acme","Bonjour","Dana","2024-01-01 10:00:00"\n"1.2.3.4","News","Jane Doe","Acme","Bonjour","Dana","2024-03-01 10:00:00"\n';

  it('recognizes each one by its columns, in French and in English', () => {
    expect(file('a.csv', LISTS).kind).toBe('list');
    expect(file('a.csv', RULES).kind).toBe('automation-rule');
    expect(file('a.csv', SENT).kind).toBe('email-sent');
    // One export starts with an empty line, then its byte order mark.
    expect(file('a.csv', '\n\uFEFF"Nom","URL de destination","URL suivie","URL courte","Clics uniques","Clics totaux","Créé"\n')).toMatchObject({ kind: 'redirect' });
    expect(file('a.csv', 'Name,Visiteurs,Prospects,Créé,Mis à jour\n').kind).toBe('campaign');
    expect(file('a.csv', '"Nom de fichier","Taille","Emplacement","Créé","Dernier affichage","Emplacement de l’enregistrement"\n').kind).toBe('file');
    expect(file('a.csv', 'Name,Tags,Prospects,Public,CRM Visible,Dynamic,Created At,Updated At,Updated By\n').kind).toBe('list');
    expect(file('form_handlers.csv', 'Name,Views,Submissions\n')).toMatchObject({ kind: null, guess: 'form-handler' });
    expect(readExport('a.csv', '')).toBeNull();
  });

  it('reads numbers, days and yes or no, and keeps two of the same name apart', () => {
    const r = add(emptyReading('Files'), file('lists.csv', LISTS)).reading;
    expect(r.assets[0]).toMatchObject({ id: 'Clients', dynamic: true, usage: { members: 1204 }, updatedAt: '2024-02-01T10:00:00', updatedBy: 'Dana Reyes' });
    expect(r.assets.map((a) => a.id)).toEqual(['Clients', 'Salon', 'Salon (2)']);
    expect(when('03/04/2024')).toBeUndefined();
    expect(when('25/04/2024')).toBe('2024-04-25');
    expect(when('Apr 25, 2024')).toContain('2024-04-2');
    expect(when('')).toBeUndefined();
    expect(toAssets('file', [['a.png', '1.2 MB']], { name: 0, size: 1 })[0].size).toBe(1258291);
  });

  it('counts an email’s sends, ties it to its list, and never keeps a person', () => {
    const files = inOrder([file('sent.csv', SENT), file('lists.csv', LISTS)]);
    const r = files.reduce((x, e) => add(x, e).reading, emptyReading('Files'));
    expect(the(r, 'email-sent', 'News')).toMatchObject({ usage: { sends: 2 }, lastUsedAt: '2024-03-01T10:00:00', uses: ['pardot:list:Clients'] });
    expect(JSON.stringify(r)).not.toContain('Jane');
    const p = add(r, file('p.csv', 'Email,Opted Out,Do Not Email\na@acme.example,Yes,No\nb@acme.example,No,No\n')).reading;
    expect(p.prospects).toMatchObject({ total: 2, optedOut: 1, blocked: 1 });
    expect(JSON.stringify(p)).not.toContain('a@acme');
  });

  it('only fills what the API couldn’t say', async () => {
    const r = await readLists(open(), 'x');
    const e = file('lists.csv', 'Name,Prospects,Dynamic\nFair 2021,4,No\nDo not contact,60,No\nGone,1,No\n');
    const got = add(r, e);
    expect([got.added, got.filled, got.left]).toEqual([0, 2, 1]);
    expect(the(got.reading, 'list', 'Fair 2021')).toMatchObject({ id: '603', usage: { members: 4 } });
    expect(the(got.reading, 'list', 'Gone')).toBeUndefined();
  });
});

describe('files first, then the API', () => {
  it('keeps what only the files say', async () => {
    const files = [file('r.csv', 'Name,Paused,Matching prospects\nScore,Yes,12\n'), file('l.csv', 'Name,Prospects,Dynamic\nFair 2021,4,No\n'), file('s.csv', 'Subject,Recipient,Sent at,Name\nHi,Fair 2021,2024-01-01 10:00:00,Hello\n')].reduce((x, e) => add(x, e).reading, emptyReading('Files'));
    const api = { ...(await readLists(open(), 'x')) };
    const r = joinFiles(api, files);
    expect(the(r, 'automation-rule', 'Score').state).toBe('Paused');
    expect(the(r, 'list', 'Fair 2021')).toMatchObject({ id: '603', usage: { members: 4 } });
    expect(r.files).toEqual(['r.csv', 'l.csv', 's.csv']);
    // Another account's reading has no business here.
    expect(joinFiles(api, { ...files, from: { form: 'api', list: 'file' }, name: 'Other' })).toBe(api);
  });
});

describe('the audit', () => {
  it('finds what’s wrong with Acme’s account', async () => {
    const r = await everything();
    const redirects = redirectTrials(r.assets).map((t) => ({ ...t, status: /gone/.test(t.url) ? 404 : 200 }));
    const a = audit(r, 'en', { redirects });
    const names = Object.fromEntries(a.findings.map((f) => [f.ref, f.items.map((i) => i.name)]));
    expect(names.C1).toEqual(['Newsletter']);
    // The contact form has both. The copy has nothing.
    expect(names.C2).not.toContain('Contact us');
    expect(names.C2).toContain('Copy of Contact us');
    expect(names.C3).not.toContain('Quote from the shop');
    expect(names.C4).toEqual([expect.stringContaining('Registration'), 'Quote from the shop', 'Old catalogue']);
    expect(names.F1).toEqual([expect.stringContaining('Registration')]);
    expect(names.F2).toEqual(expect.arrayContaining(['Copy of Contact us', 'test form handler', 'TEST do not use']));
    expect(names.F3).toContain('Newsletter');
    expect(names.F3).not.toEqual(expect.arrayContaining(names.F1));
    expect(names.F5).toEqual(['Quote from the shop']);
    expect(names.F6).toEqual(['Brochure request', 'Catalogue request', 'Sample request']);
    expect(names.L1).toEqual(['Fair 2021']);
    expect(names.L2).toEqual(['WEB_Customers_dynamic']);
    expect(names.P1).toEqual(['Welcome']);
    expect(names.P2).toEqual(['Welcome']);
    expect(names.P3).toEqual(['After the fair']);
    expect(names.E1).toEqual(['Welcome 1', 'TEST do not use']);
    expect(names.E2).toEqual(['brochure.pdf', 'brochure.pdf']);
    expect(names.E5).toEqual(['Old catalogue']);
    expect(names.D1).toEqual(['Shoe size']);
    expect(names.D2).toEqual(['Téléphone']);
    expect(names.D3).toHaveLength(3);
    expect(names.D4).toContain('Fair 2021');
    expect(a.findings.find((f) => f.ref === 'C5')).toMatchObject({ of: 2300, n: r.prospects!.blocked });
    // Pictures weren't tried, so that isn't fine: it's not checked.
    expect(a.unchecked.map((u) => u.ref)).toEqual(expect.arrayContaining(['E4', null]));
    expect(a.findings.map((f) => f.priority)).toEqual([...a.findings.map((f) => f.priority)].sort((x, y) => ['high', 'medium', 'low'].indexOf(x) - ['high', 'medium', 'low'].indexOf(y)));
  });

  it('never calls something fine that it couldn’t check', async () => {
    const nothing = audit(emptyReading('x'), 'en');
    expect([nothing.findings, nothing.clean]).toEqual([[], []]);
    expect(nothing.unchecked.filter((u) => u.ref).map((u) => u.ref)).toEqual([...REFS]);
    const lists = audit(await readLists(open(), 'x'), 'en');
    const why = (ref: string) => lists.unchecked.find((u) => u.ref === ref)?.why;
    expect(why('F1')).toContain('weren’t read');
    expect(why('F3')).toContain('weren’t read');
    expect(why('L1')).toContain('wasn’t read');
    expect(why('L2')).toContain('wasn’t read');
    expect(why('P1')).toContain('wasn’t read');
    expect(why('E1')).toContain('wasn’t read');
    expect(why('L3')).toBe('Not read: automation rules, segmentation rules.');
  });

  it('doesn’t call fine what had nothing to look at', () => {
    const forms = add(emptyReading('x'), file('forms.csv', 'Name,Views,Submissions\nContact,700,3\n')).reading;
    const programs = addExport(emptyReading('x'), file('programs.csv', 'Name,Folder\nWelcome,Root\n'), 'program', { name: 0, folder: 1 }).reading;
    for (const [r, refs] of [[forms, ['C4', 'F4']], [programs, ['P1', 'P2', 'P3']]] as const) {
      const a = audit(r, 'en');
      for (const ref of refs) {
        expect(a.clean.map((c) => c.ref)).not.toContain(ref);
        expect(a.unchecked.find((u) => u.ref === ref)?.why, ref).toBeTruthy();
      }
    }
  });

  it('counts the addresses that couldn’t be tried', () => {
    const r: Reading = { ...emptyReading('x'), from: { redirect: 'api' }, assets: [1, 2].map((n) => ({ source: 'pardot', kind: 'redirect', id: String(n), name: `R${n}`, detail: { url: `https://acme.example/${n}` } })) };
    const [one, two] = redirectTrials(r.assets);
    const e5 = (...s: number[]) => audit(r, 'en', { redirects: [{ ...one, status: s[0] }, { ...two, status: s[1] }] });
    expect(e5(NOT_TRIED, NOT_TRIED).clean.map((c) => c.ref)).not.toContain('E5');
    expect(e5(NOT_TRIED, NOT_TRIED).unchecked.find((u) => u.ref === 'E5')!.why).toContain('2 of 2');
    const half = e5(200, NOT_TRIED);
    expect([half.clean.some((c) => c.ref === 'E5'), half.unchecked.find((u) => u.ref === 'E5')!.why]).toEqual([false, expect.stringContaining('1 of 2')]);
  });

  it('reads a privacy link written with entities', () => {
    for (const html of ['Vos donn&eacute;es personnelles', 'Mentions l&eacute;gales', 'Protection de la vie&nbsp;priv&#233;e']) {
      const r: Reading = { ...emptyReading('x'), from: { form: 'api' }, assets: [{ source: 'pardot', kind: 'form', id: '1', name: 'Contact', detail: { html: `<a href="https://acme.example/legal">${html}</a>`, fields: [{ name: 'Consent', storedIn: 'Consent__c' }] } }] };
      expect(audit(r, 'en').findings.some((f) => f.ref === 'C2'), html).toBe(false);
    }
  });

  it('says what a prospects file doesn’t have instead of zero', () => {
    const got = add(emptyReading('x'), file('p.csv', 'Email,Opted Out\na@acme.example,Yes\nb@acme.example,No\n'));
    expect(got.reading.prospects).toMatchObject({ total: 2, optedOut: 1, doNotEmail: null, bounced: null, blocked: 1, quiet: null });
    const a = audit(got.reading, 'en');
    expect(a.unchecked.find((u) => u.ref === 'C5')!.why).toBe('The file has no column for: marked “do not email”, address refused.');
    expect(a.findings.find((f) => f.ref === 'C5')!.items.map((i) => i.name)).toEqual(['Opted out']);
    expect(auditReport(got.reading, a, 'en')).toContain('>1+<');
  });

  it('says what a second file did', () => {
    const lists = add(emptyReading('x'), file('a.csv', 'Name,Prospects,Dynamic\nA1,4,No\nA2,4,No\n'));
    const again = add(lists.reading, file('b.csv', 'Name,Prospects,Dynamic\nB1,4,No\n'));
    expect([addedSaid(lists), addedSaid(again)]).toEqual(['2 added', '1 that replace the 2 from before']);
    const first = add(again.reading, file('p.csv', 'Email,Opted Out\na@acme.example,Yes\n'));
    const second = add(first.reading, file('q.csv', 'Email,Opted Out\nb@acme.example,Yes\n'));
    expect(addedSaid(second)).toBe('left out, because the prospects are already counted');
    expect(second.reading.files).toEqual(['a.csv', 'b.csv', 'p.csv']);
    const users = add({ ...emptyReading('x'), users: [] }, file('u.csv', 'Name,Email,Role\nZed,z@acme.example,Admin\n'));
    expect(addedSaid(users)).toBe('left out, because the users are already known');
  });

  it('tells a dead page from one that only refuses, and a lost connection from both', () => {
    const r: Reading = { ...emptyReading('x'), from: { redirect: 'api' }, assets: [1, 2].map((n) => ({ source: 'pardot', kind: 'redirect', id: String(n), name: `R${n}`, detail: { url: `https://acme.example/${n}` } })) };
    const tried = redirectTrials(r.assets);
    const run = (...s: number[]) => audit(r, 'en', { redirects: tried.map((t, i) => ({ ...t, status: s[i] })) });
    expect(run(403, 503).findings.some((f) => f.ref === 'E5')).toBe(false);
    expect(run(0, 200).findings.find((f) => f.ref === 'E5')!.items[0].name).toBe('R1');
    expect(run(0, 0).unchecked.find((u) => u.ref === 'E5')!.why).toContain('internet');
    const one = audit(r, 'en', { redirects: [{ ...tried[0], status: 0 }] });
    expect([one.findings.some((f) => f.ref === 'E5'), one.unchecked.find((u) => u.ref === 'E5')!.why]).toEqual([false, expect.stringContaining('internet')]);
  });

  it('doesn’t call a program empty when only its details couldn’t be read', async () => {
    const lists = await readLists(open(), 'x');
    const failing: Get = async (path) => (/engagement-studio-programs\/701\?/.test(path) ? { status: 500, body: {}, cut: false, usage: null } : acme(path));
    const { reading } = await readDetails(open(failing), lists, ALL, { months: 12 });
    expect(reading.details).toContain('programs');
    const a = audit(reading, 'en');
    const why = (ref: string) => a.unchecked.find((u) => u.ref === ref)?.why;
    expect(a.findings.map((f) => f.ref)).not.toEqual(expect.arrayContaining(['P1']));
    expect(why('P1')).toContain('Couldn’t be told');
    // A list may be used by a program that wasn't read.
    expect(a.findings.map((f) => f.ref)).not.toEqual(expect.arrayContaining(['L2']));
    expect(why('L2')).toContain('for all of them');
  });

  it('says how many prospects were counted when it wasn’t all of them', async () => {
    const r = await everything();
    const part = { ...r, prospects: { ...r.prospects!, total: 400, blocked: 12, whole: false } };
    const c5 = (lang: 'en' | 'fr', x: Reading = part) => audit(x, lang).findings.find((f) => f.ref === 'C5')!.text;
    expect(c5('en')).toMatch(/^12 of the first 400 prospects that were counted/);
    expect(c5('fr')).toMatch(/^12 prospects sur les 400 premiers comptés/);
    expect(c5('en', r)).not.toContain('first');
    const none = audit({ ...part, prospects: { ...part.prospects, blocked: 0 } }, 'en');
    expect([none.clean.some((x) => x.ref === 'C5'), none.unchecked.find((u) => u.ref === 'C5')?.why]).toEqual([false, 'Only the first 400 prospects were counted.']);
    expect(auditReport(part, audit(part, 'en'), 'en')).toContain('>12+<');
  });

  it('reads the state of a program in French, and doesn’t guess the ones it doesn’t know', () => {
    expect(['Running', 'En cours d’exécution', 'Planifié', 'En pause', 'Arrêté', 'Laufend', undefined].map(runState)).toEqual(['running', 'running', 'scheduled', 'paused', 'stopped', 'unknown', 'unknown']);
    const program = (id: string, state: string): Asset => ({ source: 'pardot', kind: 'program', id, name: `P${id}`, state });
    const r: Reading = { ...emptyReading('x'), from: { program: 'file' }, assets: [program('1', 'Laufend'), program('2', 'En cours')] };
    expect(r.assets.map((a) => useOf(a, r, linksOf(r)).use)).toEqual(['unknown', 'used']);
    const a = audit(r, 'en');
    expect([a.clean.some((c) => c.ref === 'P3'), a.unchecked.find((u) => u.ref === 'P3')?.why]).toEqual([false, expect.stringContaining('1 of 2')]);
  });

  it('only tries pictures that don’t count as a visit', async () => {
    const { list, left } = pictureTrials(await everything());
    expect(list.map((t) => t.url)).toEqual(['https://images.acme.example/banner.png']);
    expect([list[0].of.length, left]).toEqual([4, 1]);
  });

  it('knows a consent field by its name, label or where it’s stored', () => {
    for (const storedIn of ['optedOut', 'Marketing_Consent__c', 'isDoNotEmail', 'RGPD__c']) expect(isConsent({ name: 'x', storedIn })).toBe(true);
    expect(isConsent({ name: 'x', label: 'J’accepte de recevoir des offres' })).toBe(true);
    expect(isConsent({ name: 'Option', storedIn: 'Option__c' })).toBe(false);
  });

  it('says why something is used or not', async () => {
    const r = await everything();
    const links = linksOf(r);
    const use = (kind: string, name: string) => useOf(the(r, kind, name), r, links);
    expect(use('form', 'Newsletter')).toMatchObject({ use: 'dead', why: expect.stringMatching(/^No submission since \d{4}-/) });
    expect(use('layout', 'Acme standard').use).toBe('used');
    // A picture isn't tracked, but the emails have it.
    expect(use('file', 'logo.png').why).toBe('In an email, a page or a layout');
    expect(use('list', 'WEB_Customers_dynamic').use).toBe('unknown');
    expect(countKinds(r).find((k) => k.kind === 'automation-rule')).toMatchObject({ from: null, total: 0 });
  });
});

describe('the report and the saved file', () => {
  it('says the same in both languages, in the same order', async () => {
    const r = await everything();
    for (const lang of ['en', 'fr'] as const) {
      const a = audit(r, lang);
      const html = auditReport(r, a, lang);
      const w = WORDS[lang].report;
      const at = [w.scope, w.notRead, w.figures, w.exists, w.findings, w.target, w.confirm].map((x) => html.indexOf(`>${x.replace(/’/g, '’')}<`));
      expect(at.every((x) => x > 0)).toBe(true);
      expect(at).toEqual([...at].sort((x, y) => x - y));
      expect(html).toContain(`<html lang="${lang}">`);
      expect(findingRows(a, lang).rows.length).toBeGreaterThan(a.findings.length);
    }
    const fr = auditReport(r, audit(r, 'fr'), 'fr');
    expect(fr).toContain('Contenu dynamique');
    expect(fr).toContain('Pardot répond');
    expect(fr).not.toContain('Pardot says');
    // Names come from the account: they're escaped.
    const bad = { ...r, name: '<script>x' };
    expect(auditReport(bad, audit(bad, 'en'), 'en')).not.toContain('<script>');
  });

  it('opens what it saved, and nothing else', async () => {
    const r = await everything();
    expect(readSaved(savedText(r))).toEqual(JSON.parse(savedText(r)));
    expect(readSaved('{"a":1}')).toBeNull();
    expect(readSaved('Nom,Objet')).toBeNull();
    const broken = readSaved(JSON.stringify({ app: 'oreione-pardot', assets: [{ source: 'pardot', kind: 'nope', id: '1', name: 'x' }, null, { source: 'pardot', kind: 'form', id: '1', name: 'Kept' }] }))!;
    expect(broken.assets.map(assetKey)).toEqual(['pardot:form:1']);
  });
});
