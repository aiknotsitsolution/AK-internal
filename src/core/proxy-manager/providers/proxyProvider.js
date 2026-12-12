// Base contract for provider-independent proxy allocation and rotation.
// Provider adapters must never expose proxy credentials to renderer state or logs.

export class ProxyProvider {
  getMetadata() {
    throw new Error('ProxyProvider.getMetadata() must be implemented');
  }

  getProviderInfo() {
    return this.getMetadata();
  }

  /**
   * Validate provider-specific configuration payload prior to allocation.
   * @param {object} _config
   * @returns {{ valid: boolean, error?: string, value?: object }}
   */
  validateConfiguration(_config) {
    return { valid: true };
  }

  /**
   * Optional connect lifecycle hook used when a provider requires local runtime setup
   * before opening a browser worker.
   * @param {string} _allocationId
   * @returns {Promise<{ connected: boolean, runtimeProxy?: object | null }>}
   */
  async connect(_allocationId) {
    return { connected: true, runtimeProxy: null };
  }

  /**
   * Allocate or bind a proxy route for a specific session.
   * @param {string} _sessionId
   * @param {object} _options
   * @returns {Promise<object>}
   */
  async allocateProxy(_sessionId, _options) {
    throw new Error('ProxyProvider.allocateProxy() must be implemented');
  }

  /**
   * Release a previously allocated proxy binding.
   * @param {string} _allocationId
   * @returns {Promise<{ released: boolean }>}
   */
  async releaseProxy(_allocationId) {
    throw new Error('ProxyProvider.releaseProxy() must be implemented');
  }

  /**
   * Query current status for an allocation ID.
   * @param {string} _allocationId
   * @returns {Promise<{ allocationId: string, active: boolean, status: string }>}
   */
  async getAllocationStatus(_allocationId) {
    throw new Error('ProxyProvider.getAllocationStatus() must be implemented');
  }

  /**
   * Rotate the IP/endpoint for an allocation when supported by the provider.
   * @param {string} _allocationId
   * @param {object} [_options]
   * @returns {Promise<{ rotated: boolean, supported: boolean, reason?: string, allocation?: object }>}
   */
  async rotateProxy(_allocationId, _options) {
    throw new Error('ProxyProvider.rotateProxy() must be implemented');
  }
}
