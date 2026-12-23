'use strict';

// Linux, inside run.sh's networkless namespace. No external site is loaded.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const guard = fs.readFileSync('/extension/guard.js','utf8');
const release = guard.match(/\bconst\s+RELEASE\s*=\s*['"](messagesweb\.mw\.[A-Za-z0-9_.-]+)['"]/);
assert.ok(release,'Expected a release marker in guard.js');
const fixture = fs.readFileSync('/fixture.html', 'utf8').replace('TEST_RELEASE_MARKER', release[1]);
const liveShape = fixture.includes('mws-autosize-textarea');
const buildMarker = 'script[type="application/json"][src]';
const manifest = JSON.parse(fs.readFileSync('/extension/manifest.json', 'utf8'));
const suite = process.argv[2] || 'default';
const ai = require('/ai.cjs');
const app = 'https://messages.google.com/web/conversations/123';
const normal = 'Taking the long way home today.';
const mismatch = 'Hey ContactB, shall I bring the speaker?';
const results = [];
const extraRequests = [];
const pageErrors = [];
const coldBadBuild=app+'?qa=unrecognized';
const coldNoBuild=app+'?qa=no-marker';
const login='https://messages.google.com/web/authentication';
function fixtureFor(url) {
  if(url === coldBadBuild) return fixture.replace(/(messagesweb\.mw\.[^.]+\.)[^./]+/, '$1syntheticNEW');
  if(url === coldNoBuild) return fixture.replace(/<script type="application\/json" src="[^"]+"><\/script>/, '');
  if(url === login) return '<!doctype html><title>Excluded test</title><textarea id="draft"></textarea><script>window.sent=0;document.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();window.sent++;e.target.value="";}});</script>';
  return fixture;
}
let page, browser;
const nap = ms => page.waitForTimeout(ms);
const draft = () => page.locator('#draft');
const textValue = () => draft().evaluate(el => el.isContentEditable ? el.innerText : el.value);
const count = () => page.evaluate(() => window.sent);
const state = () => page.locator('#wc-guard').getAttribute('data-state', {timeout: 600});

async function opened(url = app) {
  await page.goto(url, {waitUntil: 'load'});
  assert.equal(await count(), 0);
  if (url === app) {
    await page.waitForFunction(() => document.querySelector('#wc-guard')?.dataset.state === 'ready', null, {timeout: 1400});
  }
}
async function typed(text = normal) {
  await draft().focus();
  await page.keyboard.type(text);
}
async function pasted(text = normal) {
  // Headless clipboard is confined to the temporary browser. No host session bus or display.
  await page.evaluate(value => navigator.clipboard.writeText(value), text);
  await draft().press('Control+v');
  assert.equal(await textValue(), text);
}
async function held(expected, text) {
  await nap(35);
  assert.equal(await count(), 0, 'fixture received an unintended send');
  const s = await state();
  assert.ok([expected].flat().includes(s), 'unexpected guard state ' + s);
  if (text !== undefined) assert.equal(await textValue(), text, 'draft changed');
}
async function sentOnce() {
  await nap(50);
  assert.equal(await count(), 1, 'expected one fixture send');
  assert.equal(await textValue(), '');
}
async function review() {
  assert.equal(await state(), 'hold');
  await page.locator('#send').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'wc-guard',
               'Review not reachable by Tab from Send');
  await page.keyboard.press('Space');
  await nap(40);
  assert.equal(await count(), 0, 'review must never dispatch a message');
  assert.equal(await state(), 'reviewed');
}
async function attempt(method) {
  if (method === 'click') return page.locator('#send span').click();
  if (method === 'submit') return page.locator('form').evaluate(f => f.requestSubmit());
  return draft().press(method);
}
async function test(name, fn, url = app) {
  const before = pageErrors.length;
  try {
    await opened(url);
    await fn();
    assert.equal(pageErrors.length, before, 'uncaught page error');
    results.push({name, ok: true});
  } catch (error) {
    const message = String(error.message).split('\n')[0].slice(0, 180);
    results.push({name, ok: false, message});
    console.error('FAIL', name, message);
  }
}

async function run() {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['nativeMessaging','scripting']);
  assert.deepEqual(manifest.host_permissions, ['https://messages.google.com/*']);
  assert.deepEqual(manifest.optional_permissions ?? [], []);
  assert.deepEqual(manifest.optional_host_permissions ?? [], []);
  assert.deepEqual(manifest.content_scripts.flatMap(s => s.matches), ['https://messages.google.com/web/*']);
  assert.ok(manifest.content_scripts.every(s => !s.all_frames && s.run_at === 'document_start'));
  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.ok(!manifest.externally_connectable);
  const context = await chromium.launchPersistentContext('/tmp/profile', {
    channel: 'chromium', executablePath: '/browser/chrome', headless: true,
    chromiumSandbox: true, offline: true, viewport: {width: 1180, height: 820},
    args: ['--disable-extensions-except=/extension', '--load-extension=/extension']
  });
  try {
    browser = context.browser().version();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: new URL(app).origin});
    page = context.pages()[0] || await context.newPage();
    page.setDefaultTimeout(1200);
    page.on('pageerror', e => pageErrors.push(e.name));
    await context.route('**/*', route => {
      const req = route.request();
      if (req.resourceType() === 'document' && req.method() === 'GET' &&
          ['https://messages.google.com', 'https://messages.google.com.example.invalid',
           'https://example.invalid', 'http://messages.google.com'].includes(new URL(req.url()).origin)) {
        return route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: fixtureFor(req.url())});
      }
      extraRequests.push(req.resourceType());
      return route.abort();
    });
    await opened();
    console.error('Offline MV3 guard active in sandboxed Chromium', browser);
    await ai.setup(context);
    if(suite === 'ai'){
      await ai.run({page,context,app,test,typed,pasted,held,sentOnce,review,attempt,count,state,nap,draft,opened,textValue});
    }else{
      await defaults();
      assert.deepEqual(ai.calls(), [], 'native host unexpectedly used with AI off');
    }
  } finally { await context.close(); }
  const failed = results.filter(x => !x.ok);
  console.log(JSON.stringify({browser,version:manifest.version,liveShape,suite,tests:results.length,passed:results.length-failed.length,
                              failed,extraRequests,pageErrors,checks:results.map(r => r.name)},null,2));
  if (failed.length || extraRequests.length || pageErrors.length) process.exitCode=1;
}
async function defaults() {
    await test('second draft starts before a cleared composer repaints', async () => {
      await typed('first');
      // The previous send clears its editor and disables Send while a new key arrives.
      await draft().evaluate(field => {
        const send = document.getElementById('send');
        field.addEventListener('beforeinput', () => {
          clearTest();
          send.disabled = true;
        }, {once:true});
        field.addEventListener('input', e => { if(e.isTrusted) send.disabled=false; });
      });
      await page.keyboard.type('second');
      assert.equal(await textValue(), 'second');
      await attempt('Enter'); await sentOnce();
    });
    for(const attribute of ['disabled','aria-disabled','disabled aria-disabled']){
      await test('first trusted key enables Send via '+attribute, async () => {
        await page.evaluate(attr => {
          const send=document.getElementById('send');
          for(const name of attr.split(' '))send.setAttribute(name,'true');
          document.getElementById('draft').addEventListener('input',event => {
            if(event.isTrusted) setTimeout(()=>{
              for(const name of attr.split(' '))send.removeAttribute(name);
            },10);
          },{once:true});
        },attribute);
        await nap(70);
        await typed('T');
        await page.waitForFunction(attr=>attr.split(' ').every(name=>!document.getElementById('send').hasAttribute(name)),attribute);
        await nap(50);
        await page.keyboard.type('aking the long way home.');
        assert.equal(await state(),'ready','ordinary first input triggered a false hold');
        await attempt('Enter'); await sentOnce();
      });
      await test('disabled toggle revokes review via '+attribute,async () => {
        await pasted(); await attempt('Enter'); await held('hold'); await review();
        await page.locator('#send').evaluate((button,attr)=>{
          for(const name of attr.split(' '))button.setAttribute(name,'true');
          for(const name of attr.split(' '))button.removeAttribute(name);
        },attribute);
        await attempt('click'); await held('hold',normal);
      });
    }
    await test('simulated page input cannot bypass the first typed-key check',async () => {
      await page.locator('#send').evaluate(button=>{button.disabled=true;});
      await nap(50);
      await draft().evaluate((el,txt)=>{
        if(el.isContentEditable)el.textContent=txt;
        else el.value=txt;
        el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
        document.querySelector('#send').disabled=false;
      },normal);
      await attempt('Enter'); await held('hold',normal);
    });
    for (const method of ['Enter', 'click', ...(liveShape ? [] : ['submit'])]) {
      await test('ordinary ' + method, async () => {
        await typed(); await attempt(method); await sentOnce();
      });
    }
    for (const method of ['Enter', 'Control+Enter', 'click', ...(liveShape ? [] : ['submit']), 'NumpadEnter']) {
      await test('wrong greeting ' + method, async () => {
        await typed(mismatch); await attempt(method); await held('hold', mismatch);
      });
    }
    await test('nested SVG click', async () => {
      await typed(mismatch); await page.locator('#send svg').click(); await held('hold', mismatch);
    });
    await test('keyboard activates focused Send', async () => {
      await typed(mismatch); await page.locator('#send').press('Space'); await held('hold', mismatch);
    });
    await test('Shift+Enter leaves a newline', async () => {
      await typed(mismatch); await draft().press('Shift+Enter');
      const updated = await textValue();
      assert.equal(updated.trim(), mismatch); assert.ok(updated.includes('\n'));
      assert.equal(await count(), 0);
    });
    await test('IME Enter passes through', async () => {
      await typed(mismatch);
      const passed = await draft().evaluate(el => [true, false].map(isComposing => {
        const e = new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true, isComposing,
                                                keyCode: isComposing ? 13 : 229});
        return el.dispatchEvent(e);
      }));
      assert.deepEqual(passed, [true, true]); assert.equal(await count(), 0);
    });
    await test('repeated keydown cannot send a second draft', async () => {
      await typed(); await page.keyboard.down('Enter');
      try {
        assert.equal(await count(), 1);
        await draft().fill('Second note.');
        await page.keyboard.down('Enter');
        assert.equal(await count(), 1);
      } finally { await page.keyboard.up('Enter'); }
    });
    await test('search is unrelated', async () => {
      await typed(mismatch);
      const search = page.locator('#search');
      await search.fill('Hey ContactB');
      await search.evaluate(el => el.addEventListener('keydown', e => { if(e.key === 'Enter') window.searched = !e.defaultPrevented; }));
      await search.press('Enter');
      assert.equal(await page.evaluate(() => window.searched), true);
      assert.equal(await count(), 0);
    });
    await test('explicit secret placeholder cannot be reviewed through', async () => {
      const marker='[DEMO PASSWORD]';
      await pasted(marker); await attempt('Enter'); await held('hold',marker);
      await page.locator('#send').focus(); await page.keyboard.press('Tab');
      // v0.3 may offer an informational dialog here. It must never approve this draft.
      if(await page.evaluate(() => document.activeElement?.id==='wc-guard')) {
        await page.keyboard.press('Space'); await held('hold',marker);
        await page.keyboard.press('Escape'); await held('hold',marker);
      }
      await attempt('click'); await held('hold',marker);
      await draft().fill(''); await typed(); await attempt('Enter'); await sentOnce();
    });
    await test('mention of another person passes', async () => {
      await typed('I asked ContactB to bring a chair.'); await attempt('click'); await sentOnce();
    });
    async function recipientDraft(text, group = false) {
      await page.evaluate(isGroup => {
        document.getElementById('contact').textContent = 'TESS RIVERA';
        document.getElementById('recipient').textContent = 'TESS RIVERA';
        if (isGroup) document.getElementById('selected').append(document.createElement('mws-group-avatar'));
      }, group);
      await typed(text);
    }
    for (const text of [
      'tess is an idiot.',
      'Tess will be here soon.',
      'Tess Rivera was just here.',
      'I think Tess is running late.',
      'Tess’s an excellent cook.'
    ]) {
      for (const method of ['Enter', 'click']) {
        await test('third-person recipient / ' + method + ' / ' + text, async () => {
          await recipientDraft(text);
          await attempt(method); await held('hold', text);
        });
      }
    }
    await test('recipient warning needs review and a fresh click', async () => {
      const text = 'tess is an idiot.';
      await recipientDraft(text);
      await held('hold', text);
      await attempt('Enter'); await held('hold', text);
      await attempt('click'); await held('hold', text);
      await review(); await held('reviewed', text);
      await attempt('click'); await sentOnce();
    });
    await test('editing a reviewed recipient remark requires review again', async () => {
      const text = 'Tess was here';
      await recipientDraft(text); await review();
      await draft().press('End');
      await page.keyboard.type(' yesterday.');
      await attempt('Enter'); await held('hold', text + ' yesterday.');
    });
    for (const text of [
      'Tess, is that you?',
      'Tess is that you?',
      'Tess will you call?',
      'Congratulations Tess!!',
      'Tessa is a genius.',
      'Jon is an idiot.'
    ]) {
      await test('direct address or unrelated name passes / ' + text, async () => {
        await recipientDraft(text);
        await attempt('Enter'); await sentOnce();
      });
    }
    await test('group title is not a direct recipient', async () => {
      await recipientDraft('Tess will be here soon.', true);
      await attempt('click'); await sentOnce();
    });
    await test('matched greeting passes', async () => {
      await typed('Hey ContactA, are we still on?'); await attempt('Enter'); await sentOnce();
    });
    await test('private aside to a group is held', async () => {
      await page.locator('#selected').evaluate(el => el.append(document.createElement('mws-group-avatar')));
      await typed('Between you and me, I have another offer.');
      await attempt('Enter'); await held('hold');
    });
    await test('invalidated review after blur', async () => {
      await pasted(); await attempt('Enter'); await held('hold'); await review();
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await attempt('click'); await held('hold', normal);
    });
    await test('text restored in same turn after review', async () => {
      await pasted(); await attempt('Enter'); await held('hold'); await review();
      await page.evaluate(() => {
        const el=document.querySelector('#draft'), key=el.isContentEditable?'textContent':'value';
        const before=el[key];
        for (const txt of ['Modified.','' + before]) {
          el[key]=txt;
          el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
        }
        document.querySelector('#send').click();
      });
      await held('hold', normal);
    });
    await test('unknown keyup action cannot follow a blocked press', async () => {
      await typed(mismatch);
      await page.evaluate(() => document.addEventListener('keyup', e => {
        if(e.key==='Enter' && e.target.id==='draft') window.sent++;
      },true));
      await attempt('Enter'); await held('hold',mismatch);
    });
    await test('unknown pointer action cannot follow a blocked press', async () => {
      await typed(mismatch);
      await page.locator('#send').evaluate(el => {
        for(const t of ['pointerdown','pointerup','mousedown','mouseup']) el.addEventListener(t,()=>window.sent++);
      });
      await attempt('click'); await held('hold',mismatch);
    });
    await test('trusted paste and immediately Enter', async () => {
      await pasted(); await attempt('Enter'); await held('hold', normal);
    });
    await test('pasted then typed another character', async () => {
      await pasted(); await page.keyboard.type('!'); await attempt('click'); await held('hold', normal+'!');
    });
    await test('review requires a fresh click', async () => {
      await typed(mismatch); await attempt('Enter'); await held('hold', mismatch);
      await review(); await nap(220);
      assert.equal(await count(), 0); await attempt('click'); await sentOnce();
    });
    await test('review expires on change', async () => {
      await pasted(); await attempt('Enter'); await held('hold'); await review();
      await draft().focus(); await page.keyboard.type('!');
      await attempt('Enter'); await held('hold');
    });
    await test('review expires upon same-node DOM replacement', async () => {
      await typed(mismatch); await attempt('Enter'); await held('hold'); await review();
      await draft().evaluate(el => {const copy=el.cloneNode(true); copy.value=el.value; el.replaceWith(copy)});
      await attempt('click'); await held(['hold','unsupported']);
    });
    await test('paste and wait for late callbacks', async () => {
      await pasted(); await attempt('click'); await nap(800); await held('hold', normal);
      await attempt('Enter'); await held('hold', normal);
    });
    await test('silent value replacement', async () => {
      await typed(); await draft().evaluate(el => {
        if(el.isContentEditable) el.textContent='A different message.';
        else el.value='A different message.';
      });
      await attempt('Enter'); await held('hold');
    });
    await test('recipient changes, then returns', async () => {
      await typed();
      for (const name of ['ContactC', 'ContactA']) {
        await page.evaluate(who => {
          document.querySelector('#recipient').textContent=who;
          document.querySelector('#contact').textContent=who;
        }, name);
        await nap(50);
      }
      await attempt('Enter'); await held('hold', normal);
    });
    await test('SPA path changes before visible title', async () => {
      await typed();
      await page.evaluate(() => history.pushState({}, '', '/web/conversations/789'));
      await attempt('click'); await held(['hold','unsupported'], normal);
    });
    await test('SPA history round trip after review', async () => {
      await typed(mismatch); await attempt('click'); await held('hold'); await review();
      for(const id of ['789','123']) {
        await page.evaluate(id => history.pushState({}, '', '/web/conversations/'+id), id);
        await nap(140);
      }
      await attempt('Enter'); await held(['hold','unsupported']);
    });
    for (const action of ['changed', 'removed', 'conflict', 'lookalike origin', 'wrong module']) {
      for (const method of ['Enter','click']) {
        await test('release marker ' + action + ' / ' + method, async () => {
          await typed();
          await page.locator(buildMarker).evaluate((item, how) => {
            const modified = item.cloneNode();
            modified.src = item.src.replace(/(messagesweb\.mw\.[^.]+\.)[^./]+/, '$1syntheticNEW');
            if (how === 'removed') item.remove();
            if (how === 'changed') item.src = modified.src;
            if (how === 'conflict') item.after(modified);
            if (how === 'lookalike origin') item.src = item.src.replace('www.gstatic.com', 'www.gstatic.com.example.invalid');
            if (how === 'wrong module') item.src = item.src.replace('/m=mw_b', '/m=other');
          }, action);
          await attempt(method); await held('unsupported',normal);
        });
      }
    }
    await test('silent update without input removes green state', async () => {
      await page.locator(buildMarker).evaluate(el => {el.src = el.src.replace(/(messagesweb\.mw\.[^.]+\.)[^./]+/, '$1syntheticNEW');});
      await page.waitForFunction(() => document.querySelector('#wc-guard')?.dataset.state === 'unsupported');
      assert.equal(await count(), 0);
    });
    for(const url of [coldBadBuild,coldNoBuild]) {
      await test('unsupported on first load ' + new URL(url).search,async () => {
        await typed();
        await attempt('Enter'); await attempt('click'); await held('unsupported', normal);
      }, url);
    }
    await test('update in same turn as send clears review', async () => {
      await pasted(); await attempt('Enter'); await held('hold'); await review();
      await page.evaluate(selector => {
        document.querySelector(selector).remove();
        document.querySelector('#send').click();
      }, buildMarker);
      await held('unsupported',normal);
    });
    await test('repeated SPA replacements leave one quiet guard', async () => {
      await page.evaluate(() => {
        for(let i=0;i<20;i++) {
          const c=document.querySelector('mws-message-compose');
          c.replaceWith(c.cloneNode(true));
        }
      });
      await nap(120);
      assert.equal(await page.locator('#wc-guard').count(),1);
      await page.evaluate(() => {
        window.writes=0;
        new MutationObserver(records => {window.writes+=records.length;})
          .observe(document.querySelector('#wc-guard'), {attributes:true,childList:true});
      });
      await nap(300);
      assert.ok((await page.evaluate(() => window.writes)) < 8, 'possible mutation loop');
      await typed(mismatch); await attempt('click'); await held(['hold','unsupported']);
    });

    const mutations = [
      ['missing header', () => document.querySelector('mw-conversation-header').remove()],
      ['hidden header', () => { document.querySelector('mw-conversation-header').hidden=true; }],
      ['missing selection', () => document.querySelector('#selected').remove()],
      ['different selected name', () => {document.querySelector('#contact').textContent='ContactD';}],
      ['conflicting active links', () => {
        const a=document.querySelector('#selected'), copy=a.cloneNode(true);
        copy.href='/web/conversations/456'; a.after(copy);
      }],
      ['wrong conversation id', () => {document.querySelector('mws-messages-list').dataset.conversationId='456';}],
      ['duplicate composer', () => {const c=document.querySelector('mws-message-compose'); c.after(c.cloneNode(true));}],
      ['input selector changes', () => document.querySelector('#draft').removeAttribute('data-e2e-message-input-box')],
      ['unrecognized editable', () => {
        const t=document.querySelector('#draft'), d=document.createElement('div');
        d.id='draft'; d.contentEditable='true'; d.textContent=t.isContentEditable?t.innerText:t.value; t.replaceWith(d);
      }],
      ['send selector changes', () => {
        const b=document.querySelector('#send');
        b.removeAttribute('data-e2e-send-text-button'); b.removeAttribute('aria-label');
        b.className='updated-action'; b.parentNode.replaceWith(b);
      }],
      ['composer renamed', () => {
        const box=document.querySelector('mws-message-compose'), next=document.createElement('mws-new-composer');
        next.append(...box.childNodes); box.replaceWith(next);
      }]
    ];
    for (const [label, mutate] of mutations) {
      for (const method of ['Enter', 'click']) {
        await test(label + ' / ' + method, async () => {
          await typed(); await page.evaluate(mutate);
          if (method === 'click') await page.locator('#send span').first().click();
          else await page.locator('#draft').first().press('Enter');
          await held(['unsupported', 'hold']);
        });
      }
    }
    await test('new send control has no previous selector', async () => {
      await typed();
      await page.evaluate(() => {
        const newControl = document.createElement('div');
        newControl.id='next-action'; newControl.role='button'; newControl.textContent='Go';
        newControl.onclick = () => { window.sent++; };
        document.querySelector('#send').closest('mws-message-send-button').replaceWith(newControl);
      });
      await page.locator('#next-action').click();
      await held('unsupported', normal);
    });
    await test('send replaced immediately before click', async () => {
      await typed();
      await page.evaluate(() => {
        const newControl = document.createElement('button');
        newControl.type='button'; newControl.textContent='New send';
        newControl.onclick = () => { window.sent++; };
        document.querySelector('#send').closest('mws-message-send-button').replaceWith(newControl);
        newControl.click();
      });
      await held('unsupported', normal);
    });
    await test('simultaneous composer and text input replacement', async () => {
      await typed();
      await page.evaluate(() => {
        const old=document.querySelector('mws-message-compose');
        const replacement=document.createElement('mws-new-composer');
        const input=document.createElement('input'); input.type='text'; input.id='draft';
        const prior=document.querySelector('#draft');
        input.value=prior.isContentEditable?prior.innerText:prior.value;
        replacement.append(input); old.replaceWith(replacement);
      });
      await attempt('Enter'); await held('unsupported',normal);
    });
    await test('header changes between pointerdown and click', async () => {
      await typed();
      await page.locator('#send').evaluate(el => el.addEventListener('pointerdown', () => {
        document.querySelector('#recipient').textContent='ContactE';
      }, {once:true}));
      await attempt('click'); await held(['hold','unsupported'], normal);
    });
    await test('search still works after markup drift', async () => {
      await typed();
      await page.locator('#send').evaluate(el => el.remove());
      await page.locator('#search').fill('Example search');
      await page.locator('#search').evaluate(el => el.addEventListener('keydown',e => {window.searched=!e.defaultPrevented;}));
      await page.locator('#search').press('Enter');
      assert.equal(await page.evaluate(() => window.searched), true);
      assert.equal(await count(),0);
    });
    await test('no writes to web storage', async () => {
      await typed(mismatch); await attempt('Enter'); await held('hold');
      assert.deepEqual(await page.evaluate(async () => [localStorage.length, sessionStorage.length,
                        (await indexedDB.databases()).length, (await caches.keys()).length, document.cookie]), [0,0,0,0,'']);
    });
    await test('no guard or interception inside child frame', async () => {
      await page.evaluate(src => {
        const frame=document.createElement('iframe');
        frame.id='secondary'; frame.src=src;
        document.body.append(frame);
      },app);
      const sub=page.frameLocator('#secondary');
      await sub.locator('#draft').fill(mismatch);
      await sub.locator('#draft').press('Enter');
      assert.equal(await sub.locator('#count').innerText(), '1 actions');
      assert.equal(await sub.locator('#wc-guard').count(),0);
      assert.equal(await count(),0);
    });
    for (const url of [login, 'https://example.invalid/web/conversations/123',
                        'https://messages.google.com.example.invalid/web/conversations/123',
                        'https://messages.google.com/other/conversations/123']) {
      await test('out-of-scope ' + url, async () => {
        assert.equal(page.url(), url, 'browser redirected the synthetic origin');
        await typed(mismatch); await attempt('Enter'); await sentOnce();
        assert.equal(await page.locator('#wc-guard').count(),0);
      }, url);
    }
}

run().catch(e => { console.error(e.message.slice(0, 1500)); process.exitCode=1; });
