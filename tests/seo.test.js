const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const origin = 'https://nexaquest-kappa.vercel.app';
const pages = ['index.html', 'paginas/nexa-quest.html', 'paginas/sobre-nexa-play.html'];
const canonical = file => origin + (file === 'index.html' ? '/' : '/' + file);
const htmlFiles = ['index.html', ...fs.readdirSync(path.join(root, 'public/paginas')).map(f => 'paginas/' + f)];

test('sitemap contém somente as três páginas públicas canônicas, sem datas inventadas', () => {
  const xml = read('public/sitemap.xml');
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]), pages.map(canonical));
  assert.doesNotMatch(xml, /lastmod|priority|changefreq/);
});

test('metadados públicos são estáticos, individuais e coerentes com o JSON-LD', () => {
  const titles = new Set(), descriptions = new Set();
  for (const file of pages) {
    const html = read('public/' + file);
    const head = html.split('</head>')[0];
    const title = head.match(/<title>([^<]+)<\/title>/)[1];
    const description = head.match(/name="description"\s+content="([^"]+)"/)[1];
    assert.ok(!titles.has(title) && !descriptions.has(description));
    titles.add(title); descriptions.add(description);
    assert.ok(head.includes(`<link rel="canonical" href="${canonical(file)}">`));
    assert.match(head, /name="robots" content="index, follow, max-image-preview:large"/);
    assert.ok(head.includes(`property="og:url" content="${canonical(file)}"`));
    for (const name of ['og:title', 'og:description', 'og:site_name', 'og:image', 'og:image:alt']) {
      assert.ok(head.includes(`property="${name}"`));
    }
    assert.match(head, /name="twitter:card" content="summary_large_image"/);
    const data = JSON.parse(head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(data['@context'], 'https://schema.org');
    assert.equal(data['@graph'][0].url, origin + '/');
    assert.equal(data['@graph'].find(x => x['@type'] === 'WebSite').name, 'Nexa Play');
    assert.equal(data['@graph'].find(x => x['@type'] === 'Organization').name, 'Nexa Play');
    assert.ok(head.includes('property="og:site_name" content="Nexa Play"'));
    assert.match(title, /Nexa Play/);
    const page = data['@graph'].find(x => ['WebPage', 'AboutPage'].includes(x['@type']));
    assert.equal(page.url, canonical(file)); assert.equal(page.name, title); assert.equal(page.description, description);
    assert.doesNotMatch(JSON.stringify(data), /aggregateRating|review|postalAddress/);
    assert.equal([...html.matchAll(/<h1[\s>]/g)].length, 1);
    assert.match(html, /<main\s/);
  }
});

test('conta e telas autenticadas são noindex sem remoção das proteções de sessão', () => {
  const config = JSON.parse(read('vercel.json'));
  const rule = config.headers.find(h => h.source.startsWith('/paginas/('));
  for (const file of htmlFiles.filter(f => !pages.includes(f))) {
    const html = read('public/' + file);
    assert.match(html, /name="robots" content="noindex, follow"/);
    if (file.endsWith('saiba-mais.html')) continue;
    assert.ok(new RegExp('^' + rule.source + '$').test('/' + file), file);
    if (!/login|criar-conta/.test(file)) {
      assert.match(html, /data-protected="1"/);
      assert.match(html, /src="..\/js\/session-boot.js"/);
    }
  }
  assert.deepEqual(rule.headers, [{ key: 'X-Robots-Tag', value: 'noindex, follow' }]);
});

test('Vercel preserva arquivos públicos, proxy da API, redirecionamentos e verificação Google', () => {
  const config = JSON.parse(read('vercel.json'));
  const publicConfig = JSON.parse(read('public/vercel.json'));
  assert.equal(config.outputDirectory, 'public');
  assert.deepEqual(config.headers, publicConfig.headers);
  assert.deepEqual(config.redirects, publicConfig.redirects);
  assert.deepEqual(config.rewrites, publicConfig.rewrites);
  assert.deepEqual(config.redirects, [
    { source: '/index.html', destination: '/', permanent: true },
    { source: '/paginas/saiba-mais.html', destination: '/paginas/nexa-quest.html', permanent: true },
  ]);
  assert.deepEqual(config.rewrites.map(r => r.source), ['/api/:path*']);
  const verification = 'public/google12f705b286ee6467.html';
  assert.deepEqual(fs.readFileSync(path.join(root, verification)), execFileSync('git', ['show', 'HEAD:' + verification], { cwd: root }));
  const robots = read('public/robots.txt');
  assert.ok(robots.includes('Sitemap: ' + origin + '/sitemap.xml'));
  assert.deepEqual([...robots.matchAll(/Disallow: (.*)/g)].map(m => m[1]), ['/api/']);
  for (const file of ['public/assets/icones/favicon.png', 'public/assets/imagens/nexa-quest-social.png', 'public/assets/imagens/nexa-play-social.png']) {
    const png = fs.readFileSync(path.join(root, file));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), file.includes('favicon') ? 96 : 1200);
    assert.equal(png.readUInt32BE(20), file.includes('favicon') ? 96 : 630);
  }
});

test('páginas públicas têm imagens com alt e referências locais válidas, incluindo âncoras', () => {
  for (const file of pages) {
    const html = read('public/' + file);
    for (const [img] of html.matchAll(/<img\b[^>]*>/g)) assert.match(img, /\balt="[^"]*"/, file);
    for (const [, raw] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|data:|mailto:|tel:)/.test(raw)) continue;
      const url = new URL(raw, 'https://local/' + file);
      const target = 'public' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      assert.ok(fs.existsSync(path.join(root, target)), file + ': ' + raw);
      if (url.hash && target.endsWith('.html')) {
        assert.ok(read(target).includes(`id="${url.hash.slice(1)}"`), file + ': ' + raw);
      }
    }
  }
});
