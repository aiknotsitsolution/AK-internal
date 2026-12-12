// Automation adapter for an external Playwright Chromium page.
// Thin and dependency-free so the engine can be tested with fakes.

export class PlaywrightAutomationAdapter {
  /**
   * @param {object} page Playwright Page
   * @param {{ navigationTimeoutMs?: number }} [options]
   */
  constructor(page, options = {}) {
    if (!page) throw new Error('PlaywrightAutomationAdapter requires a page.');
    this._page = page;
    this._navigationTimeoutMs = options.navigationTimeoutMs || 30000;
  }

  _assertPage() {
    if (!this._page || (typeof this._page.isClosed === 'function' && this._page.isClosed())) {
      throw new Error('The external browser page is no longer available.');
    }
  }

  async navigate(url) {
    this._assertPage();
    await this._page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: this._navigationTimeoutMs,
    });
  }

  async click(selector) {
    this._assertPage();
    await this._page.click(selector);
  }

  async fill(selector, value) {
    this._assertPage();
    await this._page.fill(selector, value);
  }

  async waitForSelector(selector, timeoutMs = 15000) {
    this._assertPage();
    await this._page.waitForSelector(selector, { timeout: timeoutMs });
  }

  async textContent(selector) {
    this._assertPage();
    const text = await this._page.textContent(selector);
    if (text === null) {
      throw new Error(`Element not found: ${selector}`);
    }
    return text;
  }

  async screenshot() {
    this._assertPage();
    return this._page.screenshot({ type: 'png' });
  }
}
