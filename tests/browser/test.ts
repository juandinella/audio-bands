import { test as base } from '@playwright/test';

export { expect } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      // Keep the signal intact at each analyser, then silence it before the speakers.
      window.AudioContext = class extends window.AudioContext {
        constructor(options?: AudioContextOptions) {
          super(options);
          const silent = this.createGain();
          silent.gain.value = 0;
          silent.connect(this.destination);
          // Tests can tap ctx.destination to measure what the user would hear.
          const output = this.createGain();
          output.connect(silent);
          Object.defineProperty(this, 'destination', { value: output });
        }
      };
    });
    await use(page);
  },
});
