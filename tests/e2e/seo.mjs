import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const base = process.env.BASE || 'http://127.0.0.1:4173';
const origin = 'https://nexaquest-kappa.vercel.app';
const browser = await chromium.launch(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {});
try {
  for (const file of ['/sitemap.xml', '/robots.txt', '/google12f705b286ee6467.html', '/assets/icones/favicon.png', '/assets/imagens/nexa-quest-social.png']) {
    const response = await fetch(base + file);
    assert.equal(response.status, 200, file);
    assert.ok(!response.headers.get('x-robots-tag')?.includes('noindex'), file);
    if (file.endsWith('.xml')) assert.match(response.headers.get('content-type'), /xml/);
    console.log('PASS HTTP 200', file);
  }
  for (const [from, to] of [['/index.html?origem=teste', '/?origem=teste'], ['/paginas/saiba-mais.html', '/paginas/nexa-quest.html']]) {
    const response = await fetch(base + from, { redirect: 'manual' });
    assert.equal(response.status, 308); assert.equal(response.headers.get('location'), to);
    console.log('PASS redirect permanente', from, to);
  }
  await fetch(base + '/api/__qa/logged?v=0');
  for (const width of [1366, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
    // Testes locais não dependem da disponibilidade de embeds externos.
    await context.route('https://www.youtube.com/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '' }));
    for (const route of ['/', '/paginas/nexa-quest.html', '/paginas/sobre-nexa-play.html']) {
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => {
        const anonymousSession = message.location().url === base + '/api/me' && /status of 401/.test(message.text());
        if (message.type() === 'error' && !anonymousSession) errors.push(message.text());
      });
      const response = await page.goto(base + route, { waitUntil: 'networkidle' });
      assert.equal(response.status(), 200);
      await page.waitForFunction(() => !document.documentElement.classList.contains('np-loading'));
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), origin + route);
      assert.equal(await page.locator('h1').count(), 1);
      assert.ok(await page.locator('h1').isVisible());
      const schema = await page.locator('script[type="application/ld+json"]').textContent();
      assert.ok(JSON.parse(schema)['@graph'].length >= 2);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), route + ': sem overflow');
      for (const image of await page.locator('main img').all()) {
        if (await image.isVisible()) {
          await image.scrollIntoViewIfNeeded();
          await image.evaluate(i => i.decode());
        }
      }
      await page.locator('footer').scrollIntoViewIfNeeded();
      assert.deepEqual(await page.locator('img').evaluateAll(images => images.filter(i => i.getClientRects().length && (!i.complete || !i.naturalWidth)).map(i => i.src)), []);
      assert.deepEqual(errors, [], route + ': console/CSP');
      for (const link of await page.locator('[data-public-header] a, footer a').evaluateAll(links => links.map(a => a.href))) {
        if (link.startsWith(base)) assert.ok((await fetch(link)).ok, link);
      }
      console.log('PASS público: canonical, JSON-LD, H1, imagens, navegação, CSP e largura', width, route);
      if (route.includes('sobre-nexa-play')) {
        await page.fill('#c-nome', 'Visitante Teste');
        await page.fill('#c-email', 'teste@exemplo.invalid');
        await page.fill('#c-assunto', 'Validação local de SEO');
        await page.fill('#c-msg', 'Mensagem sintética enviada somente para a API simulada.');
        await page.click('#form-contato button[type=submit]');
        await page.locator('#contato-status.ok').filter({ hasText: 'Mensagem enviada' }).waitFor();
        assert.equal(new URL(page.url()).search, '');
        console.log('PASS contato preservado: envio à API simulada e URL sem dados pessoais', width);
      }
      await page.close();
    }
    for (const route of ['/paginas/inicio.html', '/paginas/perfil-publico.html?id=1', '/paginas/projeto.html?id=100', '/paginas/jogo.html']) {
      const response = await fetch(base + route);
      assert.match(response.headers.get('x-robots-tag'), /noindex/);
      const page = await context.newPage();
      await page.goto(base + route);
      await page.waitForURL('**/paginas/login.html');
      assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex, follow');
      console.log('PASS anônimo redirecionado ao login e noindex', width, route);
      await page.close();
    }
    await context.close();
  }
} finally { await browser.close(); }
