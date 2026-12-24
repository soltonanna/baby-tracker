import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createProxyTrust } from './trustProxy.js';

const VISITOR = '198.51.100.20';
const FAKE = '203.0.113.7';
const CLOUDFLARE = '172.68.1.1';
const RENDER = '10.24.0.5';
const SITE_PROXY = '192.0.2.50';

const DIRECT = [VISITOR, CLOUDFLARE, RENDER];
const VIA_SITE = [VISITOR, CLOUDFLARE, CLOUDFLARE, SITE_PROXY, CLOUDFLARE, RENDER];

/** What `req.ip` becomes for a forwarded chain, with the test socket as first hop. */
async function resolvedIp(chain: string[], siteProxies = [SITE_PROXY]): Promise<string> {
  const app = express();
  app.set('trust proxy', createProxyTrust(3, siteProxies));
  app.get('/', (req, res) => {
    res.json({ ip: req.ip });
  });
  const response = await request(app).get('/').set('X-Forwarded-For', chain.join(', '));
  return response.body.ip as string;
}

describe('createProxyTrust', () => {
  it.each([
    ['directly', DIRECT],
    ['through the static site', VIA_SITE],
  ])('finds the visitor who comes %s', async (_name, chain) => {
    expect(await resolvedIp(chain)).toBe(VISITOR);
  });

  it.each([
    ['directly', DIRECT],
    ['through the static site', VIA_SITE],
  ])('ignores fake addresses sent %s', async (_name, chain) => {
    expect(await resolvedIp([FAKE, ...chain])).toBe(VISITOR);
    expect(await resolvedIp([FAKE, FAKE, FAKE, FAKE, ...chain])).toBe(VISITOR);
  });

  it('is not fooled by a direct caller who claims to be the static site', async () => {
    expect(await resolvedIp([FAKE, CLOUDFLARE, CLOUDFLARE, SITE_PROXY, ...DIRECT])).toBe(VISITOR);
  });

  it('falls back to the proxy address, not a fake one, when the proxy is unknown', async () => {
    expect(await resolvedIp([FAKE, ...VIA_SITE], [])).toBe(SITE_PROXY);
  });
});
