const config = require('../config');

const maxCredentialTtlSeconds = 48 * 60 * 60;

async function createCloudflareTurnIceServers() {
  const { cloudflareTurnKeyId, cloudflareTurnApiToken, cloudflareTurnCredentialTtlSeconds } = config.webrtc;
  if (!cloudflareTurnKeyId && !cloudflareTurnApiToken) return [];
  if (!cloudflareTurnKeyId || !cloudflareTurnApiToken) {
    throw new Error('Both Cloudflare TURN key ID and API token must be configured');
  }
  if (!Number.isInteger(cloudflareTurnCredentialTtlSeconds)
    || cloudflareTurnCredentialTtlSeconds < 60
    || cloudflareTurnCredentialTtlSeconds > maxCredentialTtlSeconds) {
    throw new Error(`Cloudflare TURN credential TTL must be between 60 and ${maxCredentialTtlSeconds} seconds`);
  }

  const response = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cloudflareTurnKeyId)}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cloudflareTurnApiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttl: cloudflareTurnCredentialTtlSeconds }),
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!response.ok) {
    throw new Error(`Cloudflare TURN credential request failed with HTTP ${response.status}`);
  }

  const result = await response.json();
  if (!result || !Array.isArray(result.iceServers)
    || !result.iceServers.some((server) => {
      if (!server || typeof server !== 'object') return false;
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      return urls.some((url) => typeof url === 'string' && url.startsWith('turn:'));
    })) {
    throw new Error('Cloudflare TURN response did not contain usable ICE servers');
  }
  return result.iceServers;
}

module.exports = { createCloudflareTurnIceServers };
