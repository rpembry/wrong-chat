'use strict';

// Run only through run.sh. The repository is read-only and /tmp is private.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {setTimeout: sleep} = require('node:timers/promises');
const {chromium} = require('playwright');

assert.equal(process.env.HOME, '/tmp');
assert.equal(process.cwd(), '/tmp');
const extension = '/tmp/extension';
const files = ['manifest.json', 'guard.js', 'background.js'];
const read = file => fs.readFileSync(extension + '/' + file, 'utf8');
const write = (file, value) => {
  fs.writeFileSync('/tmp/staging', value);
  fs.renameSync('/tmp/staging', extension + '/' + file);
};
const hashes = () => Object.fromEntries(files.map(file => [
  file, createHash('sha256').update(read(file)).digest('hex')
]));
const url = id => 'https://messages.google.com/web/conversations/' + id;
const unrelated = 'https://example.invalid/';
const sample = '[RELOAD CHECK]';
const errors = [];
const loads = new Map();

fs.mkdirSync(extension);
for (const file of [...files, 'release.json']) {
  assert.ok(fs.lstatSync('/source/' + file).isFile());
  fs.copyFileSync('/source/' + file, extension + '/' + file);
}
const manifest = JSON.parse(read('manifest.json'));
const oldVersion = manifest.version;
const parts = oldVersion.split('.').map(Number);
assert.equal(parts.length, 3, 'A three-part extension version is required');
parts[2]++;
const newVersion = parts.join('.');
assert.deepEqual(JSON.parse(read('release.json')), {version:oldVersion, files:hashes()});
const source = read('guard.js');
const build = source.match(/\bconst\s+RELEASE\s*=\s*['"](messagesweb\.mw\.[A-Za-z0-9_.-]+)['"]/);
assert.ok(build, 'Missing release pin');
const poll = Number(source.match(/\bPOLL_MS\s*=\s*(\d+)/)?.[1]);
const quiet = Number(source.match(/\bQUIET_MS\s*=\s*(\d+)/)?.[1]);
assert.ok(poll > 0 && quiet >= 0, 'Expected polling and idle intervals');
const windowMs = poll + quiet + 1250;
const fixture = fs.readFileSync('/fixture.html', 'utf8').replace('TEST_RELEASE_MARKER', build[1])
  .replace('<button class="send-button" id="send"', '<button disabled class="send-button" id="send"')
  .replace('</body>', '\n<script>\n' +
    'document.getElementById("draft").addEventListener("input", event => {\n' +
    '  document.getElementById("send").disabled = !event.target.textContent.trim();\n' +
    '});\n</script></body>');

function stageUpdate() {
  // Add one harmless trigger to the copy. Preserve every existing rule.
  const pattern = String.raw`\[DEMO PASSWORD\]`;
  assert.ok(source.includes(pattern), 'Synthetic rule anchor missing');
  write('guard.js', source.replace(pattern, String.raw`\[(?:DEMO PASSWORD|RELOAD CHECK)\]`));
  write('manifest.json', JSON.stringify({...manifest,version:newVersion}, null, 2) + '\n');
  // Hold back the new marker to exercise an incomplete file transfer.
  assert.notDeepEqual(JSON.parse(read('release.json')).files, hashes());
}

async function nativeSentinel(context) {
  const worker = context.serviceWorkers().find(w => w.url().endsWith('/background.js')) ||
       await context.waitForEvent('serviceworker',{timeout:5000});
  const match = worker.url().match(/^chrome-extension:\/\/([a-p]{32})\/background\.js$/);
  const host = read('background.js').match(/\bsendNativeMessage\(\s*['"]([a-z0-9_]+(?:\.[a-z0-9_]+)+)['"]/);
  assert.ok(match && host, 'Missing extension identity or native host name');
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version), oldVersion);
  const dir = '/tmp/profile/NativeMessagingHosts/';
  fs.mkdirSync(dir, {recursive:true});
  fs.writeFileSync('/tmp/sentinel', '#!/bin/sh\n: > /tmp/native-invoked\nexit 1\n',{mode:0o700});
  fs.writeFileSync(dir + host[1] + '.json', JSON.stringify({
    name:host[1], description:'Unexpected native request detector', path:'/tmp/sentinel',
    type:'stdio', allowed_origins:['chrome-extension://' + match[1] + '/']
  }));
  return worker.url();
}

async function installFixtures(context) {
  // Keep the cumulative action counter across document refreshes, inside this test tab.
  await context.addInitScript(() => {
    if (location.origin !== 'https://messages.google.com') return;
    let value = 0;
    Object.defineProperty(window, 'sent', {
      get() { return value; },
      set(n) {
        if (n > value) sessionStorage.setItem('unexpectedSend', '1');
        value = n;
      }
    });
  });
  await context.route('**/*', route => {
    const r = route.request(), address = r.url();
    if (address.startsWith('chrome-extension://')) return route.continue();
    if (r.method() === 'GET' && r.isNavigationRequest() && [url(123),url(456),unrelated].includes(address)) {
      loads.set(address,(loads.get(address)||0) + 1);
      const body = address === unrelated ? '<!doctype html><title>Control tab</title>' :
        fixture.replaceAll('/web/conversations/123',new URL(address).pathname);
      return route.fulfill({status:200, contentType:'text/html; charset=utf-8',body});
    }
    errors.push('Unexpected resource: ' + r.resourceType());
    return route.abort();
  });
}

const waitGuard = (page, version, state='ready') => page.locator(
  '#wc-guard[data-version="' + version + '"][data-state="' + state + '"]'
).waitFor({state:'attached',timeout:2*windowMs+3000});

async function outside(page) {
  await page.bringToFront();
  await page.locator('#recipient').click();
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('mws-message-compose')), false);
}

async function inspect(page, id, version, draft, expectedLoads) {
  assert.equal(page.url(), url(id));
  assert.equal(loads.get(url(id)), expectedLoads, 'Wrong number of document loads');
  assert.equal(await page.locator('#wc-guard').count(), 1);
  assert.equal(await page.locator('#wc-guard').getAttribute('data-version'), version);
  assert.equal(await page.locator('#draft').innerText().then(s => s.trim()), draft);
  assert.equal(await page.locator('#send').isDisabled(), !draft);
  assert.equal(await page.evaluate(() => window.sent), 0);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('unexpectedSend')), null);
  assert.equal(fs.existsSync('/tmp/native-invoked'), false, 'Native host was invoked');
  assert.deepEqual(errors, []);
}

async function run() {
  // This new profile exists only on the test's private tmpfs. Unpacked
  // extensions need Developer Mode to remain enabled after runtime.reload().
  fs.mkdirSync('/tmp/profile/Default',{recursive:true});
  fs.writeFileSync('/tmp/profile/Default/Preferences', JSON.stringify({
    extensions:{ui:{developer_mode:true}}
  }),{flag:'wx', mode:0o600});
  const context = await chromium.launchPersistentContext('/tmp/profile', {
    channel:'chromium', executablePath:'/browser/chrome', headless:true, chromiumSandbox:true,
    offline:true, viewport:{width:1180,height:820},
    args:['--disable-extensions-except='+extension, '--load-extension='+extension]
  });
  try {
    const control = context.pages()[0] || await context.newPage();

    const pages = new Set(context.pages());
    function track(page) {
      pages.add(page);
      page.on('pageerror', e => errors.push(e.name));
    }
    for (const page of pages) track(page);
    context.on('page',track);
    const workerURL = await nativeSentinel(context);
    await installFixtures(context);
    await control.goto(unrelated);
    const main = await context.newPage();
    await main.goto(url(123));
    await waitGuard(main, oldVersion);
    await outside(main);
    await inspect(main,123,oldVersion,'',1);

    stageUpdate();
    await sleep(windowMs);
    await inspect(main,123,oldVersion,'',1);
    console.error('Incomplete staging deferred');

    const candidate = read('manifest.json');
    write('release.json', JSON.stringify({version:newVersion,files:{...hashes(),'guard.js':'0'.repeat(64)}}));
    await sleep(windowMs);
    await inspect(main,123,oldVersion,'',1);
    console.error('Wrong file digest deferred');

    write('manifest.json',JSON.stringify({...JSON.parse(candidate),permissions:['scripting']}));
    write('release.json',JSON.stringify({version:newVersion,files:hashes()}));
    await sleep(windowMs);
    await inspect(main,123,oldVersion,'',1);
    console.error('Changed permissions deferred even with matching digests');

    const editor = main.locator('#draft');
    await editor.pressSequentially(sample);
    await waitGuard(main,oldVersion);
    await outside(main);
    write('manifest.json',candidate);
    write('release.json', JSON.stringify({version:newVersion,files:hashes()},null,2)+'\n');
    await sleep(windowMs);
    await inspect(main,123,oldVersion,sample,1);
    console.error('Draft preserved after publishing the complete marker');

    const other = await context.newPage();
    await other.goto(url(456));
    await waitGuard(other,oldVersion);
    await outside(other);
    await main.bringToFront();
    await editor.press('Control+a');
    await editor.press('Backspace');
    await outside(main);
    await sleep(windowMs);
    await inspect(main,123,oldVersion,'',1);
    await inspect(other,456,oldVersion,'',1);
    console.error('Two open conversations prevented activation');

    await editor.focus();
    await other.close();
    await main.bringToFront();
    await sleep(windowMs);
    assert.equal(await editor.evaluate(e => document.activeElement === e), true);
    await inspect(main,123,oldVersion,'',1);
    console.error('Focused empty editor prevented activation');

    await outside(main);
    await waitGuard(main,newVersion);
    await main.locator('#wc-guard[data-verified="'+newVersion+'"]').waitFor({state:'attached',timeout:windowMs});
    await inspect(main,123,newVersion,'',2);
    assert.equal(await main.evaluate(() => performance.getEntriesByType('navigation')[0].type), 'reload');
    const worker = context.serviceWorkers().find(w=>w.url()===workerURL);
    assert.ok(worker, 'Updated worker missing or identity changed');
    assert.equal(await worker.evaluate(()=>chrome.runtime.getManifest().version),newVersion);
    await sleep(windowMs);
    await inspect(main,123,newVersion,'',2);
    console.error('Same tab refreshed once, verified the new version and remained stable');

    for (const token of [sample, '[DEMO PASSWORD]']) {
      await editor.pressSequentially(token);
      await waitGuard(main,newVersion,'hold');
      await editor.press('Enter');
      await main.locator('#send').click();
      await sleep(250);
      await inspect(main,123,newVersion,token,2);
      await editor.press('Control+a');
      await editor.press('Backspace');
      await waitGuard(main,newVersion);
    }
    assert.equal(pages.size,3,'Unexpected extra tab');
    assert.equal(context.pages().length,2);
    assert.ok(context.pages().includes(main) && context.pages().includes(control));
    assert.equal(control.url(),unrelated);
    assert.equal(loads.get(unrelated),1);
    console.log(JSON.stringify({
      browser:context.browser().version(),oldVersion,newVersion,poll,quiet,
      reloads:loads.get(url(123))-1,newRuleBlocked:true,existingRuleBlocked:true,
      extraTabs:0,nativeCalls:0,sends:0
    }));
  } finally {
    await context.close();
  }
}

run().catch(err=>{console.error(err.message.slice(0,1200)); process.exitCode=1;});
