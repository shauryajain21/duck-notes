// Sign-in: one password (APP_PASSWORD), entered once per device on a sign-in page. A signed cookie then
// keeps that device signed in for a year. Changing APP_PASSWORD signs every device out.
// The Mac app (and scripts) can still send the password as HTTP Basic auth; that also sets the cookie.
const crypto = require('crypto');
const path = require('path');

const COOKIE = 'notes_session';
const MAX_AGE = 365 * 24 * 3600;  // seconds
const LOGIN_PAGE = path.join(__dirname, 'public', 'login.html');

function setup(app, express, password) {
  const key = crypto.createHash('sha256').update('notes-session:' + password).digest();
  const sign = issued => crypto.createHmac('sha256', key).update(String(issued)).digest('base64url');
  const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const passwordOk = given => !!password && same(String(given || ''), password);

  const cookieOf = req => {
    const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : '';
  };
  const sessionOk = req => {
    const [issued, mac] = cookieOf(req).split('.');
    if (!issued || !mac || !/^\d+$/.test(issued)) return false;
    if (Date.now() / 1000 - Number(issued) > MAX_AGE) return false;
    return same(mac, sign(issued));
  };
  const startSession = (req, res) => {
    const issued = Math.floor(Date.now() / 1000);
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(COOKIE, `${issued}.${sign(issued)}`, { httpOnly: true, sameSite: 'lax', secure, maxAge: MAX_AGE * 1000, path: '/' });
  };
  const basicOk = header => {
    const [scheme, encoded] = (header || '').split(' ');
    if (scheme !== 'Basic' || !encoded) return false;
    const decoded = Buffer.from(encoded, 'base64').toString();
    return passwordOk(decoded.slice(decoded.indexOf(':') + 1));
  };

  // Slow down password guessing: 10 wrong tries per address per 15 minutes.
  const fails = new Map();
  const blocked = ip => { const f = fails.get(ip); return f && f.n >= 10 && Date.now() - f.at < 15 * 60 * 1000; };
  const failed = ip => {
    const f = fails.get(ip);
    if (!f || Date.now() - f.at > 15 * 60 * 1000) fails.set(ip, { n: 1, at: Date.now() }); else f.n++;
    if (fails.size > 5000) fails.delete(fails.keys().next().value);
  };
  const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  app.post('/login', express.urlencoded({ extended: false, limit: '4kb' }), express.json({ limit: '4kb' }), (req, res) => {
    if (!password) return res.status(503).type('text').send('Setup not finished: set the APP_PASSWORD variable.');
    const ip = ipOf(req);
    const wantsJson = (req.headers.accept || '').includes('application/json');
    if (blocked(ip)) return wantsJson ? res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' }) : res.redirect(303, '/?e=wait');
    if (!passwordOk((req.body || {}).password)) {
      failed(ip);
      return wantsJson ? res.status(401).json({ error: 'Wrong password.' }) : res.redirect(303, '/?e=wrong');
    }
    fails.delete(ip);
    startSession(req, res);
    return wantsJson ? res.json({ ok: true }) : res.redirect(303, '/');
  });

  app.get('/logout', (req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.redirect(303, '/');
  });

  // Everything below this needs a session.
  app.use((req, res, next) => {
    if (!password) return res.status(503).type('text').send('Setup not finished: set the APP_PASSWORD variable.');
    if (sessionOk(req)) return next();
    if (basicOk(req.headers.authorization)) { startSession(req, res); return next(); }
    if (req.method === 'GET' && (req.headers.accept || '').includes('text/html')) {
      res.set('Cache-Control', 'no-store');
      return res.status(401).sendFile(LOGIN_PAGE);
    }
    res.status(401).json({ error: 'Signed out. Reload the page to sign in again.' });
  });
}

module.exports = { setup };
