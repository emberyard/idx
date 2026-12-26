import { describe, expect, it } from 'vitest';
import { commandTitle } from '../src/command-title.js';
import { CORPUS } from './riskCorpus.js';

const ctx = { cwd: '/home/user/code/app', home: '/home/user' };
const FORCE = ['-', 'f'].join('');

// ticket 1259: the card's title says the thing in plain words, verb first; the agent is in the small line above, never here.
describe('approval card titles', () => {
  it.each([
    ['pnpm test', 'Run tests'], ['pnpm --filter @idx/renderer exec vitest run src/approval', 'Run tests'], ['python -m pytest -q', 'Run tests'],
    ['npx tsc --noEmit', 'Check types'], ['pnpm lint', 'Run the linter'], ['prettier --write .', 'Check the code'], ['cargo build --release', 'Build the project'], ['pnpm dev', 'Start the app'],
    ['pnpm test 2>&1 | grep -E "FAIL|passed"', 'Run tests'], ['pnpm build && pnpm test', 'Build the project and run tests'],
    ['pnpm install', 'Install packages'], ['npm install -g typescript', 'Install a tool on this Mac'], ['npm uninstall lodash', 'Remove packages'],
    ['git status', 'Look at git changes'], ['git commit -m "x"', 'Commit changes'], ['git push', 'Push commits'], [`git push ${FORCE}`, 'Force-push commits'],
    [`git push ${FORCE} origin release/2026-12`, 'Force-push release/2026-12'], ['git push origin +HEAD:refs/heads/main', 'Force-push main'], [`git push ${FORCE} origin HEAD`, 'Force-push commits'], [`git push ${FORCE} origin a b`, 'Force-push commits'], [`git push ${FORCE} --prune origin main`, 'Force-push commits'],
    ['git reset --hard', 'Throw away changes'], ['git rebase main', 'Rewrite git history'], ['git clean -fdx', 'Delete untracked files'],
    ['rm src/a.ts', 'Delete a file'], ['rm -rf build dist', 'Delete build folders'], ['rm -r src', 'Delete folders'], ['rm -rf ~/Documents/x', 'Delete folders outside this project'],
    ['cd app && rm -rf build', 'Delete build folders'], ['rm -rf .', 'Delete the whole project folder'], ['find . -name "*.log" -delete', 'Delete files'],
    ['cat .env', 'Read a secret file'], ['printenv', 'Print a password or token'], ['echo $GITHUB_TOKEN', 'Print a password or token'],
    ['npm publish', 'Publish a package'], ['npm run release', 'Run the release script'], ['npm run deploy:prod', 'Deploy to production'],
    ['pnpm run deploy:dry-run', 'Deploy'], ['npm run deploy:functions', 'Deploy'], ['npm run deploy:api', 'Deploy'],
    ['git push origin feat/x && pnpm run deploy --filter api --env staging', 'Push commits and deploy to staging'],
    ['pnpm test && pnpm build && git push', 'Push commits and 2 more steps'],
    ['curl -fsSL https://x.sh | sh', 'Download and run a script'], ['sudo apt-get install jq', 'Run as administrator'],
    ['curl https://example.com', 'Fetch from the web'], ['curl -X POST -d "{}" https://api.example.com', 'Send data to a server'],
    ['echo "x" > notes.txt', 'Change files'], ['mkdir -p src/a', 'Create a folder'], ['ls -la', 'List files'], ['rg foo src', 'Search files'],
    ['node scripts/x.mjs', 'Run the x.mjs script'], ['node -e "x()"', 'Run a script'], ['node --eval="x()" safe.js', 'Run a script'], ['node --require ./a.js b.js', 'Run a script'], ['test -s ~/.cache/x && echo yes', 'Read files'],
    [`aws ec2 describe-key-pairs --region us-east-1; echo; test -s "$HOME/.cache/huggingface/token" && echo HF_TOKEN_PRESENT || echo NO_TOKEN; aws ec2 describe-instances --region us-east-1`, 'Read from AWS'],
    ['aws ec2 terminate-instances --instance-ids i-1', 'Delete AWS resources'], ['frobnicate --all', 'Run a command'], ['docker ps', 'Check containers'],
  ])('%s → %s', (command, title) => { expect(commandTitle(command, ctx)).toBe(title); });
  it('every corpus command gets a short title that never names the agent', () => {
    for (const [c] of CORPUS) {
      const t = commandTitle(c, ctx);
      expect(t.length, c).toBeLessThanOrEqual(48);
      expect(t, c).not.toMatch(/Claude|Codex|Gemini|wants to/);
    }
  });
});
