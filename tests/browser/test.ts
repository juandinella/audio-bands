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
          Object.defineProperty(this, 'destination', { value: silent });
        }
      };
    });
    await use(page);
  },
});
