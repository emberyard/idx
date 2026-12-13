import { beforeEach, describe, expect, it } from 'vitest';
import { forgetSignInUrls, isLocalHost, isSignInUrl, otherWay, redactUrl, rememberSignInUrl, resolveRoute, siteOf, webUrl } from './classify';

describe('ticket 294 which links are sign-in pages', () => {
  it.each([
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=1&response_type=code',
    'https://accounts.google.com/signin/v2/identifier',
    'https://github.com/login/oauth/authorize?client_id=x',
    'https://github.com/login/device',
    'https://github.com/login',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=1',
    'https://login.live.com/oauth20_authorize.srf',
    'https://appleid.apple.com/auth/authorize?client_id=1',
    'https://idmsa.apple.com/appleauth/auth/signin',
    'https://acme.okta.com/oauth2/v1/authorize?client_id=1',
    'https://acme.oktapreview.com/app/x',
    'https://acme.okta-emea.com/login/login.htm',
    'https://acme.us.auth0.com/u/login?state=abc',
    'https://claude.ai/oauth/authorize?code=true&client_id=x',
    'https://claude.ai/login',
    'https://platform.claude.com/login',
    'https://gitlab.com/users/sign_in',
    'https://id.atlassian.com/login',
    'https://d-123.awsapps.com/start',
    'https://example.com/sso/start',
    'https://sso.example.com/oauth2/default/v1/authorize',
    'https://example.com/anything?client_id=1&response_type=code&redirect_uri=x',
    'https://example.com/verify?user_code=ABCD-1234',
    'https://microsoft.com/devicelogin',
  ])('%s is a sign-in page', (u) => expect(isSignInUrl(u)).toBe(true));

  it.each([
    'https://github.com/emberyard/idx/pull/12',
    'https://docs.github.com/en/authentication',
    'https://claude.ai/artifact/abc',
    'https://docs.google.com/document/d/1/edit',
    'https://example.com/blog/how-to-log-in-faster',
    'https://example.com/devices',
    'https://news.ycombinator.com/item?id=1',
    'file:///etc/hosts',
    'javascript:alert(1)',
    'not a url',
  ])('%s is not', (u) => expect(isSignInUrl(u)).toBe(false));

  it('the app being built is never moved out: local hosts are exempt', () => {
    for (const u of ['http://localhost:3000/login', 'http://127.0.0.1:5173/oauth/authorize', 'http://192.168.1.20/signin', 'http://app.local/login', 'http://[::1]:3000/login']) expect(isSignInUrl(u)).toBe(false);
    expect(isLocalHost('172.20.0.5')).toBe(true);
    expect(isLocalHost('172.40.0.5')).toBe(false);
    expect(isLocalHost('example.com')).toBe(false);
  });

  it('a link a sign-in terminal printed is a sign-in page, whatever its address', () => {
    const u = 'https://example.org/some/odd/path?x=1#frag';
    expect(isSignInUrl(u)).toBe(false);
    rememberSignInUrl(u);
    expect(isSignInUrl('https://example.org/some/odd/path?x=1')).toBe(true);
    forgetSignInUrls();
    expect(isSignInUrl(u)).toBe(false);
  });
});

describe('ticket 294 precedence: explicit choice > per-site memory > sign-in rule > setting', () => {
  beforeEach(() => forgetSignInUrls());
  const plain = 'https://example.com/page';
  const login = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1&response_type=code';
  it('the setting decides an ordinary link', () => {
    expect(resolveRoute({ url: plain, mode: 'panel', sites: {} })).toEqual({ to: 'panel', reason: 'setting' });
    expect(resolveRoute({ url: plain, mode: 'browser', sites: {} })).toEqual({ to: 'browser', reason: 'setting' });
    expect(resolveRoute({ url: plain, mode: 'ask', sites: {} })).toEqual({ to: 'ask', reason: 'setting' });
  });
  it('a sign-in page goes to the browser even when the setting is the built-in one or Ask', () => {
    expect(resolveRoute({ url: login, mode: 'panel', sites: {} })).toEqual({ to: 'browser', reason: 'sign-in' });
    expect(resolveRoute({ url: login, mode: 'ask', sites: {} })).toEqual({ to: 'browser', reason: 'sign-in' });
  });
  it('a remembered site beats the sign-in rule and the setting (www. ignored)', () => {
    expect(resolveRoute({ url: 'https://www.example.com/x', mode: 'browser', sites: { 'example.com': 'panel' } })).toEqual({ to: 'panel', reason: 'site' });
    expect(resolveRoute({ url: login, mode: 'browser', sites: { 'accounts.google.com': 'panel' } })).toEqual({ to: 'panel', reason: 'site' });
  });
  it('an explicit choice beats everything', () => {
    expect(resolveRoute({ url: login, mode: 'browser', sites: { 'accounts.google.com': 'browser' }, explicit: 'panel' })).toEqual({ to: 'panel', reason: 'explicit' });
    expect(resolveRoute({ url: plain, mode: 'panel', sites: { 'example.com': 'panel' }, explicit: 'browser' })).toEqual({ to: 'browser', reason: 'explicit' });
  });
  it('the other way flips; under Ask it is the user\'s own browser', () => {
    expect(otherWay({ to: 'panel', reason: 'setting' })).toBe('browser');
    expect(otherWay({ to: 'browser', reason: 'sign-in' })).toBe('panel');
    expect(otherWay({ to: 'ask', reason: 'setting' })).toBe('browser');
  });
});

describe('ticket 294 safety and redaction', () => {
  it('only http and https are web addresses', () => {
    expect(webUrl('https://a.b/c')).not.toBeNull();
    for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'vscode://open', 'mailto:a@b.c', 'ftp://a.b', '']) expect(webUrl(u)).toBeNull();
  });
  it('no query string, fragment or credentials are ever shown', () => {
    const shown = redactUrl('https://user:pw@accounts.google.com/o/oauth2/v2/auth?client_id=1&state=SECRETSTATE&code=SECRETCODE#access_token=TOK');
    expect(shown).toBe('https://accounts.google.com/o/oauth2/v2/auth?…');
    for (const bad of ['SECRET', 'TOK', 'pw', 'user']) expect(shown).not.toContain(bad);
    expect(redactUrl('https://example.com/')).toBe('https://example.com');
    expect(redactUrl('file:///x')).toBe('');
  });
  it('a very long path is shortened', () => {
    expect(redactUrl(`https://a.b/${'x'.repeat(200)}`).length).toBeLessThan(80);
  });
  it('the site is the host without www.', () => {
    expect(siteOf('https://WWW.Example.com:8443/a')).toBe('example.com');
    expect(siteOf('file:///a')).toBeNull();
  });
});

describe('IDX-1658 device and auth.* sign-in addresses', () => {
  it.each(['https://auth.daytona.io/device', 'https://auth.example.com/', 'https://login.example.org/x'])('%s is a sign-in page', (u) => expect(isSignInUrl(u)).toBe(true));
  it('an ordinary host with auth later in the name is not', () => expect(isSignInUrl('https://docs.auth-lib.dev/guide')).toBe(false));
});
