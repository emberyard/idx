#!/usr/bin/env node
// IDX-1477: a fake vault command for tests. It prints one dummy secret for the name it is given. Never a real key.
const name = process.argv[2] ?? '';
if (name === 'MISSING') process.exit(1);
if (name === 'SHORT') { process.stdout.write('ab\n'); process.exit(0); }
process.stdout.write(`dummy-vault-value-${name}-7f3a9c1e\n`);
