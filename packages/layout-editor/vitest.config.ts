import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    globals: false,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // `LayoutEditor`를 실제로 마운트하는 통합 테스트(각 `waitFor`가 내부적으로 `timeout: 15000`을
    // 사용)가 모노레포 병렬 테스트(`pnpm -r test`)의 CPU 경합에서 기본 5000ms를 초과해 타임아웃
    // 플레이크를 일으켰다. 무거운 통합 테스트의 실제 소요 시간에 맞춰 여유를 둔다.
    testTimeout: 20000,
    coverage: {
      provider: 'v8',
    },
  },
});
