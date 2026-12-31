// A pretend Salesforce CLI with Tableau Next orgs behind it, for the tests in
// `tableau.rs`. It keeps what each org has in <folder>/orgs.json, by path, and
// refuses what Salesforce refuses: Ids and web addresses in what it's sent, and
// assets whose workspace, model or visualization isn't there.
//
//   node fake-tableau.mjs <folder> api request rest <path> [--method POST|PUT|PATCH --body @file] --target-org <username> --json

import fs from 'node:fs'
import path from 'node:path'

const [folder, ...argv] = process.argv.slice(2)
const FILE = path.join(folder, 'orgs.json')
const orgs = JSON.parse(fs.readFileSync(FILE, 'utf8'))
const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const org = orgs[flag('--target-org')]

const print = (result, status = 0) => {
  console.log(JSON.stringify({ status, result }))
  process.exit(status)
}
const answer = (statusCode, body) => print({ statusCode, headers: {}, body }, statusCode < 300 ? 0 : 1)
const refuse = (errorCode, message, code = 400) => answer(code, [{ errorCode, message }])

if (argv[0] === 'data') {
  print({ records: [{ Id: org.id, Name: 'Acme', IsSandbox: org.sandbox, OrganizationType: 'Enterprise Edition', TrialExpirationDate: null }], totalSize: 1, done: true })
}
if (argv[3] === 'services/data') answer(200, [{ label: 'A release', url: '/x', version: org.version ?? '68.0' }])
const at = argv[3].replace(/^\/?services\/data\/v[\d.]+\/?/, '')
const has = org.has
const MODELS = 'ssot/semantic/models'

const method = flag('--method') ?? 'GET'
if (method === 'GET') {
  // 100 at a time, unless asked for more.
  const [list, query] = at.split('?')
  const [limit, offset] = [['limit', 100], ['offset', 0]].map(([k, usual]) => Number(new URLSearchParams(query).get(k) ?? usual))
  const page = [offset, offset + limit]
  if (at.startsWith('tableau/workspaces?')) {
    const all = Object.entries(has).filter(([k]) => /^tableau\/workspaces\/\w+$/.test(k))
    answer(200, { workspaces: all.map(([, v]) => v).slice(...page) })
  }
  if (has[list]?.workspaceAssets) answer(200, { workspaceAssets: has[list].workspaceAssets.slice(...page) })
  // Made with a newer release: an older version can't read it.
  const asked = Number(/\/v([\d.]+)/.exec(argv[3])?.[1])
  if (org.since?.[at] > asked) refuse('DOWNGRADE_VERSION_ERROR', 'Made with a newer version')
  if (has[at]) answer(200, asked < 69 ? JSON.parse(JSON.stringify(has[at], (k, v) => (k === 'brandNew' ? undefined : v))) : has[at])
  const field = /^(.+)\/calculated-measurements\/(\w+)$/.exec(at)
  const found = field && has[field[1]]?.semanticCalculatedMeasurements.find((c) => c.apiName === field[2])
  if (found) answer(200, found)
  if (at.startsWith(MODELS)) answer(404, { message: 'Semantic object not found: The semantic entity doesn&#39;t exist.' })
  if (at.startsWith('ssot/data-lake-objects')) refuse('INVALID_INPUT', 'Please provide a valid recordId of type DataLakeObjectInstance or a valid developerName for a Data Lake Object.')
  refuse('RESOURCE_NOT_FOUND', "We couldn't find it.", 404)
}

const body = JSON.parse(fs.readFileSync(flag('--body').slice(1), 'utf8'))
const text = JSON.stringify(body)
const bad = /"(id|url|createdBy|\w+Url)":/.exec(text)
if (bad) refuse('JSON_PARSER_ERROR', `Unrecognized field ${bad[1]}`)
if (text.includes('&quot;')) refuse('INVALID_INPUT', 'Escaped twice')
// Row counts and metrics are only taken once the model is there.
if (at === MODELS && (body.semanticMetrics || /isSystemDefinition/.test(text))) refuse('INVALID_INPUT', 'Not in a new model')
if (method === 'PATCH' && at.startsWith(MODELS)) refuse('INVALID_INPUT', 'Properties cannot be modified')
const need = (p) => has[p] || refuse('INVALID_INPUT', `${p} isn't there`)
if (at === MODELS && body.workspaceId !== need('tableau/workspaces/Sales').id) refuse('INVALID_INPUT', 'No such workspace')
if (at.startsWith('tableau/visualizations')) need(`${MODELS}/${body.dataSource.name}`)
if (at.startsWith('tableau/dashboards')) {
  for (const w of Object.values(body.widgets)) {
    if (w.type === 'visualization') need(`tableau/visualizations/${w.source.name}`)
    if (w.type === 'metric' && w.parameters.metricOption.sdmId !== need(`${MODELS}/${w.parameters.metricOption.sdmApiName}`).id) refuse('INVALID_INPUT', 'Another org’s model')
    w.status = 'Ok'
  }
}
if (at.endsWith('/metrics') && org.noMetrics) refuse('INVALID_INPUT', 'Metrics are off')
const save = (key, value) => {
  has[key] = value
  fs.writeFileSync(FILE, JSON.stringify(orgs))
  answer(method === 'POST' ? 201 : 200, value)
}
// One calculated field of a model.
const calc = /^(ssot\/semantic\/models\/\w+)\/calculated-measurements\/(\w+)$/.exec(at)
if (calc) {
  const model = need(calc[1])
  save(calc[1], { ...model, semanticCalculatedMeasurements: model.semanticCalculatedMeasurements.map((c) => (c.apiName === calc[2] ? body : c)) })
}
const part = /^(ssot\/semantic\/models\/\w+)\/([\w-]+)$/.exec(at)
if (part) {
  const model = need(part[1])
  const list = part[2] === 'metrics' ? 'semanticMetrics' : 'semanticCalculatedMeasurements'
  save(part[1], { ...model, [list]: [...(model[list] ?? []), body] })
}
// PUT replaces everything, so what's left out is gone; PATCH keeps it.
if (method !== 'POST') save(at, { ...(method === 'PATCH' ? need(at) : {}), ...body, id: need(at).id })
save(`${at}/${body.name ?? body.apiName}`, { ...body, id: `new-${Object.keys(has).length}` })
