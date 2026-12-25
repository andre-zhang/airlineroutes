import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Identifies a deploy: plans kept on a device are only reused by the build that made them.
  define: { __BUILD__: JSON.stringify(String(Date.now())) },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'server/**/*.test.js'] },
} as never);
