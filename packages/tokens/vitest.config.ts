import { defineConfig } from 'vitest/config';
import { MAX_WORKERS } from '../../scripts/test/max-workers.mjs';

export default defineConfig({ test: { maxWorkers: MAX_WORKERS } });
