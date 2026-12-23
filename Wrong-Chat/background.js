'use strict';
// No page bridge. One bounded native request at a time, with no queue of old drafts.
let busy=false;
// All update reads come from this unpacked extension. A complete, newer marker
// is the deploy step. Do not poll the network or run the model for updates.
const runtime = chrome.runtime;
const running = runtime.getManifest();
const origin = 'https://messages.google.com';
const messages = origin + '/web/*';
const files = ['background.js', 'guard.js', 'manifest.json'];
let probing = false;

function fromMessages(sender) {
  return sender.tab && sender.id===runtime.id && sender.frameId===0 && sender.documentId &&
    sender.origin===origin && sender.url?.startsWith(origin+'/web/');
}

async function onlyConversation() {
  if (!await chrome.permissions.contains({origins:[origin+'/*']})) return null;
  const tabs = await chrome.tabs.query({url:messages});
  const tab = tabs[0];
  if (tabs.length!==1 || tab.discarded || tab.pendingUrl || tab.status!=='complete' ||
      !tab.url?.startsWith(origin+'/web/conversations/')) return null;
  return tab;
}

function newer(version) {
  if (typeof version!=='string' || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(version)) return false;
  const next = version.split('.').map(Number);
  const current = running.version.split('.').map(Number);
  if (next.some(n=>n>65535)) return false;
  const i = next.findIndex((n,i)=>n!==current[i]);
  return i>=0 && next[i]>current[i];
}

async function localFile(file) {
  const r = await fetch(runtime.getURL(file), {cache:'no-store',redirect:'error'});
  if (!r.ok) throw Error('Missing local update file');
  return r.arrayBuffer();
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value!=='object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
}
async function nextBuild() {
  const decode = bytes=>JSON.parse(new TextDecoder().decode(bytes));
  const release = decode(await localFile('release.json'));
  if (!newer(release.version) || Object.keys(release.files).sort().join()!==files.join()) return null;
  for (const file of files) {
    const bytes = await localFile(file);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    if (Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')!==release.files[file]) return null;
    if (file==='manifest.json') {
      const next = decode(bytes);
      // Never auto-apply new permissions, scripts, origins or manifest settings.
      if (next.version!==release.version ||
          JSON.stringify(canonical(next))!==JSON.stringify(canonical({...running,version:release.version}))) return null;
    }
  }
  return release.version;
}

// One short-lived handoff across the extension restart. No URL, name or draft.
// The next worker reads and deletes it in the same extension-origin transaction.
async function handoff(record) {
  const db = await new Promise((resolve,reject)=>{
    const open = indexedDB.open('wrong-chat-update',1);
    open.onupgradeneeded = ()=>open.result.createObjectStore('handoff');
    open.onsuccess = ()=>resolve(open.result);
    open.onerror = ()=>reject(open.error);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx = db.transaction('handoff','readwrite');
      const store = tx.objectStore('handoff');
      const op = record ? store.put(record,'next') : store.get('next');
      if (!record) store.delete('next');
      tx.oncomplete = ()=>resolve(op.result);
      tx.onabort = ()=>reject(tx.error);
    });
  } finally {db.close();}
}

async function checkUpgrade(sender) {
  if (probing || busy) return;
  probing=true;
  try {
    const to = await nextBuild();
    if (!to) return;
    const tab = await onlyConversation();
    if (!tab || tab.id!==sender.tab.id) return;
    const documentId=sender.documentId;
    await handoff({to,from:running.version,tabId:tab.id,documentId,expires:Date.now()+30000});
    try {
      const ok = await chrome.tabs.sendMessage(tab.id,{type:'wc:preflight',url:tab.url},{documentId});
      if (ok===true && !busy) {
        runtime.reload();
        return;
      }
    } catch { /* The document disappeared or changed. */ }
    await handoff(null);
  } finally {probing=false;}
}

async function resumeUpgrade(previous) {
  const record = await handoff(null);
  const legacy = !record && ['0.2.0','0.3.0'].includes(previous);
  if (!legacy && (!record || record.to!==running.version || record.from!==previous ||
      record.expires<Date.now())) return;
  const tab = await onlyConversation();
  if (!tab || (!legacy && tab.id!==record.tabId)) return;
  const target = legacy ? {tabId:tab.id,frameIds:[0]} :
    {tabId:tab.id,documentIds:[record.documentId]};
  // Bind to the exact old document. The isolated flag is never read from the page.
  const [check]=await chrome.scripting.executeScript({target,world:'ISOLATED',
    args:[tab.url,previous,legacy],func:(url,from,legacy)=>{
      const old=document.querySelectorAll('#wc-guard');
      if (location.href!==url || window!==window.top || old.length!==1 ||
          globalThis.__wcRunning || (legacy ? old[0].hasAttribute('data-version') :
          old[0].dataset.version!==from)) return false;
      globalThis.__wcResume={url,old:old[0]};
      return true;
    }});
  if (!check?.result || !check.documentId) return;
  await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[check.documentId]},
    world:'ISOLATED',files:['guard.js']});
}

runtime.onInstalled.addListener(info=>{
  if (info.reason==='update') resumeUpgrade(info.previousVersion).catch(()=>{});
});

chrome.runtime.onMessage.addListener((job, sender, reply)=>{
  const unavailable=()=>reply({verdict:'unavailable'});
  if(!fromMessages(sender)) {unavailable();return false;}
  if(job?.type==='wc:ready' && job.version===running.version){
    reply({version:running.version});return false;
  }
  if(job?.type==='wc:poll' && job.version===running.version){
    checkUpgrade(sender).catch(()=>{}).finally(()=>reply(null));
    return true;
  }
  if(job?.type==='wc:refresh' && job.version===running.version){
    onlyConversation().then(tab=>reply(tab?.id===sender.tab.id && tab.url===job.url && !busy),
      ()=>reply(false));
    return true;
  }
  if(busy ||
     !job || Object.keys(job).sort().join(',')!=='kind,recipient,text' ||
     !['direct','group'].includes(job.kind) || job.recipient!==job.kind || typeof job.text!=='string' ||
     (job.kind==='direct' && !/\bAlex\b/.test(job.text)) ||
     !job.text.trim() || job.text.length>320 ||
     /\b(?:password|passphrase|passcode|api[ _-]?key|access[ _-]?token|secret|otp)\s*[:=]\s*\S|\b(?:sk-|ghp_|AKIA)[A-Za-z0-9_-]{12,}|\[DEMO PASSWORD\]/i.test(job.text.normalize('NFKC'))){
    unavailable();return false;
  }
  busy=true;
  let ended=false;
  const finish=result=>{
    if(ended)return;
    busy=false;ended=true;clearTimeout(limit);
    if(result && Object.keys(result).length===1 && ['clear','warn'].includes(result.verdict))reply({verdict:result.verdict});
    else unavailable();
  };
  const limit=setTimeout(()=>finish(null),4000);
  try {
    chrome.runtime.sendNativeMessage('io.github.rpembry.wrong_chat',job,result=>finish(chrome.runtime.lastError?null:result));
  } catch {finish(null);}
  return true;
});
