const config = require('../config');

async function createMeteredTurnIceServers() {
  const { meteredTurnDomain, meteredTurnApiKey } = config.webrtc;
  if (!meteredTurnDomain && !meteredTurnApiKey) return [];
  if (!meteredTurnDomain || !meteredTurnApiKey) {
    throw new Error('Both Metered TURN domain and credential API key must be configured');
  }
  if (!/^[a-z0-9.-]+$/i.test(meteredTurnDomain)) {
    throw new Error('Metered TURN domain must be a hostname without a URL scheme or path');
  }

  const endpoint = new URL(`https://${meteredTurnDomain}/api/v1/turn/credentials`);
  endpoint.searchParams.set('apiKey', meteredTurnApiKey);

  const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    throw new Error(`Metered TURN credential request failed with HTTP ${response.status}`);
  }

  const iceServers = await response.json();
  if (!Array.isArray(iceServers)
    || !iceServers.some((server) => {
      if (!server || typeof server !== 'object') return false;
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      return urls.some((url) => typeof url === 'string' && /^(turn|turns):/.test(url));
    })) {
    throw new Error('Metered TURN response did not contain usable ICE servers');
  }
  return iceServers;
}

module.exports = { createMeteredTurnIceServers };
