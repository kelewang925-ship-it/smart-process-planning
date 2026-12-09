import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [imageId, packageDatabase, workerBinary] = process.argv.slice(2);
if (!/^sha256:[a-f0-9]{64}$/.test(imageId ?? '') || !packageDatabase || !workerBinary) {
  throw new Error('Usage: node native/sbom.mjs <image-id> <apk-installed-db> <worker-binary>');
}

const digest = ({ algorithm, value }) => ({ alg: algorithm, content: value });
const pinnedHash = (name, algorithm) => digest({
  algorithm,
  value: readFileSync(new URL(name, import.meta.url), 'utf8').trim().split(/\s+/, 1)[0],
});
const licenses = id => [{ license: { id } }];
const source = url => ({ type: 'vcs', url });
const apkPackages = readFileSync(packageDatabase, 'utf8').trim().split(/\r?\n\r?\n/).map(record => {
  const fields = new Map(record.split(/\r?\n/).filter(line => line[1] === ':')
    .map(line => [line[0], line.slice(2)]));
  const name = fields.get('P');
  const version = fields.get('V');
  const arch = fields.get('A');
  const license = fields.get('L');
  if (!name || !version || !arch) throw new Error('Invalid Alpine package record');
  return {
    type: 'library',
    name,
    version,
    purl: `pkg:apk/alpine/${name}@${version}?arch=${arch}`,
    ...(license ? { licenses: [{ license: { name: license } }] } : {}),
  };
});
if (!apkPackages.some(pkg => pkg.name === 'musl' && pkg.purl.endsWith('arch=x86_64'))) {
  throw new Error('Expected the linux/amd64 Alpine runtime package database');
}

const image = {
  type: 'container',
  name: 'cad-recognition-native',
  'bom-ref': imageId,
  version: imageId,
};
const worker = {
  type: 'application',
  name: 'recognition-worker',
  'bom-ref': 'recognition-worker',
  hashes: [
    digest({
      algorithm: 'SHA-256',
      value: createHash('sha256').update(readFileSync(workerBinary)).digest('hex'),
    }),
  ],
};
const quickjs = {
  type: 'library',
  name: 'QuickJS',
  version: '2025-09-13+f1139494',
  'bom-ref': 'bellard-quickjs',
  licenses: licenses('MIT'),
  externalReferences: [
    source('https://github.com/bellard/quickjs/commit/f1139494d18a2053630c5ed3384a42bb70db3c53'),
    {
      type: 'distribution',
      url: 'https://github.com/justjake/quickjs-emscripten/tree/df4efb9ef2cb25c417ecb57986da462d11b244ed/vendor/quickjs',
      comment: 'SHA-256 covers the locked Git archive of vendor/quickjs.',
      hashes: [pinnedHash('quickjs.sha256', 'SHA-256')],
    },
  ],
};
const acorn = {
  type: 'library',
  name: 'acorn',
  version: '8.15.0',
  'bom-ref': 'acorn',
  purl: 'pkg:npm/acorn@8.15.0',
  licenses: licenses('MIT'),
  externalReferences: [{
    type: 'distribution',
    url: 'https://registry.npmjs.org/acorn/-/acorn-8.15.0.tgz',
    hashes: [pinnedHash('acorn.sha512', 'SHA-512')],
  }],
};

const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  version: 1,
  metadata: { component: image },
  components: [worker, quickjs, acorn, ...apkPackages.map(pkg => ({ ...pkg, 'bom-ref': pkg.purl }))],
  dependencies: [
    { ref: imageId, dependsOn: [worker['bom-ref'], ...apkPackages.map(pkg => pkg.purl)] },
    { ref: worker['bom-ref'], dependsOn: [quickjs['bom-ref'], acorn['bom-ref']] },
  ],
};
process.stdout.write(JSON.stringify(bom, null, 2) + '\n');
