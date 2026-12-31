// What the website needs for one form handler (Form Handlers page): the form as HTML, the identifiers, the code for a
// server, and what goes wrong most.

import { useMemo, useState } from 'react';
import type { DeskForm, Facts, Identifying } from '../lib/form-desk';
import type { Shape } from '../lib/form-desk-flow';
import { formHtml, hiddenHtml, serverJs, WRONG_MOST } from '../lib/form-desk-site';
import { questionsOf, type HandlerField } from '../lib/form-desk-try';
import { submitAddress } from '../lib/migration-forms';
import type { Org } from '../lib/types';
import { CodeBox } from './ConsentParts';
import { Hint, Note } from './DataIO';
import { Steps } from './MigrateParts';
import { Section, Select } from './Panels';

export function FormSite({ org, form, shape, fields, facts, ids }: { org: Org; form: DeskForm; shape: Shape; fields: HandlerField[]; facts: Facts; ids: Identifying | null }) {
  const questions = useMemo(() => questionsOf(fields, shape, facts.fields, ids?.input ?? ''), [fields, shape, facts, ids]);
  const [chosen, setChosen] = useState(ids?.values[0]?.value ?? '');
  const one = ids?.values.find((v) => v.value === chosen);
  if (!form.handler) return <Note tone="amber">This is a form, not a form handler: Salesforce makes its code. Open it in the content builder, publish it, and copy the code from there.</Note>;
  const address = submitAddress(org.instanceUrl, '66.0', form.key);
  return (
    <>
      <Hint>A page can’t send to Salesforce with HTML alone: the address asks for a sign-in. Salesforce gives two pieces of code that do it, on the form handler, under Code Snippet. This page can’t read those, so the HTML below says where they go.</Hint>
      {!!ids?.values.length && (
        <Section title="Which form">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Select plain label="Identifier" value={chosen} onChange={setChosen} options={ids.values.map((v) => ({ value: v.value, label: v.value }))} />
            <Hint>{one?.campaign ? one.campaign.name : one?.campaign === null ? 'No campaign has it.' : ''}</Hint>
          </div>
          <CodeBox label="the hidden field" text={hiddenHtml(ids.input, one ?? { value: chosen, campaign: null })} />
        </Section>
      )}
      <Section title="The form"><CodeBox label="the form’s HTML" text={formHtml(questions, ids, chosen)} height={360} /></Section>
      <Section title="From a server instead">
        <Hint>The website sends the answers to its own server, and the server sends them on. The server needs a connected app’s token, and the website’s address on the org’s CORS list, in Setup.</Hint>
        <CodeBox label="the address" text={address} />
        <CodeBox label="the server’s code" text={serverJs(address, questions)} height={320} />
      </Section>
      <Section title="What goes wrong most"><Steps items={WRONG_MOST(ids?.input ?? '')} /></Section>
    </>
  );
}
