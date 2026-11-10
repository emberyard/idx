import { defineConfig } from 'vitest/config';
import { appearanceTestConfig } from '../../scripts/ci/appearance-checks.mjs';

// IDX-1154: look-and-wording checks run in their own non-blocking job (scripts/ci/appearance-checks.json).
export default defineConfig({ test: { ...appearanceTestConfig('packages/tokens') } });
