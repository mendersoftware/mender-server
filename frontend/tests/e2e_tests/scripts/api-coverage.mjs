// Copyright 2026 Northern.tech AS
//
//    Licensed under the Apache License, Version 2.0 (the "License");
//    you may not use this file except in compliance with the License.
//    You may obtain a copy of the License at
//
//        http://www.apache.org/licenses/LICENSE-2.0
//
//    Unless required by applicable law or agreed to in writing, software
//    distributed under the License is distributed on an "AS IS" BASIS,
//    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//    See the License for the specific language governing permissions and
//    limitations under the License.
// Compares the api calls the UI made during the e2e runs (recorded with RECORD_HAR set, see utils/har.ts) with the
// published api spec, and renders the calls into an "observed" OpenAPI spec using mitm2openapi.
// The coverage is computed from the raw HAR entries, mitm2openapi only renders the observed specs.
//
// usage: node scripts/api-coverage.mjs --har <dir> [--har <dir>...] --spec <file|url> --out <dir> [--work <dir>]
//  --har   directories holding the recordings as <label>/<suite>/*.har (label = test environment)
//  --spec  the published spec to compare against, e.g. https://docs.mender.io/api/openapi.yaml
//  --out   where to put coverage.json, coverage.md & the observed specs
//  --work  keeps the merged HAR files & templates there, instead of a temporary directory that is removed afterwards
// mitm2openapi is taken from the PATH or the MITM2OPENAPI environment variable, without it the observed specs are skipped.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import YAML from 'yaml';

const scopes = { management: '/api/management/', sudo: '/api/sudo/' };
const httpMethods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
// uuids, mongo object ids & numbers - the kinds of ids that show up in the paths of the mender apis
const idPattern = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24}|\d+)$/i;
// the recordings come from different hosts (docker, admin panel, staging), mitm2openapi needs them to share one
const observedOrigin = 'https://mender.local';
const mitm2openapi = process.env.MITM2OPENAPI || 'mitm2openapi';
const usage = 'usage: node scripts/api-coverage.mjs --har <dir> [--har <dir>...] --spec <file|url> --out <dir> [--work <dir>]';

const toPercent = (covered, total) => (total ? Math.round((covered / total) * 10000) / 100 : 0);
const toSummary = (covered, total) => ({ covered, total, percent: toPercent(covered, total) });
const formatPercent = ({ percent }) => `${percent.toFixed(2)}%`;
const sorted = values => [...values].sort((a, b) => (typeof a === 'number' ? a - b : String(a).localeCompare(String(b))));
const isSuccessful = status => status >= 200 && status < 400;

const getScope = pathname => Object.keys(scopes).find(scope => pathname.startsWith(scopes[scope]));
// /api/<scope>/<version>/<service>/...
const getService = pathname => pathname.split('/')[4] ?? '';
const toSegments = pathname => pathname.split('/').filter(Boolean);
const compileTemplate = template => toSegments(template).map(segment => (/^\{[^}]+\}$/.test(segment) ? { param: segment.slice(1, -1) } : { literal: segment }));
const isLiteral = segment => segment.literal !== undefined;

// Most literal segments first, then whichever has a literal where the other has a param first, so that
// `/devices/count` wins over `/devices/{id}`. mitm2openapi takes the first matching template, so it gets the same order.
const bySpecificity = ({ segments: a }, { segments: b }) => {
  // only templates with the same number of segments can match the same path
  if (a.length !== b.length) {
    return a.length - b.length;
  }
  const literalDifference = b.filter(isLiteral).length - a.filter(isLiteral).length;
  if (literalDifference) {
    return literalDifference;
  }
  const index = a.findIndex((segment, i) => isLiteral(segment) !== isLiteral(b[i]));
  return index === -1 ? 0 : isLiteral(a[index]) ? -1 : 1;
};
const isMatching = (segments, template) =>
  segments.length === template.segments.length && template.segments.every((segment, i) => !isLiteral(segment) || segment.literal === segments[i]);

// ids in a path get collapsed, so repeated calls to an endpoint that is missing from the spec are grouped together
const collapseIds = segments => {
  const idCount = segments.filter(segment => idPattern.test(segment)).length;
  let index = 0;
  return segments.map(segment => (idPattern.test(segment) ? `{id${idCount > 1 ? ++index : ''}}` : segment));
};

const findHarFiles = directory => {
  if (!fs.existsSync(directory)) {
    console.warn(`${directory} does not exist, no recordings to take from there`);
    return [];
  }
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.har'))
    .map(entry => path.join(entry.parentPath, entry.name))
    .sort();
};

// a worker that gets killed mid-test can leave empty or truncated files behind
const readHar = file => {
  try {
    const { log } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(log?.entries)) {
      throw new Error('it has no log.entries');
    }
    return log;
  } catch (error) {
    console.warn(`skipping ${file}, as ${error.message}`);
    return undefined;
  }
};

const loadSpec = async source => {
  if (!/^https?:\/\//.test(source)) {
    return YAML.parse(fs.readFileSync(source, 'utf8'));
  }
  const response = await fetch(source);
  if (!response.ok) {
    throw new Error(`retrieving the api spec from ${source} failed with ${response.status} ${response.statusText}`);
  }
  return YAML.parse(await response.text());
};

const indexSpec = spec => {
  // the published spec has absolute paths, but in case they ever become relative to a server base path
  const basePath = new URL(spec.servers?.[0]?.url ?? '/', observedOrigin).pathname.replace(/\/$/, '');
  const templates = [];
  const operations = [];
  for (const [relativePath, pathItem] of Object.entries(spec.paths ?? {})) {
    const template = `${basePath}${relativePath}`;
    const scope = getScope(template);
    if (!scope) {
      continue;
    }
    const segments = compileTemplate(template);
    templates.push({ path: template, segments });
    for (const method of httpMethods.filter(method => pathItem[method])) {
      operations.push({
        method: method.toUpperCase(),
        path: template,
        scope,
        service: getService(template),
        tags: pathItem[method].tags ?? [],
        segments,
        calls: 0,
        suites: new Set(),
        labels: new Set(),
        statusCodes: new Set()
      });
    }
  }
  if (!operations.length) {
    throw new Error(`the api spec contains no operations below ${Object.values(scopes).join(' or ')}`);
  }
  templates.sort(bySpecificity);
  operations.sort(bySpecificity);
  return { operations, templates };
};

const collectObservations = harDirectories => {
  const files = harDirectories.flatMap(findHarFiles);
  const observations = [];
  const stats = { files: files.length, skippedFiles: 0, entries: 0, outOfScopeEntries: 0, labels: new Set(), suites: new Set() };
  let creator;
  for (const file of files) {
    const log = readHar(file);
    if (!log) {
      stats.skippedFiles++;
      continue;
    }
    creator = creator ?? log.creator;
    const suite = path.basename(path.dirname(file));
    const label = path.basename(path.dirname(path.dirname(file)));
    stats.labels.add(label);
    stats.suites.add(suite);
    for (const entry of log.entries) {
      stats.entries++;
      const url = URL.parse(entry.request?.url ?? '');
      const scope = url && getScope(url.pathname);
      if (!scope) {
        stats.outOfScopeEntries++;
        continue;
      }
      // mitm2openapi matches the templates exactly, so a trailing slash would keep a call out of the observed spec
      const pathname = url.pathname.replace(/\/+$/, '');
      const normalizedEntry = { ...entry, request: { ...entry.request, url: `${observedOrigin}${pathname}${url.search}` } };
      // pages are not merged, so references to them would dangle
      delete normalizedEntry.pageref;
      observations.push({
        entry: normalizedEntry,
        label,
        method: entry.request.method.toUpperCase(),
        scope,
        segments: toSegments(url.pathname),
        status: entry.response?.status,
        suite
      });
    }
  }
  return { creator, observations, stats };
};

// Each observation gets the operation it covers (if any) and the template it is filed under in the observed spec:
// the operation path, a spec path the call fits (just not with this method), or the call path with its ids collapsed.
const matchObservations = (observations, { operations, templates }) => {
  const undocumented = new Map();
  for (const observation of observations) {
    const { label, method, scope, segments, status, suite } = observation;
    const operation = operations.find(operation => operation.method === method && isMatching(segments, operation));
    if (operation) {
      operation.calls++;
      operation.suites.add(suite);
      operation.labels.add(label);
      operation.statusCodes.add(status);
      observation.template = operation.path;
      continue;
    }
    const collapsedPath = `/${collapseIds(segments).join('/')}`;
    observation.template = templates.find(template => isMatching(segments, template))?.path ?? collapsedPath;
    const key = `${method} ${collapsedPath}`;
    const call = undocumented.get(key) ?? { method, path: collapsedPath, scope, count: 0, suites: new Set(), labels: new Set(), statusCodes: new Set() };
    call.count++;
    call.suites.add(suite);
    call.labels.add(label);
    call.statusCodes.add(status);
    undocumented.set(key, call);
  }
  return [...undocumented.values()].sort((a, b) => b.count - a.count || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
};

const writeMergedHar = (file, observations, creator) => {
  const entries = observations.map(({ entry }) => entry).sort((a, b) => String(a.startedDateTime).localeCompare(String(b.startedDateTime)));
  fs.writeFileSync(file, JSON.stringify({ log: { version: '1.2', creator: creator ?? { name: 'api-coverage', version: '1' }, entries } }));
};

const writeTemplates = (file, observations) => {
  const templates = [...new Set(observations.map(({ template }) => template))].map(template => ({ path: template, segments: compileTemplate(template) }));
  fs.writeFileSync(file, YAML.stringify({ 'x-path-templates': templates.sort(bySpecificity).map(({ path }) => path) }));
};

const isMitm2openapiAvailable = () => {
  const { error } = spawnSync(mitm2openapi, ['--version'], { stdio: 'ignore' });
  if (error) {
    console.warn(`${mitm2openapi} is not available (${error.message}), skipping the observed api specs`);
    return false;
  }
  return true;
};

// returns the names of the specs that couldn't be generated
const generateObservedSpecs = ({ creator, observations, out, work }) => {
  const specsDirectory = path.join(out, 'openapi');
  fs.mkdirSync(specsDirectory, { recursive: true });
  const observationsByName = Map.groupBy(observations, ({ suite }) => suite);
  observationsByName.set('all', observations);
  const failures = [];
  for (const [name, namedObservations] of [...observationsByName.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const harFile = path.join(work, `${name}.har`);
    const templatesFile = path.join(work, `${name}.templates.yaml`);
    writeMergedHar(harFile, namedObservations, creator);
    writeTemplates(templatesFile, namedObservations);
    // headers are only part of the spec with --include-headers, so authorization & cookies stay out of it anyway
    // prettier-ignore
    const args = [
      'generate',
      '--input', harFile,
      '--templates', templatesFile,
      '--output', path.join(specsDirectory, `${name}.yaml`),
      '--prefix', observedOrigin,
      '--openapi-title', `Mender API as observed in the GUI e2e tests (${name})`,
      '--max-examples', '2',
      '--report', path.join(specsDirectory, `${name}.report.json`)
    ];
    console.log(`generating the observed api spec for ${name} from ${namedObservations.length} calls`);
    const { error, status } = spawnSync(mitm2openapi, args, { stdio: 'inherit' });
    if (error || status !== 0) {
      console.error(`mitm2openapi failed for ${name}: ${error?.message ?? `exit code ${status}`}`);
      failures.push(name);
    }
  }
  if (!failures.includes('all')) {
    fs.copyFileSync(path.join(specsDirectory, 'all.yaml'), path.join(out, 'mender-api-observed.yaml'));
  }
  return failures;
};

const summarize = (operations, undocumented, stats, specSource) => {
  const coveredOperations = operations.filter(({ calls }) => calls);
  const totalsOf = selection => toSummary(selection.filter(({ calls }) => calls).length, selection.length);
  const byService = Map.groupBy(operations, ({ scope, service }) => `${scope}/${service}`);
  const labels = sorted(stats.labels);
  return {
    spec: specSource,
    generatedAt: new Date().toISOString(),
    inputs: { ...stats, labels, suites: sorted(stats.suites) },
    totals: {
      ...Object.fromEntries(Object.keys(scopes).map(scope => [scope, totalsOf(operations.filter(operation => operation.scope === scope))])),
      combined: totalsOf(operations)
    },
    byService: [...byService.entries()]
      .map(([key, serviceOperations]) => ({ scope: serviceOperations[0].scope, service: key.split('/')[1], ...totalsOf(serviceOperations) }))
      .sort((a, b) => a.scope.localeCompare(b.scope) || a.service.localeCompare(b.service)),
    byLabel: labels.map(label => ({ label, ...toSummary(coveredOperations.filter(({ labels }) => labels.has(label)).length, operations.length) })),
    operations: operations
      .map(({ calls, labels, method, path, scope, service, statusCodes, suites, tags }) => ({
        method,
        path,
        scope,
        service,
        tags,
        covered: calls > 0,
        calls,
        suites: sorted(suites),
        labels: sorted(labels),
        statusCodes: sorted(statusCodes)
      }))
      .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)),
    undocumented: undocumented.map(call => ({ ...call, suites: sorted(call.suites), labels: sorted(call.labels), statusCodes: sorted(call.statusCodes) }))
  };
};

const renderMarkdown = ({ byLabel, byService, generatedAt, inputs, operations, spec, totals, undocumented }) => {
  const list = values => values.join(', ');
  const operationName = ({ method, path }) => `\`${method} ${path}\``;
  const lines = [
    '# API coverage of the GUI e2e tests',
    '',
    `Operations of the [published api spec](${spec}) below \`${Object.values(scopes).join('` and `')}\` that the UI called`,
    'during the e2e runs. Calls the tests make themselves are not recorded, so this is UI coverage.',
    '',
    `Generated ${generatedAt} from ${inputs.files} HAR files with ${inputs.entries} recorded calls (environments: ${list(inputs.labels)}).`,
    ...(inputs.skippedFiles ? ['', `**${inputs.skippedFiles} HAR files could not be read and were skipped.**`] : []),
    '',
    '| Scope | Covered | Total | Coverage |',
    '| --- | ---: | ---: | ---: |',
    ...Object.entries(totals).map(([scope, summary]) => `| ${scope} | ${summary.covered} | ${summary.total} | ${formatPercent(summary)} |`),
    '',
    '## Per environment',
    '',
    '| Environment | Covered | Coverage |',
    '| --- | ---: | ---: |',
    ...byLabel.map(summary => `| ${summary.label} | ${summary.covered} | ${formatPercent(summary)} |`),
    '',
    '## Per service',
    '',
    '| Scope | Service | Covered | Total | Coverage |',
    '| --- | --- | ---: | ---: | ---: |',
    ...byService.map(summary => `| ${summary.scope} | ${summary.service} | ${summary.covered} | ${summary.total} | ${formatPercent(summary)} |`),
    '',
    '## Uncovered operations',
    ''
  ];
  const uncovered = Map.groupBy(
    operations.filter(({ covered }) => !covered),
    ({ service }) => service
  );
  for (const [service, serviceOperations] of [...uncovered.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`### ${service}`, '', ...serviceOperations.map(operation => `- ${operationName(operation)}`), '');
  }
  const failingOnly = operations.filter(({ covered, statusCodes }) => covered && !statusCodes.some(isSuccessful));
  lines.push('## Covered only by failing calls', '');
  if (failingOnly.length) {
    lines.push('| Operation | Status codes | Environments |', '| --- | --- | --- |');
    lines.push(...failingOnly.map(operation => `| ${operationName(operation)} | ${list(operation.statusCodes)} | ${list(operation.labels)} |`));
  } else {
    lines.push('None.');
  }
  lines.push('', '## Calls missing from the spec', '');
  if (undocumented.length) {
    lines.push('| Call | Calls | Status codes | Suites | Environments |', '| --- | ---: | --- | --- | --- |');
    lines.push(
      ...undocumented.map(call => `| ${operationName(call)} | ${call.count} | ${list(call.statusCodes)} | ${list(call.suites)} | ${list(call.labels)} |`)
    );
  } else {
    lines.push('None.');
  }
  const covered = operations.filter(({ covered }) => covered);
  lines.push('', '<details>', `<summary>Covered operations (${covered.length})</summary>`, '');
  lines.push('| Operation | Calls | Status codes | Suites | Environments |', '| --- | ---: | --- | --- | --- |');
  lines.push(
    ...covered.map(
      operation =>
        `| ${operationName(operation)} | ${operation.calls} | ${list(operation.statusCodes)} | ${list(operation.suites)} | ${list(operation.labels)} |`
    )
  );
  lines.push('', '</details>', '');
  return lines.join('\n');
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      har: { type: 'string', multiple: true, default: [] },
      out: { type: 'string' },
      spec: { type: 'string' },
      work: { type: 'string' }
    }
  });
  if (!values.har.length || !values.out || !values.spec) {
    console.error(usage);
    process.exit(2);
  }
  const { creator, observations, stats } = collectObservations(values.har);
  if (!stats.files) {
    console.log(`No HAR files found in ${values.har.join(', ')} - nothing to report. Were the e2e tests run with RECORD_HAR set?`);
    return 0;
  }
  const index = indexSpec(await loadSpec(values.spec));
  const undocumented = matchObservations(observations, index);
  const report = summarize(index.operations, undocumented, stats, values.spec);

  fs.mkdirSync(values.out, { recursive: true });
  fs.writeFileSync(path.join(values.out, 'coverage.json'), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(values.out, 'coverage.md'), renderMarkdown(report));
  console.log(`Coverage reports written to ${values.out}`);

  let failures = [];
  if (observations.length && isMitm2openapiAvailable()) {
    const work = values.work ?? fs.mkdtempSync(path.join(os.tmpdir(), 'api-coverage-'));
    fs.mkdirSync(work, { recursive: true });
    failures = generateObservedSpecs({ creator, observations, out: values.out, work });
    if (!values.work) {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  const { management, sudo, combined } = report.totals;
  console.log(`management: ${management.covered}/${management.total}, sudo: ${sudo.covered}/${sudo.total}`);
  console.log(`calls missing from the spec: ${undocumented.length}, skipped HAR files: ${stats.skippedFiles}`);
  // the coverage regex of the CI job picks this line up
  console.log(`API operation coverage: ${formatPercent(combined)}`);
  if (failures.length) {
    console.error(`The observed api specs for ${failures.join(', ')} could not be generated, see the mitm2openapi output above.`);
    return 1;
  }
  return 0;
};

process.exitCode = await main();
