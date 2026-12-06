import { defineConfig } from 'vitest/config';

// Tests never read the student's own rulebooks: they use the frozen copies in test/fixtures.
export default defineConfig({
  test: {
    env: { CHESS_COACH_RULESETS: new URL('./test/fixtures/rulesets', import.meta.url).pathname },
  },
});
