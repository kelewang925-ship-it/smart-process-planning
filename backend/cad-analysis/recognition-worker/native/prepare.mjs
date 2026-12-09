import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { recognizeInSandbox } from '../guest-runtime.mjs';

const require = createRequire(import.meta.url);
const acorn = readFileSync(require.resolve('acorn'), 'utf8');
const validator = readFileSync(new URL('../source-validation.mjs', import.meta.url), 'utf8');
const exportLine = 'export function validateRecognitionSource(';
if (!validator.includes(exportLine)) throw new Error('Expected a shared source validator');

const validation = acorn + '\n' + validator.replace(exportLine, 'function validateRecognitionSource(')
  + '\n(source => validateRecognitionSource(acorn.parse, source));';

function emit(name, text) {
  const bytes = Buffer.from(text, 'utf8');
  console.log(`static const unsigned char ${name}[] = {`);
  for (let offset = 0; offset < bytes.length; offset += 24) {
    console.log(`${bytes.subarray(offset, offset + 24).join(',')},`);
  }
  console.log('0};');
}

emit('guest_source', recognizeInSandbox.toString());
emit('validator_source', validation);
