import { it } from 'vitest';
import { commandTitle } from '../src/command-title.js';
import { CORPUS } from './riskCorpus.js';
it('titles', () => { for (const [c] of CORPUS) console.log('TITLE', commandTitle(c, { cwd: '/home/user/code/app', home: '/home/user' }).padEnd(34), c); });
