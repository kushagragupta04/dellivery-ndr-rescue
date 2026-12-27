import crypto from 'node:crypto';
import { createRateLimit } from '../safety/rate.js';

const COOKIE = 'ndr_desk';
const HOURS = 12;
const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

/** One shared desk login. The session is a signed cookie, so nothing is stored on the server. */
export function createAuth({ secret, user, password, secure, showTestLogin = false }) {
  const key = crypto.createHash('sha256').update(`console-session:${secret}`).digest();
  const sign = (value) => crypto.createHmac('sha256', key).update(value).digest('base64url');
  const allow = createRateLimit({ max: 10, windowMs: 5 * 60000 });
  const options = { httpOnly: true, sameSite: 'strict', secure, path: '/' };

  function login(req, res) {
    if (!password) return res.status(503).json({ error: 'The console login is not set up on this server.' });
    if (!allow(req.ip)) return res.status(429).json({ error: 'Too many tries. Wait five minutes.' });
    const { user: u, password: p } = req.body ?? {};
    if (!(same(u ?? '', user) & same(p ?? '', password))) return res.status(401).json({ error: 'Wrong user name or password.' });
    const value = `${user}.${Date.now() + HOURS * 3600000}`;
    res.cookie(COOKIE, `${value}.${sign(value)}`, { ...options, maxAge: HOURS * 3600000 });
    return res.json({ user });
  }

  function requireLogin(req, res, next) {
    const raw = (req.headers.cookie ?? '').split(/; */).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const [name, until, signature] = decodeURIComponent(raw ?? '').split('.');
    if (!signature || !same(signature, sign(`${name}.${until}`)) || Number(until) < Date.now()) {
      return res.status(401).json({ error: 'Please log in.' });
    }
    req.deskUser = name;
    return next();
  }

  /** Lets the login page show the shared test login. Off unless SHOW_TEST_LOGIN is true. */
  const testLogin = (_req, res) => res.json(showTestLogin && password ? { user, password } : {});

  const logout = (_req, res) => { res.clearCookie(COOKIE, options); res.json({ ok: true }); };
  return { login, logout, testLogin, requireLogin };
}
