// Session-wise proxy rotation manager.
// Rotates only the targeted session and verifies the resulting egress IP when enabled.

export class ProxyRotationManager {
  /**
   * @param {{
   *   getProvider: (providerId: string) => import('./providers/proxyProvider.js').ProxyProvider,
   *   verifyEgress: (sessionId: string) => Promise<object>,
   *   updateBinding: (sessionId: string, allocation: object, credentials?: object | null) => object
   * }} deps
   */
  constructor({ getProvider, verifyEgress, updateBinding }) {
    this._getProvider = getProvider;
    this._verifyEgress = verifyEgress;
    this._updateBinding = updateBinding;
  }

  async rotateSession(binding, options = {}) {
    if (!binding || !binding.allocationId) {
      return {
        rotated: false,
        supported: false,
        reason: 'No proxy is configured for this session.',
      };
    }

    const provider = this._getProvider(binding.providerId);
    if (!provider) {
      return {
        rotated: false,
        supported: false,
        reason: `Proxy provider "${binding.providerId}" is not registered.`,
      };
    }

    const previousIp = binding.lastVerifiedIp || null;
    const providerResult = await provider.rotateProxy(binding.allocationId, {
      ...options,
      binding,
    });
    if (!providerResult || !providerResult.supported || !providerResult.rotated) {
      return {
        rotated: false,
        supported: Boolean(providerResult?.supported),
        reason:
          providerResult?.reason ||
          `Provider "${binding.providerId}" does not support IP rotation.`,
        previousIp,
        newIp: previousIp,
        ipChanged: false,
      };
    }

    if (providerResult.allocation) {
      this._updateBinding(
        binding.sessionId,
        providerResult.allocation,
        providerResult.credentials
      );
    }

    let verification = null;
    if (options.skipVerification !== true && binding.policy?.verifyEgressAfterRotation !== false) {
      verification = await this._verifyEgress(binding.sessionId);
    }

    const newIp = verification?.observedIp || null;
    return {
      rotated: true,
      supported: true,
      previousIp,
      newIp,
      ipChanged: Boolean(previousIp && newIp && previousIp !== newIp),
      unchangedWarning: Boolean(previousIp && newIp && previousIp === newIp),
      verification,
    };
  }
}
