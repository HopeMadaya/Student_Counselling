jest.mock('../src/config', () => ({
  webrtc: {
    cloudflareTurnKeyId: '',
    cloudflareTurnApiToken: '',
    cloudflareTurnCredentialTtlSeconds: 4 * 60 * 60,
  },
}));

const config = require('../src/config');
const { createCloudflareTurnIceServers } = require('../src/services/cloudflareTurn');

describe('Cloudflare TURN credentials', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    config.webrtc.cloudflareTurnKeyId = '';
    config.webrtc.cloudflareTurnApiToken = '';
    config.webrtc.cloudflareTurnCredentialTtlSeconds = 4 * 60 * 60;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  test('does not contact Cloudflare when TURN is not configured', async () => {
    global.fetch = jest.fn();

    await expect(createCloudflareTurnIceServers()).resolves.toEqual([]);

    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('requests short-lived credentials and returns the provider ICE servers', async () => {
    const iceServers = [
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'temporary', credential: 'temporary' },
    ];
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ iceServers }),
    });
    config.webrtc.cloudflareTurnKeyId = 'test-key-id';
    config.webrtc.cloudflareTurnApiToken = 'server-only-token';

    await expect(createCloudflareTurnIceServers()).resolves.toEqual(iceServers);

    expect(global.fetch).toHaveBeenCalledWith(
      'https://rtc.live.cloudflare.com/v1/turn/keys/test-key-id/credentials/generate-ice-servers',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer server-only-token' }),
        body: JSON.stringify({ ttl: 4 * 60 * 60 }),
      })
    );
  });

  test('fails clearly when only one Cloudflare credential is configured', async () => {
    config.webrtc.cloudflareTurnKeyId = 'test-key-id';

    await expect(createCloudflareTurnIceServers()).rejects.toThrow(
      'Both Cloudflare TURN key ID and API token must be configured'
    );
  });
});
