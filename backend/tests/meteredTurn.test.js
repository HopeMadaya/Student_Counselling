jest.mock('../src/config', () => ({
  webrtc: {
    meteredTurnDomain: '',
    meteredTurnApiKey: '',
  },
}));

const config = require('../src/config');
const { createMeteredTurnIceServers } = require('../src/services/meteredTurn');

describe('Metered TURN credentials', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    config.webrtc.meteredTurnDomain = '';
    config.webrtc.meteredTurnApiKey = '';
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  test('does not contact Metered when TURN is not configured', async () => {
    global.fetch = jest.fn();

    await expect(createMeteredTurnIceServers()).resolves.toEqual([]);

    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('requests ICE servers using the configured credential API key', async () => {
    const iceServers = [
      { urls: 'stun:stun.relay.metered.ca:80' },
      { urls: 'turn:global.relay.metered.ca:80', username: 'test-user', credential: 'test-password' },
    ];
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => iceServers,
    });
    config.webrtc.meteredTurnDomain = 'example.metered.live';
    config.webrtc.meteredTurnApiKey = 'server-only-key';

    await expect(createMeteredTurnIceServers()).resolves.toEqual(iceServers);

    const [url] = global.fetch.mock.calls[0];
    expect(url.origin).toBe('https://example.metered.live');
    expect(url.pathname).toBe('/api/v1/turn/credentials');
    expect(url.searchParams.get('apiKey')).toBe('server-only-key');
  });

  test('fails clearly when only one Metered setting is configured', async () => {
    config.webrtc.meteredTurnApiKey = 'server-only-key';

    await expect(createMeteredTurnIceServers()).rejects.toThrow(
      'Both Metered TURN domain and credential API key must be configured'
    );
  });

  test('rejects domains containing a URL path', async () => {
    config.webrtc.meteredTurnDomain = 'example.metered.live/path';
    config.webrtc.meteredTurnApiKey = 'server-only-key';

    await expect(createMeteredTurnIceServers()).rejects.toThrow(
      'Metered TURN domain must be a hostname without a URL scheme or path'
    );
  });
});
