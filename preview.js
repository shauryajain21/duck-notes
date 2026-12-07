// Link previews for product cards: fetch a page and pull out title, image, price and store.
// Reads Open Graph / product meta tags, schema.org Product JSON-LD, and a few Amazon specifics.
const dns = require('dns').promises;
const net = require('net');

const MAX_BYTES = 1_500_000;
const UA = 'Mozilla/5.0 (compatible; NotesLinkPreview/1.0)';

// Refuse private / internal addresses so the server can't be used to reach its own network.
function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivate(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

async function safeFetch(url, hops = 5) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivate(a.address))) throw new Error('Address not allowed');
  const res = await fetch(u, {
    redirect: 'manual',
    signal: AbortSignal.timeout(9000),
    headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' },
  });
  const loc = res.headers.get('location');
  if (res.status >= 300 && res.status < 400 && loc) {
    if (hops <= 0) throw new Error('Too many redirects');
    return safeFetch(new URL(loc, u).href, hops - 1);
  }
  return { res, finalUrl: u.href };
}

async function readText(res) {
  const reader = res.body.getReader();
  const chunks = []; let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks).toString('utf8');
}

const decode = s => (s || '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

function metaTags(html) {
  const out = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const key = (tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const val = (tag.match(/\bcontent\s*=\s*"([^"]*)"/i) || tag.match(/\bcontent\s*=\s*'([^']*)'/i) || [])[1];
    if (key && val != null && !(key.toLowerCase() in out)) out[key.toLowerCase()] = decode(val);
  }
  return out;
}

function findProduct(html) {
  const blocks = html.match(/<script[^>]+application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || [];
  const stack = [];
  for (const b of blocks) {
    try { stack.push(JSON.parse(b.replace(/^<script[^>]*>|<\/script>$/gi, ''))); } catch (e) {}
  }
  while (stack.length) {
    const x = stack.pop();
    if (!x || typeof x !== 'object') continue;
    if (Array.isArray(x)) { stack.push(...x); continue; }
    const t = [].concat(x['@type'] || []).map(String);
    if (t.includes('Product') || t.includes('ProductGroup')) return x;
    if (x['@graph']) stack.push(x['@graph']);
    if (x.mainEntity) stack.push(x.mainEntity);
  }
  return null;
}

const firstUrl = v => {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return firstUrl(v[0]);
  return v.url || v.contentUrl || '';
};

function formatPrice(amount, currency) {
  if (amount == null || amount === '') return '';
  const n = Number(String(amount).replace(/[^0-9.]/g, ''));
  if (!currency || !Number.isFinite(n)) return String(amount);
  try { return new Intl.NumberFormat('en', { style: 'currency', currency }).format(n); }
  catch (e) { return `${amount} ${currency}`; }
}

function extract(html, finalUrl) {
  const m = metaTags(html);
  const product = findProduct(html);
  let offer = product && product.offers;
  if (Array.isArray(offer)) offer = offer[0];
  if (offer && offer.offers) offer = [].concat(offer.offers)[0];

  let title = (product && product.name) || m['og:title'] || m['twitter:title'] || m.title ||
    decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  let image = firstUrl(product && product.image) || m['og:image'] || m['og:image:url'] ||
    m['twitter:image'] || m['twitter:image:src'] || '';
  let price = '';
  if (offer) price = formatPrice(offer.price ?? offer.lowPrice, offer.priceCurrency);
  if (!price) price = formatPrice(m['product:price:amount'] || m['og:price:amount'],
    m['product:price:currency'] || m['og:price:currency']);

  // Amazon pages rarely carry og/JSON-LD product data.
  if (/(^|\.)amazon\./.test(new URL(finalUrl).hostname)) {
    const t = html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/i);
    if (t) title = decode(t[1]);
    const img = html.match(/data-old-hires="([^"]+)"/i) || html.match(/"hiRes":"(https:[^"]+)"/) ||
      html.match(/id="landingImage"[^>]*src="([^"]+)"/i);
    if (img) image = img[1];
    // Price, in the forms Amazon uses: a hidden full price, split symbol/whole/fraction spans, or page JSON.
    const offscreen = (html.match(/<span class="a-offscreen">\s*([^<\s][^<]*?)\s*<\/span>/gi) || [])
      .map(s => decode(s.replace(/<[^>]+>/g, ''))).find(s => /\d/.test(s));
    const split = html.match(/a-price-symbol">([^<]+)<\/span>\s*<span class="a-price-whole">([\d,]+)[\s\S]{0,80}?a-price-fraction">(\d+)</i);
    const json = html.match(/"priceAmount":([\d.]+)[^}]{0,200}?"currencySymbol":"([^"]+)"/);
    if (!price) {
      if (offscreen) price = offscreen;
      else if (split) price = `${decode(split[1])}${split[2]}.${split[3]}`;
      else if (json) price = `${json[2]}${Number(json[1]).toFixed(2)}`;
    }
  }

  const site = m['og:site_name'] || new URL(finalUrl).hostname.replace(/^www\./, '');
  if (image) { try { image = new URL(decode(image), finalUrl).href; } catch (e) { image = ''; } }
  if (!/^https?:/.test(image)) image = '';
  if (title && site && title.endsWith(' - ' + site)) title = title.slice(0, -(site.length + 3));
  if (title.startsWith('Amazon.com: ')) title = title.slice(12);
  if (isGenericTitle(title, finalUrl)) title = titleFromUrl(finalUrl) || title;
  return { title: (title || '').slice(0, 300), image, price: (price || '').slice(0, 40), site: site.slice(0, 80) };
}

// A title that is just the store's name ("Amazon.com") says nothing about the product.
function isGenericTitle(title, url) {
  const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  const t = (title || '').trim().toLowerCase();
  return !t || t === host || host.startsWith(t.replace(/\s+/g, '')) || /robot check|captcha|access denied|page not found/.test(t);
}

// Many shop URLs carry the product name as a slug: /Apple-AirPods-Pro-2/dp/B0D1XD1ZV3
function titleFromUrl(url) {
  const segs = new URL(url).pathname.split('/').map(s => { try { return decodeURIComponent(s); } catch (e) { return s; } });
  const slug = segs.filter(s => /[a-z]/i.test(s) && /[-_]/.test(s) && !/\.(html?|php|aspx?)$/i.test(s))
    .sort((a, b) => b.length - a.length)[0];
  if (!slug || slug.length < 8) return '';
  return slug.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase());
}

const empty = url => ({ title: titleFromUrl(url), image: '', price: '', site: new URL(url).hostname.replace(/^www\./, '') });

async function preview(url) {
  const isAmazon = /(^|\.)amazon\.[a-z.]+$/i.test(new URL(url).hostname);
  // Amazon sometimes answers with a short bot-check page; it usually serves the real page on a retry.
  for (let attempt = 0; attempt < (isAmazon ? 3 : 1); attempt++) {
    const { res, finalUrl } = await safeFetch(url);
    const type = res.headers.get('content-type') || '';
    if (!type.includes('html')) {
      res.body && res.body.cancel().catch(() => {});
      return { ...empty(finalUrl), title: '', image: type.startsWith('image/') ? finalUrl : '' };
    }
    const html = await readText(res);
    if (isAmazon && !/id="productTitle"/.test(html)) { await new Promise(r => setTimeout(r, 300)); continue; }
    return extract(html, finalUrl);
  }
  return empty(url);
}

module.exports = { preview, extract, isPrivate, safeFetch, readText };
