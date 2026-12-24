import { defineConfig } from 'vitest/config';
import { WORKERS } from '../../scripts/test/max-workers.mjs';

export default defineConfig({ test: { ...WORKERS } });
