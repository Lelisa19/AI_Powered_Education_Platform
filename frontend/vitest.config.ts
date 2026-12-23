import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// Root repository package.json currently contains a UTF-8 BOM that triggers a false-negative
// ERR_INVALID_PACKAGE_CONFIG inside Vitest's preflight ensureInstalled('jsdom') check on Windows.
// jsdom is explicitly installed in frontend/package.json devDependencies, so skip the interactive
// preflight install probe without altering unrelated root files.
process.env.VITEST_SKIP_INSTALL_CHECKS ??= '1';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
      globals: false,
    },
  })
);
