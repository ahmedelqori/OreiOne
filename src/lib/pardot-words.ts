// Every word of the Pardot audit and its report, in English and French.

import type { AssetKind } from './assets';
import type { Detail } from './pardot';

export type Lang = 'en' | 'fr';
export const AREAS = ['consent', 'forms', 'lists', 'programs', 'emails', 'data'] as const;
export type Area = (typeof AREAS)[number];
export type Priority = 'high' | 'medium' | 'low';
export const REFS = ['C1', 'C2', 'C3', 'C4', 'C5', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'L1', 'L2', 'L3', 'L4', 'L5', 'P1', 'P2', 'P3', 'E1', 'E2', 'E3', 'E4', 'E5', 'D1', 'D2', 'D3', 'D4'] as const;
export type Ref = (typeof REFS)[number];

export interface CheckWords {
  /** What's checked, said so it's also right when nothing was found. */
  title: string;
  /** What was found: `n` items out of `of`, or out of the `first` ones when the rest wasn't counted. */
  seen: (n: number, of: number, first?: boolean) => string;
  why: string;
  todo: string;
}

interface Words {
  locale: string;
  areas: Record<Area, string>;
  priorities: Record<Priority, string>;
  kinds: Partial<Record<AssetKind, string>>;
  checks: Record<Ref, CheckWords>;
  /** Short facts beside an item. */
  notes: {
    hidden: (field: string) => string;
    noConsent: string;
    noPrivacy: string;
    neither: string;
    optedOut: string;
    doNotEmail: string;
    bounced: string;
    notInFile: string;
    views: (n: number) => string;
    changed: (day: string) => string;
    fields: (names: string) => string;
    group: (n: number, names: string) => string;
    members: (n: number) => string;
    noList: string;
    emptyLists: string;
    since: (day: string) => string;
    times: (n: number) => string;
    size: (mb: string) => string;
    status: (n: number) => string;
    noAnswer: string;
    sameAs: (name: string) => string;
    admin: string;
    by: (name: string) => string;
  };
  /** Why something couldn't be checked. */
  skipped: {
    kind: (kinds: string) => string;
    detail: Record<Detail, string>;
    /** Read, but not for every item. */
    partly: { programs: string; recipients: string; emails: string };
    /** There are some of these kinds, and none has what the check looks at. */
    nothing: (kinds: string) => string;
    notTried: (n: number, of: number) => string;
    notInFile: (reasons: string) => string;
    asked: string;
    whole: string;
    offline: string;
    /** What a check couldn't tell for some of the items, or beyond the first ones. */
    some: (n: number, of: number) => string;
    first: (n: number) => string;
    users: string;
  };
  /** Checks nobody can do from here, whichever way the account was read. */
  never: [what: string, why: string][];
  report: {
    title: (name: string) => string;
    scope: string;
    method: (from: { api: boolean; files: string[]; day: string; calls: number }) => string;
    counted: (since: string) => string;
    notRead: string;
    what: string;
    reason: string;
    figures: string;
    figure: string;
    number: string;
    exists: string;
    kind: string;
    seen: string;
    total: string;
    used: string;
    dead: string;
    unknown: string;
    findings: string;
    head: [string, string, string, string, string];
    none: string;
    clean: string;
    uncheckedTitle: string;
    items: (n: number, of: number) => string;
    target: string;
    targetNote: string;
    targetHead: [string, string, string];
    confirm: string;
    prospects: string;
    blocked: string;
    quiet: string;
    users: string;
    admins: string;
    notReadCell: string;
  };
  /** Existing → Marketing Cloud Next, and what to confirm about it. */
  targets: [kind: AssetKind, to: string, check: string][];
  confirm: string[];
  /** The page's own words for what couldn't be read, when the report is in another language. */
  unread: [from: RegExp, to: string][];
}

const en: Words = {
  locale: 'en-GB',
  areas: { consent: 'Consent', forms: 'Forms and pages', lists: 'Lists and rules', programs: 'Engagement programs', emails: 'Emails and files', data: 'Data and access' },
  priorities: { high: 'High', medium: 'Medium', low: 'Low' },
  kinds: { form: 'Forms', 'form-handler': 'Form handlers', 'landing-page': 'Landing pages', 'email-template': 'Email templates', 'email-sent': 'List emails', layout: 'Layout templates', 'dynamic-content': 'Dynamic content', file: 'Files', redirect: 'Custom redirects', list: 'Lists', program: 'Engagement programs', 'automation-rule': 'Automation rules', 'segmentation-rule': 'Segmentation rules', scoring: 'Scoring categories', campaign: 'Campaigns', field: 'Prospect fields' },
  checks: {
    C1: { title: 'Forms with a hidden consent field', seen: (n, of) => `${n} of ${of} forms ${n === 1 ? 'stores' : 'store'} consent in a field the visitor never sees.`, why: 'If the field has a preset value, everybody who sends the form is recorded as agreeing without being asked. The API doesn’t give that value.', todo: 'Open the field in Pardot. If it’s preset, ask with an unticked box instead, and decide what those consents are worth before moving them.' },
    C2: { title: 'Forms without a consent field or a privacy link', seen: (n, of) => `${n} of ${of} forms ${n === 1 ? 'lacks' : 'lack'} a consent field, a link to the privacy notice, or both.`, why: 'Nothing on the form shows what the person agreed to. The page around it may say it: that can’t be seen from here.', todo: 'Check the pages these forms are on. Add the question and the link when the forms are rebuilt.' },
    C3: { title: 'Form handlers that receive no consent', seen: (n, of) => `${n} of ${of} form handlers ${n === 1 ? 'has' : 'have'} no field for consent.`, why: 'If the website asks for consent, the answer is lost on the way to Pardot.', todo: 'Look at the web page behind each one, and send its consent box along.' },
    C4: { title: 'Addresses still in http:', seen: (n, of) => `${n} of ${of} forms, handlers, pages and redirects ${n === 1 ? 'uses' : 'use'} an address that isn’t encrypted.`, why: 'What people type can be read on the way, and browsers warn about it or block it.', todo: 'Turn on HTTPS for the tracker domain, then replace these addresses.' },
    C5: { title: 'Prospects who can’t be emailed', seen: (n, of, first) => `${n.toLocaleString('en-GB')} of ${first ? 'the first ' : ''}${of.toLocaleString('en-GB')} prospects${first ? ' that were counted' : ''} opted out, are marked “do not email” or had their address refused.`, why: 'If their choice isn’t moved first, they get emails again from the new system.', todo: 'Move opt-outs as consent before any contact is sent an email, and leave refused addresses behind.' },
    F1: { title: 'Seen often, never filled in', seen: (n) => `${n} ${n === 1 ? 'form or page has' : 'forms or pages have'} at least 100 views and no submission.`, why: 'Either the form is broken or too long, or its submissions go somewhere else.', todo: 'Send a test through each one. Rebuild only those that should work.' },
    F2: { title: 'Tests, copies and old versions', seen: (n, of) => `${n} of ${of} assets ${n === 1 ? 'has' : 'have'} a name that says test, copy or old.`, why: 'They hide the ones that count, and make the move longer.', todo: 'Have their owner confirm, then leave them out of the move.' },
    F3: { title: 'Forms and pages nobody uses', seen: (n, of) => `${n} of ${of} forms, handlers and pages ${n === 1 ? 'shows' : 'show'} no use.`, why: 'Rebuilding them costs time for nothing.', todo: 'Check that no website still calls them, then leave them out.' },
    F4: { title: 'Not changed for two years', seen: (n, of) => `${n} of ${of} forms, handlers and pages ${n === 1 ? 'was' : 'were'} last changed over two years ago.`, why: 'Their texts, legal notices and fields may be out of date.', todo: 'Review the ones still in use before rebuilding them.' },
    F5: { title: 'Field names without a meaning', seen: (n, of) => `${n} of ${of} form handlers ${n === 1 ? 'has' : 'have'} fields named like “input_3”.`, why: 'Nobody can tell what is sent without opening the website’s code, and a change there breaks the handler without a sound.', todo: 'Write down what each one holds, and give it a real name on the new form.' },
    F6: { title: 'Form handlers with the same fields', seen: (n, of) => `${n} of ${of} form handlers ${n === 1 ? 'shares' : 'share'} their fields with at least two others.`, why: 'They do the same job. One form with a hidden source field can replace each group.', todo: 'Plan one new form per group.' },
    L1: { title: 'Empty lists', seen: (n, of) => `${n} of ${of} lists ${n === 1 ? 'has' : 'have'} nobody in them.`, why: 'They’re leftovers, or something that should fill them doesn’t work.', todo: 'Leave them out, after checking the ones a program uses.' },
    L2: { title: 'Lists nothing uses', seen: (n, of) => `${n} of ${of} lists ${n === 1 ? 'isn’t' : 'aren’t'} used by any program or sent email that was read.`, why: 'They may be only for reports, or forgotten. Rules and completion actions may still use them: that can’t be read.', todo: 'Ask their owner what each one is for before making a segment of it.' },
    L3: { title: 'Rules that match nobody', seen: (n, of) => `${n} of ${of} rules ${n === 1 ? 'matches' : 'match'} no prospect.`, why: 'They look for something that no longer exists.', todo: 'Leave them out.' },
    L4: { title: 'Paused rules', seen: (n, of) => `${n} of ${of} rules ${n === 1 ? 'is' : 'are'} paused.`, why: 'Nobody knows if they’re still needed.', todo: 'Decide for each: move it, or drop it.' },
    L5: { title: 'Names without a pattern', seen: (n, of) => `${n} of ${of} lists, rules and programs ${n === 1 ? 'has' : 'have'} a name that follows no pattern.`, why: 'It’s hard to tell what they’re for, whose they are and when they were made.', todo: 'Agree on a pattern (brand, purpose, date) and use it for everything that’s rebuilt.' },
    P1: { title: 'Programs running with nobody to take in', seen: (n, of) => `${n} of ${of} running programs ${n === 1 ? 'has' : 'have'} no list, or only empty ones.`, why: 'They run for nothing, or a list that should fill them no longer does.', todo: 'Check what filled their lists. Leave them out if nobody misses them.' },
    P2: { title: 'Programs running for over two years', seen: (n, of) => `${n} of ${of} running programs ${n === 1 ? 'was' : 'were'} started over two years ago.`, why: 'Their emails and offers may be out of date, and people may get them again and again.', todo: 'Read them through with their owner before rebuilding them.' },
    P3: { title: 'Programs paused half-way', seen: (n, of) => `${n} of ${of} programs ${n === 1 ? 'is' : 'are'} paused.`, why: 'The people inside are stuck between two steps.', todo: 'Decide who goes on in the new system, and from which step.' },
    E1: { title: 'Email templates never sent', seen: (n, of) => `${n} of ${of} email templates ${n === 1 ? 'was' : 'were'} never sent.`, why: 'They’re drafts or tests.', todo: 'Leave them out.' },
    E2: { title: 'Files with the same name', seen: (n, of) => `${n} of ${of} files ${n === 1 ? 'shares' : 'share'} their name with another.`, why: 'It’s not clear which one is current, and people may download the old one.', todo: 'Keep one of each.' },
    E3: { title: 'Files over 1 MB', seen: (n, of) => `${n} of ${of} files ${n === 1 ? 'is' : 'are'} bigger than 1 MB.`, why: 'Pictures this big make emails and pages slow on a phone.', todo: 'Make the pictures smaller before moving them.' },
    E4: { title: 'Broken pictures in emails', seen: (n, of) => `${n} of ${of} pictures ${n === 1 ? 'doesn’t' : 'don’t'} load anymore.`, why: 'People see an empty frame.', todo: 'Replace them, or leave the email out.' },
    E5: { title: 'Redirects to pages that are gone', seen: (n, of) => `${n} of ${of} redirects ${n === 1 ? 'goes' : 'go'} to a page that doesn’t answer.`, why: 'Links in old emails and documents lead nowhere.', todo: 'Point them to a page that exists, or leave them out.' },
    D1: { title: 'Prospect fields never filled', seen: (n, of) => `${n} of ${of} prospect fields ${n === 1 ? 'is' : 'are'} empty for everybody.`, why: 'Each one would have to be made and mapped again for nothing.', todo: 'Leave them out, after checking that no form or sync writes to them.' },
    D2: { title: 'Two fields for the same thing', seen: (n) => `${n} ${n === 1 ? 'prospect field seems' : 'prospect fields seem'} to hold what another one holds.`, why: 'The same answer is in two places, and they may not agree.', todo: 'Choose the one to keep, and merge the values before the move.' },
    D3: { title: 'Many administrators', seen: (n, of) => `${n} of ${of} users ${n === 1 ? 'is an administrator' : 'are administrators'}.`, why: 'Each can export every prospect and change the settings.', todo: 'Keep two or three. Give the others the role their work needs.' },
    D4: { title: 'Last changed by someone who left', seen: (n, of) => `${n} of ${of} assets ${n === 1 ? 'was' : 'were'} last changed by a user who no longer exists.`, why: 'Nobody answers for them.', todo: 'Name an owner for each one that is moved.' },
  },
  notes: {
    hidden: (f) => `Hidden field: ${f}`,
    noConsent: 'No consent field',
    noPrivacy: 'No link to a privacy notice',
    neither: 'No consent field, no link to a privacy notice',
    optedOut: 'Opted out',
    doNotEmail: 'Marked “do not email”',
    bounced: 'Address refused',
    notInFile: 'Not in the file',
    views: (n) => `${n.toLocaleString('en-GB')} views`,
    changed: (d) => `Last changed on ${d}`,
    fields: (names) => `Fields: ${names}`,
    group: (n, names) => `Group ${n}: ${names}`,
    members: (n) => `${n.toLocaleString('en-GB')} people`,
    noList: 'No list',
    emptyLists: 'Only empty lists',
    since: (d) => `Since ${d}`,
    times: (n) => `${n} files with this name`,
    size: (mb) => `${mb} MB`,
    status: (n) => `Answers ${n}`,
    noAnswer: 'No answer',
    sameAs: (name) => `Like “${name}”`,
    admin: 'Administrator',
    by: (name) => `Changed by ${name}`,
  },
  skipped: {
    kind: (k) => `Not read: ${k}.`,
    detail: {
      use: 'Views, submissions and clicks weren’t read.',
      emails: 'The HTML of the emails wasn’t read.',
      sends: 'How often templates were sent wasn’t read.',
      pages: 'The HTML of the landing pages wasn’t read.',
      members: 'How many people the lists have wasn’t read.',
      recipients: 'Which lists the emails went to wasn’t read.',
      programs: 'What starts each program wasn’t read.',
      choices: 'The choices of form fields weren’t read.',
      prospects: 'The prospects weren’t counted.',
    },
    partly: { programs: 'What starts each program wasn’t read for all of them.', recipients: 'Which lists the emails went to wasn’t read for all of them.', emails: 'The list emails couldn’t all be read, so which were sent isn’t known.' },
    nothing: (k) => `Nothing to look at: none of the ${k} has what this check needs.`,
    notTried: (n, of) => `${n} of ${of} ${of === 1 ? 'address' : 'addresses'} can’t be tried from here: only public web addresses are.`,
    notInFile: (r) => `The file has no column for: ${r}.`,
    asked: 'Only done when asked: it calls each address.',
    whole: 'Not all prospects were counted, so an empty field can’t be told from a rare one.',
    offline: 'No address answered at all, so this says more about the internet connection than about them.',
    some: (n, of) => `Couldn’t be told for ${n} of ${of}: it wasn’t read, or its state is a word this doesn’t know.`,
    first: (n) => `Only the first ${n.toLocaleString('en-GB')} prospects were counted.`,
    users: 'The files don’t say which users were deleted.',
  },
  never: [
    ['Completion actions that give consent to everybody', 'Pardot’s API doesn’t give completion actions. Look at the end of each form and form handler.'],
    ['Test records in lists that are in use', 'It takes the email addresses of the members, which aren’t read here. Look for your own domain in each list.'],
    ['Connectors in a person’s name', 'Pardot’s API doesn’t give connectors. Look in its settings, under Connectors.'],
    ['What rules look for, and the steps of programs', 'Pardot’s API doesn’t give them. Open each one in Pardot.'],
  ],
  report: {
    title: (name) => `Pardot audit: ${name}`,
    scope: 'Scope and method',
    method: ({ api, files, day, calls }) => [api && `Read on ${day} through Pardot’s API (version 5, ${calls.toLocaleString('en-GB')} calls), without changing anything.`, files.length && `${api ? 'Completed with' : `Read on ${day} from`} ${files.length === 1 ? 'one file' : `${files.length} files`} exported from Pardot: ${files.join(', ')}.`].filter(Boolean).join(' '),
    counted: (d) => `Views, submissions and clicks are counted since ${d}. “No use” means none since then.`,
    notRead: 'What couldn’t be read',
    what: 'What',
    reason: 'Why',
    figures: 'Key figures',
    figure: 'Figure',
    number: 'Number',
    exists: 'What exists',
    kind: 'Kind',
    seen: 'What was seen',
    total: 'Total',
    used: 'Used',
    dead: 'No use seen',
    unknown: 'Can’t tell',
    findings: 'Findings',
    head: ['Ref', 'Finding', 'Impact', 'What to do', 'Priority'],
    none: 'No finding in what was checked.',
    clean: 'Checked, nothing found',
    uncheckedTitle: 'Not checked',
    items: (n, of) => `The first ${n} of ${of}. The Excel file has them all.`,
    target: 'From Pardot to Marketing Cloud Next',
    targetNote: 'A starting point for the design, to be checked against the edition and release you use.',
    targetHead: ['Today', 'In Marketing Cloud Next', 'To check'],
    confirm: 'To confirm',
    prospects: 'Prospects',
    blocked: 'Prospects who can’t be emailed',
    quiet: 'Prospects without activity for two years',
    users: 'Active users',
    admins: 'Administrators',
    notReadCell: 'Not read',
  },
  targets: [
    ['form', 'A form on a landing page, with a flow that saves the answers', 'Where each field is stored, and the consent question'],
    ['form-handler', 'A new form, or the website sending its data to Salesforce', 'What the web team can change on each site'],
    ['landing-page', 'A landing page', 'The domain, and the addresses already in use'],
    ['email-template', 'An email, rebuilt from its HTML or in the editor', 'Merge fields, and pictures hosted by Pardot'],
    ['layout', 'The brand and the templates of the new workspace', 'Who owns the brand'],
    ['dynamic-content', 'Dynamic content, by segment or by field', 'The fields it depends on'],
    ['file', 'The content workspace', 'Addresses of files already shared'],
    ['redirect', 'Tracked links in emails. Others need a redirect on your website', 'Links printed or shared outside'],
    ['list', 'A segment. A fixed list becomes a campaign’s members or an imported list', 'The rule behind each dynamic list'],
    ['program', 'A flow, started by a segment or by an event', 'Its steps, read in Engagement Studio, and who is inside on the day of the move'],
    ['automation-rule', 'A record-triggered flow, or a segment', 'What it looks for and what it does'],
    ['segmentation-rule', 'A segment', 'What it looks for'],
    ['scoring', 'Engagement scores', 'Who uses the score today, and for what'],
    ['campaign', 'Salesforce campaigns', 'Campaigns that exist only in Pardot'],
    ['field', 'Fields of the lead and the contact, mapped to Data Cloud', 'Fields that exist only in Pardot'],
  ],
  confirm: ['Which brands, countries and teams are part of the move', 'Who answers for each form, program and list that is kept', 'The legal text and the kind of consent for each country', 'How long history (opens, clicks, submissions) has to stay available', 'The date after which nothing is changed in Pardot', 'The sending domains and tracker domains to move'],
  unread: [],
};

const s = (n: number) => (n > 1 ? 's' : '');
const fr: Words = {
  locale: 'fr-FR',
  areas: { consent: 'Consentement', forms: 'Formulaires et pages', lists: 'Listes et règles', programs: 'Programmes d’engagement', emails: 'E-mails et fichiers', data: 'Données et accès' },
  priorities: { high: 'Haute', medium: 'Moyenne', low: 'Basse' },
  kinds: { form: 'Formulaires', 'form-handler': 'Gestionnaires de formulaires', 'landing-page': 'Pages de destination', 'email-template': 'Modèles d’e-mail', 'email-sent': 'E-mails de liste', layout: 'Modèles de mise en page', 'dynamic-content': 'Contenu dynamique', file: 'Fichiers', redirect: 'Redirections personnalisées', list: 'Listes', program: 'Programmes d’engagement', 'automation-rule': 'Règles d’automatisation', 'segmentation-rule': 'Règles de segmentation', scoring: 'Catégories de score', campaign: 'Campagnes', field: 'Champs de prospect' },
  checks: {
    C1: { title: 'Formulaires avec un champ de consentement caché', seen: (n, of) => `${n} formulaire${s(n)} sur ${of} enregistre${n > 1 ? 'nt' : ''} le consentement dans un champ que le visiteur ne voit pas.`, why: 'Si ce champ est prérempli, toute personne qui envoie le formulaire est enregistrée comme consentante sans qu’on le lui demande. L’API ne donne pas cette valeur.', todo: 'Ouvrir le champ dans Pardot. S’il est prérempli, poser la question avec une case non cochée, et décider de la valeur de ces consentements avant de les reprendre.' },
    C2: { title: 'Formulaires sans champ de consentement ou sans lien de confidentialité', seen: (n, of) => `Il manque à ${n} formulaire${s(n)} sur ${of} un champ de consentement, un lien vers la politique de confidentialité, ou les deux.`, why: 'Rien sur le formulaire ne montre à quoi la personne a consenti. La page autour le dit peut-être : cela ne se voit pas d’ici.', todo: 'Vérifier les pages où se trouvent ces formulaires. Ajouter la question et le lien lors de la reconstruction.' },
    C3: { title: 'Gestionnaires de formulaires qui ne reçoivent pas de consentement', seen: (n, of) => `${n} gestionnaire${s(n)} sur ${of} n’${n > 1 ? 'ont' : 'a'} aucun champ de consentement.`, why: 'Si le site demande le consentement, la réponse se perd avant d’arriver dans Pardot.', todo: 'Regarder la page web derrière chacun, et transmettre aussi sa case de consentement.' },
    C4: { title: 'Adresses encore en http:', seen: (n, of) => `${n} formulaire${s(n)}, gestionnaire${s(n)}, page${s(n)} ou redirection${s(n)} sur ${of} utilise${n > 1 ? 'nt' : ''} une adresse non chiffrée.`, why: 'Ce que les personnes saisissent peut être lu en chemin, et les navigateurs avertissent ou bloquent.', todo: 'Activer HTTPS sur le domaine de suivi, puis remplacer ces adresses.' },
    C5: { title: 'Prospects à qui on ne peut pas écrire', seen: (n, of, first) => `${n.toLocaleString('fr-FR')} prospect${s(n)} sur ${first ? 'les ' : ''}${of.toLocaleString('fr-FR')}${first ? ' premiers comptés' : ''} ${n > 1 ? 'sont désabonnés, marqués' : 'est désabonné, marqué'} « ne pas envoyer d’e-mail » ou ${n > 1 ? 'ont' : 'a'} une adresse refusée.`, why: 'Si leur choix n’est pas repris en premier, ils recevront de nouveau des e-mails depuis le nouveau système.', todo: 'Reprendre les désabonnements comme consentements avant tout envoi, et ne pas reprendre les adresses refusées.' },
    F1: { title: 'Souvent vus, jamais remplis', seen: (n) => `${n} formulaire${s(n)} ou page${s(n)} ${n > 1 ? 'ont' : 'a'} au moins 100 vues et aucun envoi.`, why: 'Soit le formulaire est cassé ou trop long, soit ses réponses partent ailleurs.', todo: 'Faire un envoi de test pour chacun. Ne reconstruire que ceux qui doivent fonctionner.' },
    F2: { title: 'Tests, copies et anciennes versions', seen: (n, of) => `Le nom de ${n} élément${s(n)} sur ${of} indique un test, une copie ou une ancienne version.`, why: 'Ils cachent ceux qui comptent et allongent la migration.', todo: 'Faire confirmer par leur responsable, puis ne pas les reprendre.' },
    F3: { title: 'Formulaires et pages que personne n’utilise', seen: (n, of) => `${n} formulaire${s(n)}, gestionnaire${s(n)} ou page${s(n)} sur ${of} ne montre${n > 1 ? 'nt' : ''} aucune utilisation.`, why: 'Les reconstruire coûte du temps pour rien.', todo: 'Vérifier qu’aucun site ne les appelle encore, puis ne pas les reprendre.' },
    F4: { title: 'Pas modifiés depuis deux ans', seen: (n, of) => `La dernière modification de ${n} formulaire${s(n)}, gestionnaire${s(n)} ou page${s(n)} sur ${of} date de plus de deux ans.`, why: 'Leurs textes, mentions légales et champs sont peut-être dépassés.', todo: 'Relire ceux qui servent encore avant de les reconstruire.' },
    F5: { title: 'Noms de champ sans signification', seen: (n, of) => `${n} gestionnaire${s(n)} sur ${of} ${n > 1 ? 'ont' : 'a'} des champs nommés comme « input_3 ».`, why: 'Impossible de savoir ce qui est envoyé sans ouvrir le code du site, et un changement là-bas casse le gestionnaire sans bruit.', todo: 'Noter ce que contient chacun, et lui donner un vrai nom dans le nouveau formulaire.' },
    F6: { title: 'Gestionnaires avec les mêmes champs', seen: (n, of) => `${n} gestionnaire${s(n)} sur ${of} ${n > 1 ? 'partagent leurs' : 'partage ses'} champs avec au moins deux autres.`, why: 'Ils font le même travail. Un seul formulaire avec un champ source caché peut remplacer chaque groupe.', todo: 'Prévoir un nouveau formulaire par groupe.' },
    L1: { title: 'Listes vides', seen: (n, of) => `${n} liste${s(n)} sur ${of} ${n > 1 ? 'sont vides' : 'est vide'}.`, why: 'Ce sont des restes, ou ce qui devait les remplir ne marche plus.', todo: 'Ne pas les reprendre, après avoir vérifié celles qu’un programme utilise.' },
    L2: { title: 'Listes que rien n’utilise', seen: (n, of) => `${n} liste${s(n)} sur ${of} ne ${n > 1 ? 'sont utilisées' : 'est utilisée'} par aucun programme ni e-mail envoyé parmi ceux qui ont été lus.`, why: 'Elles servent peut-être seulement à des rapports, ou sont oubliées. Des règles ou des actions de complétion peuvent encore les utiliser : cela ne peut pas être lu.', todo: 'Demander à leur responsable à quoi sert chacune avant d’en faire un segment.' },
    L3: { title: 'Règles qui ne correspondent à personne', seen: (n, of) => `${n} règle${s(n)} sur ${of} ne correspond${n > 1 ? 'ent' : ''} à aucun prospect.`, why: 'Elles cherchent quelque chose qui n’existe plus.', todo: 'Ne pas les reprendre.' },
    L4: { title: 'Règles en pause', seen: (n, of) => `${n} règle${s(n)} sur ${of} ${n > 1 ? 'sont' : 'est'} en pause.`, why: 'Personne ne sait si elles servent encore.', todo: 'Décider pour chacune : la reprendre ou l’abandonner.' },
    L5: { title: 'Noms sans convention', seen: (n, of) => `Le nom de ${n} liste${s(n)}, règle${s(n)} ou programme${s(n)} sur ${of} ne suit aucune convention.`, why: 'Difficile de savoir à quoi ils servent, à qui ils sont et de quand ils datent.', todo: 'Convenir d’une règle de nommage (marque, objectif, date) et l’appliquer à tout ce qui est reconstruit.' },
    P1: { title: 'Programmes actifs sans personne à faire entrer', seen: (n, of) => `${n} programme${s(n)} actif${s(n)} sur ${of} n’${n > 1 ? 'ont' : 'a'} aucune liste, ou seulement des listes vides.`, why: 'Ils tournent pour rien, ou une liste qui devait les alimenter ne le fait plus.', todo: 'Vérifier ce qui remplissait leurs listes. Ne pas les reprendre s’ils ne manquent à personne.' },
    P2: { title: 'Programmes actifs depuis plus de deux ans', seen: (n, of) => `${n} programme${s(n)} actif${s(n)} sur ${of} ${n > 1 ? 'ont' : 'a'} démarré il y a plus de deux ans.`, why: 'Leurs e-mails et leurs offres sont peut-être dépassés, et les mêmes personnes peuvent les recevoir plusieurs fois.', todo: 'Les relire avec leur responsable avant de les reconstruire.' },
    P3: { title: 'Programmes arrêtés en cours de route', seen: (n, of) => `${n} programme${s(n)} sur ${of} ${n > 1 ? 'sont' : 'est'} en pause.`, why: 'Les personnes qui s’y trouvent sont bloquées entre deux étapes.', todo: 'Décider qui continue dans le nouveau système, et à partir de quelle étape.' },
    E1: { title: 'Modèles d’e-mail jamais envoyés', seen: (n, of) => `${n} modèle${s(n)} d’e-mail sur ${of} n’${n > 1 ? 'ont' : 'a'} jamais été envoyé${s(n)}.`, why: 'Ce sont des brouillons ou des tests.', todo: 'Ne pas les reprendre.' },
    E2: { title: 'Fichiers portant le même nom', seen: (n, of) => `${n} fichier${s(n)} sur ${of} ${n > 1 ? 'ont' : 'a'} le même nom qu’un autre.`, why: 'On ne sait pas lequel est à jour, et l’ancien peut être téléchargé.', todo: 'N’en garder qu’un de chaque.' },
    E3: { title: 'Fichiers de plus de 1 Mo', seen: (n, of) => `${n} fichier${s(n)} sur ${of} dépasse${n > 1 ? 'nt' : ''} 1 Mo.`, why: 'Des images de cette taille ralentissent les e-mails et les pages sur un téléphone.', todo: 'Réduire les images avant de les reprendre.' },
    E4: { title: 'Images cassées dans les e-mails', seen: (n, of) => `${n} image${s(n)} sur ${of} ne se charge${n > 1 ? 'nt' : ''} plus.`, why: 'Le lecteur voit un cadre vide.', todo: 'Les remplacer, ou ne pas reprendre l’e-mail.' },
    E5: { title: 'Redirections vers des pages disparues', seen: (n, of) => `${n} redirection${s(n)} sur ${of} mène${n > 1 ? 'nt' : ''} à une page qui ne répond pas.`, why: 'Les liens d’anciens e-mails et documents ne mènent nulle part.', todo: 'Les diriger vers une page qui existe, ou ne pas les reprendre.' },
    D1: { title: 'Champs de prospect jamais remplis', seen: (n, of) => `${n} champ${s(n)} de prospect sur ${of} ${n > 1 ? 'sont vides' : 'est vide'} pour tout le monde.`, why: 'Il faudrait les recréer et les mapper pour rien.', todo: 'Ne pas les reprendre, après avoir vérifié qu’aucun formulaire ni aucune synchronisation n’y écrit.' },
    D2: { title: 'Deux champs pour la même chose', seen: (n) => `${n} champ${s(n)} de prospect semble${n > 1 ? 'nt' : ''} contenir la même chose qu’un autre.`, why: 'La même réponse se trouve à deux endroits, et les deux peuvent se contredire.', todo: 'Choisir celui à garder et fusionner les valeurs avant la migration.' },
    D3: { title: 'Beaucoup d’administrateurs', seen: (n, of) => `${n} utilisateur${s(n)} sur ${of} ${n > 1 ? 'sont administrateurs' : 'est administrateur'}.`, why: 'Chacun peut exporter tous les prospects et modifier les paramètres.', todo: 'En garder deux ou trois. Donner aux autres le rôle dont ils ont besoin.' },
    D4: { title: 'Dernière modification par une personne partie', seen: (n, of) => `La dernière modification de ${n} élément${s(n)} sur ${of} a été faite par un utilisateur qui n’existe plus.`, why: 'Personne n’en est responsable.', todo: 'Nommer un responsable pour chaque élément repris.' },
  },
  notes: {
    hidden: (f) => `Champ caché : ${f}`,
    noConsent: 'Pas de champ de consentement',
    noPrivacy: 'Pas de lien de confidentialité',
    neither: 'Ni champ de consentement, ni lien de confidentialité',
    optedOut: 'Désabonnés',
    doNotEmail: 'Marqués « ne pas envoyer d’e-mail »',
    bounced: 'Adresse refusée',
    notInFile: 'Pas dans le fichier',
    views: (n) => `${n.toLocaleString('fr-FR')} vues`,
    changed: (d) => `Dernière modification le ${d}`,
    fields: (names) => `Champs : ${names}`,
    group: (n, names) => `Groupe ${n} : ${names}`,
    members: (n) => `${n.toLocaleString('fr-FR')} personne${s(n)}`,
    noList: 'Aucune liste',
    emptyLists: 'Seulement des listes vides',
    since: (d) => `Depuis le ${d}`,
    times: (n) => `${n} fichiers portent ce nom`,
    size: (mb) => `${mb} Mo`,
    status: (n) => `Répond ${n}`,
    noAnswer: 'Pas de réponse',
    sameAs: (name) => `Comme « ${name} »`,
    admin: 'Administrateur',
    by: (name) => `Modifié par ${name}`,
  },
  skipped: {
    kind: (k) => `Non lu : ${k}.`,
    detail: {
      use: 'Les vues, envois et clics n’ont pas été lus.',
      emails: 'Le HTML des e-mails n’a pas été lu.',
      sends: 'Le nombre d’envois des modèles n’a pas été lu.',
      pages: 'Le HTML des pages de destination n’a pas été lu.',
      members: 'Le nombre de personnes par liste n’a pas été lu.',
      recipients: 'Les listes destinataires des e-mails n’ont pas été lues.',
      programs: 'Ce qui démarre chaque programme n’a pas été lu.',
      choices: 'Les choix des champs de formulaire n’ont pas été lus.',
      prospects: 'Les prospects n’ont pas été comptés.',
    },
    partly: { programs: 'Ce qui démarre chaque programme n’a pas été lu pour tous.', recipients: 'Les listes destinataires n’ont pas été lues pour tous les e-mails.', emails: 'Les e-mails envoyés n’ont pas tous été lus : on ne sait pas lesquels sont partis.' },
    nothing: (k) => `Rien à examiner : aucun élément (${k}) n’a ce qu’il faut pour ce contrôle.`,
    notTried: (n, of) => `Adresses impossibles à essayer d’ici : ${n} sur ${of}. Seules les adresses web publiques le sont.`,
    notInFile: (r) => `Le fichier n’a pas de colonne pour : ${r}.`,
    asked: 'Fait seulement à la demande : chaque adresse est appelée.',
    whole: 'Tous les prospects n’ont pas été comptés : un champ vide ne se distingue pas d’un champ rare.',
    offline: 'Aucune adresse n’a répondu : cela en dit plus sur la connexion internet que sur elles.',
    some: (n, of) => `Impossible à dire pour ${n} sur ${of} : non lu, ou dans un état inconnu ici.`,
    first: (n) => `Seuls les ${n.toLocaleString('fr-FR')} premiers prospects ont été comptés.`,
    users: 'Les fichiers ne disent pas quels utilisateurs ont été supprimés.',
  },
  never: [
    ['Actions de complétion qui donnent le consentement à tout le monde', 'L’API de Pardot ne donne pas les actions de complétion. Regarder à la fin de chaque formulaire et gestionnaire.'],
    ['Fiches de test dans des listes utilisées', 'Il faudrait les adresses e-mail des membres, qui ne sont pas lues ici. Chercher votre propre domaine dans chaque liste.'],
    ['Connecteurs au nom d’une personne', 'L’API de Pardot ne donne pas les connecteurs. Regarder dans ses paramètres, sous Connecteurs.'],
    ['Critères des règles et étapes des programmes', 'L’API de Pardot ne les donne pas. Les ouvrir un par un dans Pardot.'],
  ],
  report: {
    title: (name) => `Audit Pardot : ${name}`,
    scope: 'Périmètre et méthode',
    method: ({ api, files, day, calls }) => [api && `Lu le ${day} par l’API de Pardot (version 5, ${calls.toLocaleString('fr-FR')} appels), sans rien modifier.`, files.length && `${api ? 'Complété par' : `Lu le ${day} à partir de`} ${files.length === 1 ? 'un fichier exporté' : `${files.length} fichiers exportés`} de Pardot : ${files.join(', ')}.`].filter(Boolean).join(' '),
    counted: (d) => `Les vues, envois et clics sont comptés depuis le ${d}. « Aucune utilisation » veut dire aucune depuis cette date.`,
    notRead: 'Ce qui n’a pas pu être lu',
    what: 'Quoi',
    reason: 'Pourquoi',
    figures: 'Chiffres clés',
    figure: 'Chiffre',
    number: 'Nombre',
    exists: 'L’existant',
    kind: 'Type',
    seen: 'Ce qui a été vu',
    total: 'Total',
    used: 'Utilisés',
    dead: 'Sans utilisation constatée',
    unknown: 'Indéterminé',
    findings: 'Constats',
    head: ['Réf.', 'Constat', 'Impact', 'À faire', 'Priorité'],
    none: 'Aucun constat dans ce qui a été vérifié.',
    clean: 'Vérifié, rien à signaler',
    uncheckedTitle: 'Non vérifié',
    items: (n, of) => `Les ${n} premiers sur ${of}. Le fichier Excel les contient tous.`,
    target: 'De Pardot à Marketing Cloud Next',
    targetNote: 'Un point de départ pour la conception, à vérifier selon votre édition et la version utilisée.',
    targetHead: ['Aujourd’hui', 'Dans Marketing Cloud Next', 'À vérifier'],
    confirm: 'À confirmer',
    prospects: 'Prospects',
    blocked: 'Prospects à qui on ne peut pas écrire',
    quiet: 'Prospects sans activité depuis deux ans',
    users: 'Utilisateurs actifs',
    admins: 'Administrateurs',
    notReadCell: 'Non lu',
  },
  targets: [
    ['form', 'Un formulaire sur une page de destination, avec un flux qui enregistre les réponses', 'Où chaque champ est stocké, et la question du consentement'],
    ['form-handler', 'Un nouveau formulaire, ou le site qui envoie ses données à Salesforce', 'Ce que l’équipe web peut changer sur chaque site'],
    ['landing-page', 'Une page de destination', 'Le domaine et les adresses déjà utilisées'],
    ['email-template', 'Un e-mail, reconstruit à partir de son HTML ou dans l’éditeur', 'Les champs de fusion et les images hébergées par Pardot'],
    ['layout', 'La marque et les modèles du nouvel espace de travail', 'Qui est responsable de la marque'],
    ['dynamic-content', 'Du contenu dynamique, par segment ou par champ', 'Les champs dont il dépend'],
    ['file', 'L’espace de travail de contenu', 'Les adresses de fichiers déjà partagées'],
    ['redirect', 'Des liens suivis dans les e-mails. Les autres demandent une redirection sur votre site', 'Les liens imprimés ou partagés à l’extérieur'],
    ['list', 'Un segment. Une liste fixe devient les membres d’une campagne ou une liste importée', 'La règle derrière chaque liste dynamique'],
    ['program', 'Un flux, démarré par un segment ou un événement', 'Ses étapes, lues dans Engagement Studio, et qui s’y trouve le jour de la bascule'],
    ['automation-rule', 'Un flux déclenché par un enregistrement, ou un segment', 'Ce qu’elle cherche et ce qu’elle fait'],
    ['segmentation-rule', 'Un segment', 'Ce qu’elle cherche'],
    ['scoring', 'Des scores d’engagement', 'Qui utilise le score aujourd’hui, et pour quoi'],
    ['campaign', 'Des campagnes Salesforce', 'Les campagnes qui n’existent que dans Pardot'],
    ['field', 'Des champs de la piste et du contact, mappés dans Data Cloud', 'Les champs qui n’existent que dans Pardot'],
  ],
  confirm: ['Les marques, pays et équipes concernés par la migration', 'Le responsable de chaque formulaire, programme et liste conservés', 'Le texte légal et le type de consentement pour chaque pays', 'La durée pendant laquelle l’historique (ouvertures, clics, envois) doit rester disponible', 'La date à partir de laquelle rien n’est plus modifié dans Pardot', 'Les domaines d’envoi et de suivi à reprendre'],
  unread: [
    [/^The account’s name and edition$/, 'Le nom et l’édition du compte'],
    [/^Users$/, 'Utilisateurs'],
    [/^Folders$/, 'Dossiers'],
    [/^Tracker domains$/, 'Domaines de suivi'],
    [/^The fields of forms$/, 'Les champs des formulaires'],
    [/^The fields of form handlers$/, 'Les champs des gestionnaires de formulaires'],
    [/^Views, submissions and clicks$/, 'Vues, envois et clics'],
    [/^How many people each list has$/, 'Le nombre de personnes par liste'],
    [/^What starts each program, and since when$/, 'Ce qui démarre chaque programme, et depuis quand'],
    [/^Which lists each email went to$/, 'Les listes destinataires de chaque e-mail'],
    [/^How often each template was sent$/, 'Le nombre d’envois de chaque modèle'],
    [/^The HTML of each template$/, 'Le HTML de chaque modèle'],
    [/^The HTML of each landing page$/, 'Le HTML de chaque page de destination'],
    [/^The choices of form fields$/, 'Les choix des champs de formulaire'],
    [/^Prospects, as numbers only$/, 'Les prospects, en nombre seulement'],
    [/^How often prospect fields are filled$/, 'Le taux de remplissage des champs de prospect'],
    [/^Only their names\./, 'Seulement leurs noms.'],
    [/(\d+) of (\d+) couldn’t be read\./, '$1 sur $2 n’ont pas pu être lus.'],
    [/Read for (\d+) of (\d+)\./, 'Lu pour $1 sur $2.'],
    [/Pardot says: /, 'Pardot répond : '],
    [/Pardot answered (\d+) without saying why\./, 'Pardot a répondu $1 sans dire pourquoi.'],
    [/The answer is too big to read here\./, 'La réponse est trop grande pour être lue ici.'],
    [/Stopped at the [\d,.\s\u202f]+ calls you allowed\./, 'Arrêté à la limite d’appels fixée.'],
    [/Stopped\.$/, 'Arrêté.'],
  ],
};

export const WORDS: Record<Lang, Words> = { en, fr };
