'use strict';

// This module runs exclusively inside run.sh's networkless tmpfs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const workerText = fs.readFileSync('/extension/background.js','utf8');
const hostId = workerText.match(/\bsendNativeMessage\(\s*['"]([a-z0-9_]+(?:\.[a-z0-9_]+)+)['"]/);
assert.ok(hostId,'Expected a native messaging host name in background.js');
const name = hostId[1];
const manifestPath = '/tmp/profile/NativeMessagingHosts/' + name + '.json';
let origin;
const normal = 'Can this stay off the record?';
const changed = normal + ' Really?';
const phrase = 'Bring the tent to the game tonight.';
const group = (text=normal) => ({kind:'group',recipient:'group',text});
const direct = text => ({kind:'direct',recipient:'direct',text});
const photo = 'Did you see the photo Tess Rivera posted?';
const maskedPhoto = 'Did you see the photo Alex posted?';
const gate = 'That was Tess at the gate.';
const maskedGate = 'That was Alex at the gate.';

function plan(mode,expect=group(),delay=0,label=mode) {
  fs.writeFileSync('/tmp/qa-next',JSON.stringify({origin,mode,expect,delay,label}));
  fs.renameSync('/tmp/qa-next','/tmp/qa-plan');
}
function calls() {
  return fs.existsSync('/tmp/qa-events') ?
      fs.readFileSync('/tmp/qa-events','utf8').split('\n').filter(Boolean) : [];
}
async function setup(context) {
  assert.equal(process.env.HOME,'/tmp');
  assert.ok(fs.existsSync('/qa.cjs'));
  const worker = context.serviceWorkers().find(w=>w.url().endsWith('/background.js')) ||
      await context.waitForEvent('serviceworker',{timeout:3500});
  const match=worker.url().match(/^chrome-extension:\/\/([a-p]{32})\/background\.js$/);
  assert.ok(match,'unexpected worker URL');
  origin='chrome-extension://'+match[1]+'/';
  fs.mkdirSync('/tmp/profile/NativeMessagingHosts',{recursive:true});
  fs.copyFileSync('/fake_host.py','/tmp/qa-host');
  fs.chmodSync('/tmp/qa-host',0o700);
  plan('unavailable',null);
  fs.writeFileSync(manifestPath,JSON.stringify({
    name,description:'Synthetic in-memory testing only',path:'/tmp/qa-host',
    type:'stdio',allowed_origins:[origin]
  }));
}

async function run({page,context,app,test,typed,pasted,held,sentOnce,review,attempt,
                    count,state,nap,draft,opened,textValue}) {
  const host=page.locator('#wc-guard');
  const status=()=>host.getAttribute('data-ai');
  const waitAI=async (value, timeout=2500) => {
    try {
      await page.waitForFunction(v => document.getElementById('wc-guard')?.dataset.ai===v,
                                value,{timeout});
    } catch {
      throw Error('expected ' + value + ', got ' + (await status()) + ', guard ' + (await state()));
    }
  };
  const toggle = async () => {
    await page.locator('#send').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.id),'wc-guard','toggle not reached');
    await page.keyboard.press('Space');
  };
  async function groupPage() {
    await page.evaluate(() => {
      document.querySelector('#selected').append(document.createElement('mws-group-avatar'));
      document.querySelector('#contact').textContent='Book club';
      document.querySelector('#recipient').textContent='Book club';
    });
    await nap(50);
  }
  const enable=async () => {
    assert.equal(await status(),'off','opt-in leaked across page loads');
    await groupPage();
    await toggle();
    await waitAI('idle');
    assert.equal(await count(),0);
  };
  async function directPage(optIn = true) {
    await page.evaluate(() => {
      document.getElementById('contact').textContent = 'Tess Rivera';
      document.getElementById('recipient').textContent = 'Tess Rivera';
    });
    assert.equal(await status(),'off','direct AI requires opt-in');
    if (optIn) {
      await toggle();
      await waitAI('idle');
    }
  }
  async function write(text) {
    await draft().focus();
    await page.keyboard.insertText(text);
  }
  async function unchanged(text=normal) {
    assert.equal(await count(),0,'unexpected send or replay');
    const actual=await textValue();
    // Chromium represents an empty contenteditable as a line break after Ctrl+A/Backspace.
    assert.equal(text ? actual : actual.trim(),text,'the draft should remain untouched');
  }
  function checkCalls(initial,...labels) {
    assert.deepEqual(calls().slice(initial),labels.flatMap(l=>['launch','request-'+l]),'wrong request count or payload');
  }
  async function waitReceived(initial,label) {
    for(let i=0;i<100;i++) {
      const events=calls().slice(initial);
      if(events.includes('request-'+label))return;
      if(events.some(e=>e.startsWith('unexpected-')))throw Error('native request shape or origin mismatch');
      await nap(15);
    }
    throw Error('native request never received; guard='+(await state())+', AI='+(await status()));
  }
  await test('native stdio framing in disposable profile', async () => {
    assert.deepEqual(calls(),[]);
    plan('clear');
    const worker = context.serviceWorkers().find(w=>w.url().endsWith('/background.js'));
    const response = await worker.evaluate(({name,request}) => chrome.runtime.sendNativeMessage(name,request),
                                           {name,request:group()});
    assert.deepEqual(response,{verdict:'clear'});
    assert.deepEqual(calls(),['launch','request-clear']);
  });
  await test('eligible text stays local to page by default',async () => {
    const initial=calls().length;
    await groupPage(); await write(normal); await nap(400);
    assert.equal(await status(),'off');
    checkCalls(initial);
    await attempt('Enter'); await sentOnce();
  });
  await test('toggle off prevents all native jobs',async () => {
    const initial=calls().length;
    await enable(); await toggle(); await waitAI('off');
    await write(normal); await nap(400);
    await attempt('click'); await sentOnce(); checkCalls(initial);
  });
  await test('opt-in stays in one document',async () => {
    await enable();
    const second=await context.newPage();
    try {
      await second.goto(app);
      await second.waitForSelector('#wc-guard[data-ai="off"]',{timeout:1800});
    } finally {
      await second.close();
      await page.bringToFront();
    }
    await opened(); await waitAI('off');
  });
  await test('valid native clear waits for explicit keypress',async () => {
    const initial=calls().length;
    plan('clear'); await enable(); await write(normal);
    await waitAI('clear'); await unchanged(); checkCalls(initial,'clear');
    await attempt('Enter'); await sentOnce();
    await nap(280); assert.equal(await count(),1); checkCalls(initial,'clear');
  });
  await test('group payload and warning require human review',async () => {
    const initial=calls().length;
    plan('warn',group(phrase));
    await enable(); await write(phrase);
    await waitAI('warn'); checkCalls(initial,'warn');
    await attempt('click'); await held('hold',phrase);
    await review(); await unchanged(phrase);
    await attempt('Enter'); await sentOnce();
  });
  await test('AI warn is held on Enter and pointer and reviewed once',async () => {
    const initial=calls().length;
    plan('warn'); await enable(); await write(normal);
    await waitAI('warn'); await attempt('Enter'); await held('hold',normal);
    await attempt('click'); await held('hold',normal);
    await review(); await nap(280); await unchanged();
    await attempt('click'); await sentOnce(); checkCalls(initial,'warn');
  });
  await test('edit revokes reviewed AI warning',async () => {
    const initial=calls().length;
    plan('warn'); await enable(); await write(normal); await waitAI('warn'); await review();
    plan('warn',group(changed),0,'again');
    await draft().press('End'); await write(' Really?');
    await waitReceived(initial,'again'); await waitAI('warn');
    await attempt('Enter'); await held('hold',changed); checkCalls(initial,'warn','again');
  });
  for(const method of ['Enter','click']) {
    await test('pending '+method+' cannot dispatch a late clear',async () => {
      const initial=calls().length;
      plan('clear',group(),450); await enable(); await write(normal);
      await waitReceived(initial,'clear'); await waitAI('checking');
      await attempt(method); await unchanged();
      await waitAI('clear'); await nap(220); await unchanged();
      await attempt(method); await sentOnce(); checkCalls(initial,'clear');
    });
  }
  await test('immediate press inside debounce cannot outrun a warning',async () => {
    const initial=calls().length;
    plan('warn',group(),180); await enable(); await write(normal);
    await attempt('Enter'); await unchanged();
    await waitAI('warn'); await held('hold',normal); checkCalls(initial,'warn');
  });
  await test('rapid typed suffix coalesces into a single exact request',async () => {
    const initial=calls().length;
    plan('clear',group(changed)); await enable(); await write(normal); await write(' Really?');
    await waitAI('clear'); await nap(250);
    await unchanged(changed); checkCalls(initial,'clear');
  });
  for (const [label,text,method] of [
    ['pasted',normal,'paste'],['secret marker','[DEMO PASSWORD] ContactA','type'],
    ['wrong greeting','Hey ContactB, ContactA asked us to call.','type'],
    ['private aside','Just between you and me, please keep quiet.','type'],
    ['direct conversation',phrase,'direct'],['matched direct greeting','Hey ContactA, can you call me?','direct']
  ]) {
    await test(label+' excluded from native messaging',async () => {
      const initial=calls().length;
      plan('warn',null); await enable();
      if(method==='direct'){
        await page.evaluate(() => {
          document.querySelector('mws-group-avatar').remove();
          document.querySelector('#contact').textContent='ContactA';
          document.querySelector('#recipient').textContent='ContactA';
        });
        await nap(70);
      }
      if(method==='paste') await pasted(text); else await write(text);
      await nap(380); checkCalls(initial); await unchanged(text);
      if(method!=='direct') {
        await attempt('Enter'); await held('hold',text);
        checkCalls(initial);
      }else{
        await attempt('Enter'); await sentOnce(); checkCalls(initial);
      }
    });
  }
  await test('direct AI masks the full name and holds Enter until review and a fresh click',async () => {
    const initial=calls().length;
    plan('warn',direct(maskedPhoto),600);
    await directPage(); await write(photo);
    await waitReceived(initial,'warn'); await waitAI('checking');
    await attempt('Enter'); await held('hold',photo);
    await waitAI('warn'); await unchanged(photo);
    await attempt('click'); await held('hold',photo);
    await review(); await held('reviewed',photo);
    await attempt('click'); await sentOnce(); checkCalls(initial,'warn');
  });
  await test('direct AI masks the first name and a late clear cannot replay a click',async () => {
    const initial=calls().length;
    plan('clear',direct(maskedGate),600);
    await directPage(); await write(gate);
    await waitReceived(initial,'clear'); await waitAI('checking');
    await attempt('click'); await held('hold',gate);
    await waitAI('clear'); await nap(180); await unchanged(gate);
    await attempt('Enter'); await sentOnce(); checkCalls(initial,'clear');
  });
  await test('stale direct clear cannot authorize edited text',async () => {
    const initial=calls().length, suffix=' Take another look.';
    plan('clear',direct(maskedGate),650);
    await directPage(); await write(gate); await waitReceived(initial,'clear');
    plan('warn',direct(maskedGate+suffix),300);
    await write(suffix);
    await waitReceived(initial,'warn'); await waitAI('checking');
    await attempt('Enter'); await held('hold',gate+suffix);
    await waitAI('warn'); await attempt('click'); await held('hold',gate+suffix);
    checkCalls(initial,'clear','warn');
  });
  await test('unavailable direct check requires review before a fresh attempt',async () => {
    const initial=calls().length;
    plan('unavailable',direct(maskedPhoto));
    await directPage(); await write(photo);
    await waitAI('unavailable'); checkCalls(initial,'unavailable');
    await attempt('Enter'); await held('hold',photo);
    await attempt('click'); await held('hold',photo);
    await review(); await held('reviewed',photo);
    await attempt('Enter'); await sentOnce(); checkCalls(initial,'unavailable');
  });
  for (const [label,text,mode] of [
    ['no consent',photo,'off'],
    ['greeting','Hey Tess, will you call?','pass'],
    ['thanks','Thanks for everything, Tess!','pass'],
    ['direct address','Tess, is that you?','pass'],
    ['unpunctuated address','Tess is that you?','pass'],
    ['unrelated name','That was Jon at the gate.','pass'],
    ['paste',photo,'paste'],
    ['secret','Did you see the photo Tess posted? [DEMO PASSWORD]','hold'],
    ['recipient rule','tess is an idiot','hold']
  ]) {
    await test('direct '+label+' stays out of native messaging',async () => {
      const initial=calls().length;
      plan('warn',null);
      await directPage(mode!=='off');
      if(mode==='paste') await pasted(text); else await write(text);
      await nap(380); checkCalls(initial); await unchanged(text);
      if(mode==='off') assert.equal(await status(),'off');
      if(mode==='hold'||mode==='paste') {
        await attempt('Enter'); await held('hold',text);
        await attempt('click'); await held('hold',text);
      } else {
        await attempt('Enter'); await sentOnce();
      }
      checkCalls(initial);
    });
  }
  for(const oldResult of ['clear','warn']) {
    await test('stale '+oldResult+' cannot authorize a new draft while busy',async () => {
      const initial=calls().length;
      plan(oldResult,group(),700,'old'); await enable(); await write(normal);
      await waitReceived(initial,'old');
      plan('unavailable',group(changed),10,'new');
      await write(' Really?'); await nap(220);
      checkCalls(initial,'old'); // no parallel dispatch while the first native job runs
      await waitReceived(initial,'new'); await waitAI('unavailable'); await nap(260);
      assert.equal(await status(),'unavailable');
      await unchanged(changed); checkCalls(initial,'old','new');
      await attempt('Enter');
      await unchanged(changed);
    });
  }
  await test('late response after navigation cannot authorize a different chat',async () => {
    const initial=calls().length;
    plan('clear',group(),450); await enable(); await write(normal); await waitReceived(initial,'clear');
    await page.evaluate(() => {
      history.pushState({},'', '/web/conversations/999');
      document.querySelector('#selected').href=location.pathname;
      document.querySelector('#contact').textContent='ContactF';
      document.querySelector('#recipient').textContent='ContactF';
      document.querySelector('mws-messages-list').dataset.conversationId='999';
    });
    await nap(600); assert.notEqual(await status(),'clear');
    await attempt('click'); await held(['hold','unsupported'],normal); checkCalls(initial,'clear');
  });
  await test('late response after update cannot override unsupported',async () => {
    const initial=calls().length;
    plan('clear',group(),450); await enable(); await write(normal); await waitReceived(initial,'clear');
    await page.locator('script[type="application/json"][src]').evaluate(el => el.remove());
    await nap(600); await attempt('Enter'); await held('unsupported',normal);
    checkCalls(initial,'clear');
  });
  await test('late result on empty draft is discarded',async () => {
    const initial=calls().length;
    plan('warn',group(),450); await enable(); await write(normal); await waitReceived(initial,'warn');
    await draft().fill(''); await nap(650); await unchanged('');
    assert.notEqual(await status(),'warn'); checkCalls(initial,'warn');
  });
  for (const mode of ['unavailable','crash','bad-json','not-a-verdict','missing-host']) {
    await test('native failure '+mode+' cannot release a send',async () => {
      const initial=calls().length;
      plan(mode);
      if(mode==='missing-host')fs.renameSync(manifestPath,'/tmp/offline-host');
      try {
        await enable(); await write(normal); await waitAI('unavailable',5300);
        await attempt('Enter'); await attempt('click'); await unchanged();
        if(mode==='missing-host')checkCalls(initial); else checkCalls(initial,mode);
      } finally {
        if(mode==='missing-host')fs.renameSync('/tmp/offline-host',manifestPath);
      }
    });
  }
  await test('timeout discards a late clear without replay',async () => {
    const initial=calls().length;
    plan('clear',group(),4500); await enable(); await write(normal);
    await waitReceived(initial,'clear'); await attempt('Enter'); await unchanged();
    await waitAI('unavailable',4300);
    await nap(850); assert.equal(await status(),'unavailable');
    await attempt('click'); await unchanged(); checkCalls(initial,'clear');
  });
}

module.exports = {run, setup, calls};
