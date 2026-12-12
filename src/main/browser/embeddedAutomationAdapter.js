// Automation adapter for the embedded browser's active tab.
// DOM actions use fixed, engine-owned templates with a JSON-encoded selector -
// page content never becomes executable code.

export class EmbeddedAutomationAdapter {
  /**
   * @param {import('electron').WebContents} webContents
   */
  constructor(webContents) {
    this._wc = webContents;
  }

  _assertReady() {
    if (!this._wc || this._wc.isDestroyed()) {
      throw new Error('The embedded browser tab is no longer available.');
    }
  }

  _run(expression) {
    this._assertReady();
    return this._wc.executeJavaScript(expression, true);
  }

  async navigate(url) {
    this._assertReady();
    await this._wc.loadURL(url);
  }

  async click(selector) {
    const sel = JSON.stringify(String(selector));
    const clicked = await this._run(
      `(() => { const el = document.querySelector(${sel}); if (!el) return false; el.click(); return true; })()`
    );
    if (!clicked) throw new Error(`Element not found: ${selector}`);
  }

  async fill(selector, value) {
    const sel = JSON.stringify(String(selector));
    const val = JSON.stringify(String(value));
    const filled = await this._run(
      `(() => {
        const el = document.querySelector(${sel});
        if (!el) return false;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, ${val}); else el.value = ${val};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`
    );
    if (!filled) throw new Error(`Element not found: ${selector}`);
  }

  async waitForSelector(selector, timeoutMs = 15000) {
    const sel = JSON.stringify(String(selector));
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = await this._run(`Boolean(document.querySelector(${sel}))`).catch(() => false);
      if (found) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out waiting for selector "${selector}".`);
  }

  async textContent(selector) {
    const sel = JSON.stringify(String(selector));
    const result = await this._run(
      `(() => { const el = document.querySelector(${sel}); return el ? { found: true, text: el.textContent || '' } : { found: false, text: '' }; })()`
    );
    if (!result || !result.found) throw new Error(`Element not found: ${selector}`);
    return result.text;
  }

  async screenshot() {
    this._assertReady();
    let lastError = null;
    // The compositor can transiently refuse a capture (UnknownVizError) while
    // the view is being repainted or resized; retry briefly before failing.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const image = await this._wc.capturePage();
        const png = image.toPNG();
        if (png && png.length > 0) return png;
        lastError = new Error('capturePage returned an empty image.');
      } catch (err) {
        lastError = err;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(
      `Screenshot capture failed${lastError ? `: ${String(lastError.message || lastError)}` : ''}`
    );
  }
}
