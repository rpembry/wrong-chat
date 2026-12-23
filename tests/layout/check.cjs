'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');

const app = 'https://messages.google.com/web/conversations/123';
const extension = '/Wrong-Chat';
const manifest = require(extension + '/manifest.json');
const script = fs.readFileSync(extension + '/guard.js', 'utf8');
const release = script.match(/\bconst RELEASE\s*=\s*['"]([\w.~-]+)['"]/);
assert(release, 'Update the fixture marker for the supported Messages release');
const html = fs.readFileSync('/layout.html', 'utf8').replace('__RELEASE__', release[1]);
const warningDraft = 'Hey Navy, see you at six.';

function* scenarios() {
  const sizes = [
    [1180, 1180], [1083, 968], [1440, 900], [1024, 768], [830, 580],
    [700, 520], [560, 660], [390, 760], [360, 640],
  ];
  for (const [width, height] of sizes) {
    for (const layout of ['flex', 'fixed']) {
      for (const theme of ['dark', 'light']) {
        for (const longName of [false, true]) yield {width, height, layout, theme, longName};
      }
    }
  }
}

// Use half a CSS pixel of tolerance for fractional browser coordinates.
function overlaps(a, b) {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
}

function fits(rect, viewport) {
  return rect.left >= -0.5 && rect.top >= -0.5 &&
    rect.right <= viewport.width + 0.5 && rect.bottom <= viewport.height + 0.5;
}

// Inspect the rendered closed shadow tree without changing extension code.
async function guardBoxes(cdp) {
  const {root} = await cdp.send('DOM.getDocument', {depth: -1, pierce: true});
  const boxes = new Map();

  async function visit(node, inside) {
    const attributes = node.attributes || [];
    let id;
    for (let i = 0; i < attributes.length; i += 2) {
      if (attributes[i] === 'id') id = attributes[i + 1];
    }
    if (id === 'wc-guard') {
      for (const child of node.shadowRoots || []) await visit(child, true);
    }
    if (inside && node.nodeType === 1 && node.nodeName !== 'STYLE') {
      const model = await cdp.send('DOM.getBoxModel', {nodeId: node.nodeId}).catch(error => {
        // Hidden controls have no layout box.
        if (!error.message.includes('Could not compute box model')) throw error;
      });
      if (model) {
        const [left, top, right, , , bottom] = model.model.border;
        if (right > left && bottom > top) {
          boxes.set(id || node.nodeName, {left, top, right, bottom});
        }
      }
    }
    for (const child of node.children || []) await visit(child, inside);
  }

  await visit(root, false);
  return boxes;
}

function measurePage() {
  const rects = {};
  const required = ['#latest', '#draft', '#send', '#recipient', '#find', '#more', '#profile', '#lab'];
  const others = [
    '#portrait', '.brand', '#brand-search', '#sidebar', '.compose-row', '.add', '.smile', '.media',
  ];
  for (const selector of [...required, ...others]) {
    const el = document.querySelector(selector);
    const rect = el.getBoundingClientRect();
    if (required.includes(selector)) {
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      if (!el.contains(hit)) throw new Error('Cannot reach ' + selector);
    }
    if (rect.width && rect.height) rects[selector] = rect.toJSON();
  }
  const list = document.querySelector('mws-messages-list').getBoundingClientRect();
  for (const [index, bubble] of document.querySelectorAll('.bubble:not(#latest)').entries()) {
    const {left, right, top, bottom} = bubble.getBoundingClientRect();
    if (bottom <= list.top || top >= list.bottom) continue;
    rects['bubble ' + index] = {
      left, right, top: Math.max(top, list.top), bottom: Math.min(bottom, list.bottom),
    };
  }
  return {
    rects,
    header: document.querySelector('mws-header').getBoundingClientRect().toJSON(),
    overflow: document.documentElement.scrollWidth > innerWidth,
  };
}

async function inspect(page, cdp, viewport, state) {
  await page.locator('#wc-guard[data-state=' + state + ']').waitFor({state: 'attached'});
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const {rects, header, overflow} = await page.evaluate(measurePage);
  assert(!overflow, 'Horizontal page overflow');
  const boxes = await guardBoxes(cdp);
  assert(boxes.has('SECTION') && boxes.has('summary'), 'Badge or details button missing');
  for (const [target, rect] of Object.entries(rects)) {
    assert(fits(rect, viewport), target + ' clipped');
    for (const [part, box] of boxes) {
      assert(!overlaps(rect, box), part + ' overlaps ' + target);
    }
  }
  for (const [part, box] of boxes) assert(fits(box, viewport), part + ' clipped');
  return {boxes, rects, header};
}

async function clickPart(page, boxes, id) {
  assert(boxes.has(id), id + ' missing');
  const {left, right, top, bottom} = boxes.get(id);
  await page.mouse.click((left + right) / 2, (top + bottom) / 2);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(done)));
}

async function assertHeld(page) {
  assert.equal(await page.evaluate(() => window.sent), 0, 'Unexpected send');
  assert.equal(await page.locator('#draft').textContent(), warningDraft, 'Draft changed');
}

async function testLayout(page, cdp, spec) {
  const {width, height, theme} = spec;
  await page.setViewportSize({width, height});
  await page.emulateMedia({colorScheme: theme, reducedMotion: 'reduce'});
  await page.goto(app);
  await page.locator('#wc-guard[data-state=ready][data-ai=off]').waitFor({state: 'attached'});

  const editor = page.locator('#draft');
  await editor.focus();
  await page.keyboard.insertText('See you at six.');
  await inspect(page, cdp, spec, 'ready');

  await editor.press('Control+a');
  await page.keyboard.insertText(warningDraft);
  await editor.press('Enter');
  const {boxes, rects, header} = await inspect(page, cdp, spec, 'hold');
  await assertHeld(page);
  await page.locator('#send').click();
  await assertHeld(page);

  await clickPart(page, boxes, 'summary');
  const expanded = await guardBoxes(cdp);
  const panel = expanded.get('DIALOG');
  assert(panel && fits(panel, spec), 'Missing or clipped details dialog');
  for (const rect of [header, rects['#latest'], rects['.compose-row']]) {
    assert(!overlaps(rect, panel), 'Dialog covers the heading, latest message or composer');
  }
  assert(expanded.has('approve') && fits(expanded.get('approve'), spec), 'Approval button clipped');
  await clickPart(page, expanded, 'approve');
  await page.locator('#wc-guard[data-state=reviewed]').waitFor({state: 'attached'});
  await assertHeld(page);

  // Positive check that the fixture actually handles a fresh, deliberate send.
  await page.locator('#send').click();
  assert.equal(await page.evaluate(() => window.sent), 1, 'Expected exactly one mock send');
  assert.equal(await editor.textContent(), '');
}

async function run() {
  assert.equal(manifest.manifest_version, 3);
  assert(process.env.HOME === '/tmp' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);
  const context = await chromium.launchPersistentContext('/tmp/profile', {
    offline: true,
    headless: true,
    chromiumSandbox: true,
    executablePath: '/browser/chrome',
    args: [
      '--disable-gpu', '--disable-background-networking', '--disable-component-update',
      '--disable-extensions-except=' + extension, '--load-extension=' + extension,
    ],
  });
  try {
    const unexpected = [];
    let fixture;
    await context.route('**/*', route => {
      const request = route.request();
      if (request.url() !== app || request.resourceType() !== 'document' || request.method() !== 'GET') {
        unexpected.push(request.resourceType());
        return route.abort('blockedbyclient');
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: fixture,
        headers: {
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; require-trusted-types-for 'script'; trusted-types 'none'",
        },
      });
    });

    const page = context.pages()[0] || await context.newPage();
    page.on('pageerror', error => unexpected.push(error.name));
    page.setDefaultTimeout(5000);
    const cdp = await context.newCDPSession(page);
    await cdp.send('DOM.enable');
    let layouts = 0;
    for (const spec of scenarios()) {
      fixture = html.replace('data-layout="flex"', 'data-layout="' + spec.layout + '"');
      if (spec.longName) fixture = fixture.replaceAll('>Mint<', '>Mint Green and the Spring Concert Volunteers<');
      try {
        await testLayout(page, cdp, spec);
        assert.deepEqual(unexpected, [], 'Unexpected request or page error: ' + unexpected.join(', '));
        layouts++;
      } catch (error) {
        console.error('Failed layout', spec);
        throw error;
      }
    }
    console.log('Passed', layouts * 2, 'badge states and', layouts, 'review flows.',
      'Extension', manifest.version, 'Chromium', context.browser().version());
  } finally {
    await context.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
