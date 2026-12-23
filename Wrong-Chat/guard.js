/* Wrong Chat. Runs only in the top-level Messages document.
   Eligible model checks use the local native helper with user consent. */
(() => {
  'use strict';
  if (window !== window.top || location.origin !== 'https://messages.google.com') return;
  // The public build requires explicit opt-in. A personal build can use
  // a standing local preference. The toolbar can pause it for this document.
  const LOCAL_AI_DEFAULT=false;
  const RELEASE = 'messagesweb.mw.en.Qw4RPmFh4hQ.O';
  const ROOT = 'mws-message-compose';
  const FIELD = 'textarea[data-e2e-message-input-box],mws-autosize-textarea [contenteditable="true"][data-e2e-message-input-box][role="textbox"]';
  const EDIT = 'textarea,[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"],input:not([type]),input[type=text],input[type=tel],input[type=email],input[type=url]';
  const SEND = 'mws-message-send-button button.send-button[data-e2e-send-text-button]';
  const ACTION = 'button,[role="button"],input[type=submit],[data-e2e-send-text-button],mws-message-send-button,mw-message-send-button';
  const HEAD = 'mw-conversation-header [data-e2e-header-title] h2';
  const LINK = 'mws-conversation-list-item a[aria-selected="true"][data-e2e-conversation]';
  const NAME = '[data-e2e-conversation-name]';
  const NAV = 'mws-conversations-list,mws-conversation-list-item,[role="search"],input[type=search],[role=searchbox],mws-search-box';
  const notices = {
    build: 'Messages build changed or missing. Recheck this version before sending.',
    layout: 'The message controls changed. Do not send until the layout is checked.',
    audience: 'The selected chat, address and heading must agree. Check the conversation.',
    waiting: 'Send is unavailable for this draft. Wait for Messages to finish updating.',
    error: 'The local check stopped. Do not send until it is working again.'
  };
  const all = (p, s) => Array.from(p.querySelectorAll(s));
  function visible(e) {
    if (!e || !e.isConnected || e.closest('[hidden],[inert],[aria-hidden=true]')) return false;
    const rect = e.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && e.checkVisibility({opacityProperty:true,visibilityProperty:true});
  }
  function one(p, s) {
    const items = all(p,s).filter(visible);
    return items.length === 1 ? items[0] : null;
  }
  const title = e => (e?.innerText || '').normalize('NFC').replace(/\s+/g,' ').trim();
  const read = e => e instanceof HTMLTextAreaElement ? e.value : e.innerText;
  function supportedBuild() {
    const builds = new Set();
    let bootstrap=false;
    for (const s of document.querySelectorAll('script[src*="/_/messagesweb/_/js/"]')) {
      const u = new URL(s.src);
      if (u.origin !== 'https://www.gstatic.com') return false;
      const k = u.pathname.match(/^\/_\/messagesweb\/_\/js\/k=([^/]+)\//);
      if (!k) return false;
      builds.add(k[1]);
      if (u.pathname.split('/').includes('m=mw_b')) bootstrap=true;
    }
    return bootstrap && builds.size === 1 && builds.has(RELEASE);
  }
  function inspect() {
    const path = location.pathname;
    const id = path.match(/^\/web\/conversations\/([a-zA-Z0-9._~-]+)\/?$/)?.[1];
    const roots = all(document,ROOT);
    if (!roots.length && !path.startsWith('/web/conversations/')) return {off:true};
    if (!supportedBuild()) return {stop:'build'};
    if (!id || id === 'new') return {stop:'audience'};
    const box = roots.length === 1 && roots[0];
    const field = box && one(box,FIELD);
    const send = box && one(box,SEND);
    if (!field || !send || one(box, EDIT)!==field || field.matches(':disabled,[readonly],[aria-disabled=true]') ||
        one(box,'button[data-e2e-send-text-button]')!==send ||
        one(box,'mws-message-send-button button')!==send ||
        all(box,'button,[role=button],input[type=submit]').some(b=>visible(b) && b!==send &&
            !b.closest('mws-message-compose-picker-buttons'))) return {stop:'layout'};
    const link = one(document,LINK), header=one(document,HEAD);
    const label=link && one(link,NAME);
    const list = all(document,'mws-messages-list');
    if(!link || !header || !label || list.length!==1 ||
       (list[0].hasAttribute('data-conversation-id') && list[0].getAttribute('data-conversation-id')!==id) ||
       !link.hasAttribute('href') || link.origin!==location.origin || link.pathname!==path ||
       all(document,'mws-conversation-list-item a.selected').some(e=>e!==link && visible(e))) return {stop:'audience'};
    const who=title(header);
    if(!who || who.length>180 || who!==title(label)) return {stop:'audience'};
    const text=read(field);
    const blocked=send.matches(':disabled,[aria-disabled=true]') || send.closest('[inert]') ||
                  getComputedStyle(send).pointerEvents==='none';
    return {box,field,send,link,header,label,who,path,text,blocked,list:list[0],
            group:!!link.querySelector('mws-group-avatar')};
  }

  // Keep all update work off the input path. The release poll carries no text.
  const POLL_MS=10000;
  const QUIET_MS=2000;
  const runtime=chrome.runtime;
  const version=runtime.getManifest().version;
  const resume=globalThis.__wcResume;
  delete globalThis.__wcResume;
  if(globalThis.__wcRunning)return;
  globalThis.__wcRunning=true;
  let touched=performance.now(), composing=false, pressing=false;
  const touch=e=>{
    touched=performance.now();
    if(e.type==='compositionstart')composing=true;
    if(e.type==='compositionend')composing=false;
    if(e.type==='pointerdown')pressing=true;
    if(e.type==='pointerup'||e.type==='pointercancel')pressing=false;
  };
  for(const type of ['input','beforeinput','compositionstart','compositionend','pointerdown',
    'pointerup','pointercancel','keydown','paste','drop','focusin','focusout','popstate']){
    window.addEventListener(type,touch,{capture:true,passive:true});
  }
  window.navigation?.addEventListener('navigate',touch);

  function emptyEditor(e) {
    if(e instanceof HTMLTextAreaElement)return e.value==='';
    return e.textContent==='' && Array.from(e.children).every(c=>c.tagName==='BR');
  }
  function safeToRefresh(badge) {
    if(document.readyState!=='complete'||composing||pressing||performance.now()-touched<QUIET_MS ||
       !badge.isConnected || badge.dataset.state!=='ready' || document.querySelectorAll('#wc-guard').length!==1 ||
       document.querySelector('dialog[open],[role=dialog]:not([aria-hidden=true]),[aria-modal=true]'))return false;
    const s=inspect();
    if(!s.field || !emptyEditor(s.field) || !s.send.matches(':disabled,[aria-disabled=true]') ||
       all(s.box,EDIT).length!==1 || document.activeElement===badge ||
       (document.hasFocus() && document.activeElement?.closest(EDIT+','+ROOT)))return false;
    if(s.box.querySelector('img,video,audio,canvas,[aria-busy=true],[aria-pressed=true],'+
      '[data-e2e-attachment],[data-e2e-reply],[data-e2e-edit-message],mws-attachment-preview,'+
      'mws-reply-preview,mws-message-quote,[aria-label*="Remove attachment" i]'))return false;
    if(all(document,'input[type=file]').some(e=>e.files?.length))return false;
    return !all(document,EDIT+',input[type=search],[role=searchbox]').some(e=>
      e!==s.field && visible(e) && (e.value || e.textContent));
  }

  // After Chrome has loaded the new extension, the old listeners may still be
  // present. This temporary instance only waits for a safe navigation. It
  // installs no second guard, and it never clears the editor or sends input.
  if(resume){
    let checking=false;
    const timer=setInterval(async()=>{
      if(checking)return;
      if(location.href!==resume.url || !resume.old.isConnected || !runtime.id){
        clearInterval(timer);return;
      }
      checking=true;
      try{
        if(!safeToRefresh(resume.old))return;
        const ok=await runtime.sendMessage({type:'wc:refresh',version,url:resume.url});
        if(ok!==true || location.href!==resume.url || !safeToRefresh(resume.old))return;
        clearInterval(timer);
        location.reload();
      }catch{ /* A missed check never authorizes a navigation. */ }
      finally{checking=false;}
    },750);
    window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});
    return;
  }

  const host=document.createElement('div');
  host.id='wc-guard';
  host.dataset.version=version;
  const shadow=host.attachShadow({mode:'closed'});
  shadow.innerHTML=`
    <style>
      :host{all:initial!important;display:grid!important;place-items:center!important;
        z-index:2147483647!important;pointer-events:none!important;position:var(--wc-pos,relative)!important;
        width:var(--wc-w,100%)!important;height:var(--wc-h,54px)!important;
        left:var(--wc-x,0px)!important;top:var(--wc-y,0px)!important}
      *{box-sizing:border-box}
      section,dialog{font:500 13px/1.3 system-ui,sans-serif;color:var(--ink);background:var(--bg);
        border:1px solid var(--line);border-radius:14px;color-scheme:light dark}
      section{--ink:#165745;--bg:#edf8f3;--line:#bcdace;
        display:flex;align-items:center;gap:9px;padding:4px 5px 4px 11px;max-width:100%;min-width:0}
      section[data-mode=hold]{--ink:#743f00;--bg:#fff3d7;--line:#e2bc7d}
      section[data-mode=unsupported]{--ink:#942c23;--bg:#ffecea;--line:#eab6b1}
      section[data-mode=reviewed]{--ink:#144576;--bg:#ebf4ff;--line:#adcbf0}
      @media(prefers-color-scheme:dark){
        section{--ink:#9de1c6;--bg:#1a332c;--line:#35564d}
        section[data-mode=hold]{--ink:#ffdaa2;--bg:#402f1b;--line:#806138}
        section[data-mode=unsupported]{--ink:#ffb8b1;--bg:#472724;--line:#82403e}
        section[data-mode=reviewed]{--ink:#a9d1fd;--bg:#1b314d;--line:#365877}
      }
      button{pointer-events:auto;display:flex;align-items:center;justify-content:center;gap:7px;
        flex:none;cursor:pointer;border-radius:10px;border:none;padding:0 10px;min-height:28px;
        background:color-mix(in srgb,currentColor 10%,transparent);color:inherit;
        font:620 12px/1.25 system-ui,sans-serif;white-space:nowrap}
      button:hover{background:color-mix(in srgb,currentColor 18%,transparent)}
      button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      #summary{background:none;padding:0;min-width:0;flex:1;text-align:left;font-size:13px}
      #summary svg{flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8}
      #summary span{min-width:0;overflow:hidden;text-overflow:ellipsis}
      #review,#approve{background:var(--ink);color:var(--bg)}
      dialog{pointer-events:auto;width:min(365px,92vw);padding:20px;box-shadow:0 14px 50px #0003}
      dialog::backdrop{background:#0005}
      p{white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.5;margin:10px 0 16px}
      footer{display:flex;gap:8px;flex-wrap:wrap}
      section[data-size=tiny]{padding:0;border-radius:10px}
      section[data-size=tiny] #summary{padding:0 4px}
      section[data-size=tiny] span{display:none}
      [hidden]{display:none!important}
    </style>
    <section>
      <button type="button" id="summary" aria-haspopup="dialog">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2 3.5 5v6q0 7 8.5 11 8.5-4 8.5-11V5z"/><path id="mark" d="m8 12 3 3 5-6"/></svg>
        <span role="status" aria-live="polite"></span>
      </button>
      <button type="button" id="review" hidden>I've checked this draft</button>
      <button type="button" id="toggle" aria-label="Local AI" aria-pressed="false"></button>
      <dialog aria-labelledby="caption">
        <strong id="caption"></strong><p id="why"></p>
        <footer><button type="button" id="close">Back</button>
        <button type="button" id="approve" hidden>I've checked this draft</button>
        <button type="button" id="switch" aria-label="Local AI"></button></footer>
      </dialog>
    </section>`;
  const part=id=>shadow.getElementById(id);
  const ui=shadow.querySelector('section'), status=shadow.querySelector('span'), panel=shadow.querySelector('dialog');
  const why=part('why'), review=part('review'), toggle=part('toggle'), summaryButton=part('summary');
  let last=null, pasted=false, changed=false, reviewed=null, pointer=null, reason='', hard=false;
  let pendingPaste=false, generation=0, shown='', frame=0, ticket=null, keyStopped=false;
  let enabled=LOCAL_AI_DEFAULT,active=null,job=null,ai=enabled?'idle':'off',expectedEnable=null;
  function dropJob(){
    clearTimeout(job?.timer);
    job=null;ai=enabled?'idle':'off';
  }
  function forget() { reviewed=null; generation++; dropJob(); }
  function revoke() {
    if(last?.text.trim())changed=true;
    expectedEnable=null;
    forget();
  }
  function identity(a,b) {
    return a && b && ['box','field','send','link','header','label','who','path','group','list'].every(k=>a[k]===b[k]);
  }
  function same(a,b) {return identity(a,b) && a.text===b.text;}
  // Pick an unoccupied stretch of the app toolbar. Never anchor to the last bubble.
  function position() {
    const bar=document.querySelector('mw-branded-header');
    let best=null;
    if(visible(bar)){
      const r=bar.getBoundingClientRect();
      if(r.top>=0 && r.height>=32 && r.height<=108 && r.bottom<=innerHeight){
        const items=all(bar,'button,a,img,input,[role=button],[role=search],mw-messages-logo,[tabindex="0"]')
          .filter(visible).map(e=>e.getBoundingClientRect()).sort((a,b)=>a.left-b.left);
        let start=Math.max(r.left,0)+5;
        for(const part of [...items,{left:Math.min(innerWidth,r.right)}]){
          const w=part.left-start-5;
          if(w>=30 && (!best || w>best.w))best={x:start,y:r.y,w,h:r.height};
          start=Math.max(start,part.right+5);
        }
      }
    }
    const {x,y,w,h}=best || {x:0,y:0,w:innerWidth,h:54};
    if(host.parentNode!==document.body){
      if(best)document.body.append(host);
      else document.body.prepend(host);
    }else if(!best && host!==document.body.firstChild)document.body.prepend(host);
    for(const [k,v] of Object.entries({x:x+'px',y:y+'px',w:w+'px',h:h+'px',pos:best?'fixed':'relative'})){
      if(host.style.getPropertyValue('--wc-'+k)!==v)host.style.setProperty('--wc-'+k,v);
    }
    return w;
  }
  let verifying=false, verified=false;
  async function verifyWorker(){
    if(verifying || verified || !runtime.id)return;
    verifying=true;
    try {
      const reply=await runtime.sendMessage({type:'wc:ready',version});
      if(reply?.version===version && runtime.id && host.isConnected &&
         host.dataset.state!=='unsupported'){
        verified=true;host.dataset.verified=version;refresh();
      }
    }catch{ /* Retry on an idle tick. */ }
    finally{verifying=false;}
  }
  function clearForUpdate(){
    return verified && !active && !job && !reviewed && !ticket && !pendingPaste &&
      !expectedEnable && !panel.open && safeToRefresh(host);
  }
  runtime.onMessage.addListener((message,sender,reply)=>{
    if(sender.id!==runtime.id || sender.tab || message?.type!=='wc:preflight')return;
    try{reply(message.url===location.href && clearForUpdate());}
    catch{reply(false);}
  });
  const poll=setInterval(async()=>{
    try {
      if(!runtime.id){clearInterval(poll);return;}
      if(!host.isConnected || host.dataset.state!=='ready')return;
      if(!verified)await verifyWorker();
      if(clearForUpdate())await runtime.sendMessage({type:'wc:poll',version});
    } catch { /* A worker restart or interrupted copy can wait for the next tick. */ }
  },POLL_MS);
  function updatePanel(mode,line,details='',canReview=false) {
    if(!document.body)return;
    const w=position();
    if(!verified && mode!=='unsupported')void verifyWorker();
    if(host.dataset.state!==mode)host.dataset.state=mode;
    if(host.dataset.ai!==ai)host.dataset.ai=ai;
    const size=w<105?'tiny':w<270?'small':w<475?'mid':'wide';
    const summary=JSON.stringify([mode,line,details,canReview,size,ai]);
    if(summary===shown)return;
    if(panel.open)panel.close();
    shown=summary;
    ui.dataset.mode=mode;ui.dataset.size=size;
    const isIssue=mode==='hold'||mode==='unsupported';
    const small=size==='tiny'||size==='small';
    part('mark').setAttribute('d',isIssue?'M12 7v6m0 2v2':'m8 12 3 3 5-6');
    const label={off:'Local AI off',idle:'Local AI on',checking:'Checking…',warn:'AI warning',
      clear:'AI checked',skipped:'Rules only',unavailable:'AI unavailable'}[ai];
    const short={ready:'Protected',reviewed:'Reviewed',unsupported:'Unavailable',hold:hard?'Secret':ai==='checking'?'Checking…':'Check draft'};
    status.textContent=small?short[mode]:line;
    summaryButton.title=[line,details,label,'Open Wrong Chat details'].filter(Boolean).join('\n');
    summaryButton.setAttribute('aria-label',summaryButton.title);
    part('caption').textContent=line;
    why.textContent=details || 'Rules check the draft and recipient. Local AI checks eligible group drafts and ambiguous mentions of the recipient in direct chats. For those mentions, it substitutes Alex for the matched name. Everything runs locally.';
    review.hidden=!canReview||size!=='wide';
    part('approve').hidden=!canReview;
    toggle.hidden=small || mode!=='ready';
    part('switch').hidden=mode!=='ready';
    for(const t of [toggle,part('switch')]){
      t.textContent=mode==='ready'&&ai==='skipped'?'AI on · Rules only':label;
      t.setAttribute('aria-pressed',String(enabled));
      t.title=enabled?'Pause local checks until reload':'Enable local checks for eligible direct and group drafts until reload';
    }
  }
  // No sentiment filter. Look for grammatical evidence that the writer is
  // talking about the addressee. Only ambiguous mentions go to the model.
  function recipientReference(who, draft) {
    const name = who.normalize('NFKC').replace(/’/g,"'").trim();
    const parts = name.split(/\s+/);
    const first = parts[0];
    const word = /^[\p{L}\p{M}]+(?:['-][\p{L}\p{M}]+)*$/u;
    if (!word.test(first) || first.length<2 || first.length>48) return null;
    // Only validated name components may enter this expression.
    const full = parts.length>1 && parts.length<=6 && parts.every(p=>word.test(p));
    const pattern = full ? '(?:'+parts.join('\\s+')+'|'+first+')' : first;
    const match = new RegExp("(?<![\\p{L}\\p{M}\\p{N}_'-])"+pattern+
      "(?![\\p{L}\\p{M}\\p{N}_-]|'(?!s\\b|ll\\b|d\\b))",'giu');
    const text = draft.normalize('NFKC').replace(/’/g,"'");
    let ambiguous=false;
    for(const m of text.matchAll(match)){
      const after=text.slice(m.index+m[0].length,m.index+m[0].length+80);
      const before=text.slice(Math.max(0,m.index-70),m.index);
      if(/^\s+(?:(?:is|was)\s+(?:that|this|it)\s+(?:you|your)\b|(?:can|could|will|would|did|do|should|have|are|were)\s+(?:you|we|i)\b)/i.test(after))continue;
      if(/^(?:'(?:s|ll|d)|\s+(?:is|was|has|had|will|would|can|could|should|might|won't|can't|isn't|wasn't|hasn't|hadn't|does|doesn't|said|says|asks|thinks|wants|needs|told|seems|looks|sounds))\b/i.test(after))
        return {about:true};
      if(/\b(?:tell|told|ask|asked|invite|invited|send|sent|meet|call|contact|reach|keep|put|about|with|for|from|did|does|has|is|was)\s+$/i.test(before) &&
         !/\b(?:this|that|here|it)\s+(?:is|was)\s+$/i.test(before))return {about:true};
      if(/^\s*[,!:]/.test(after) && !before.trim())continue;
      if(/(?:^|\s)(?:hi|hey|hello|dear|congrats|congratulations|thanks|thank you|happy birthday|good morning|good night|see you tomorrow)[,\s!]*$/i.test(before))continue;
      if(/,\s*$/.test(before) && /^(?:[,.!?\s]|$)/.test(after))continue;
      if(/\b(?:your|see you)\b/i.test(before) && /^[\s.!?]*$/.test(after))continue;
      if(/^(?:wait|okay|ok|look)\s+$/i.test(before) && /^\s+(?:what|why|how|can|did|do)\b/i.test(after))continue;
      if(/^\s*(?:you|your|please|thanks|thank you)\b/i.test(after) && !before.trim())continue;
      if(m.index===0 && !after.replace(/[.?!,\s]/g,''))continue;
      ambiguous=true;
    }
    if(!ambiguous || text.length>320)return null;
    // Do not attach an address book label or confuse another Alex in this draft.
    if(first.toLowerCase()!=='alex' && /\bAlex\b/i.test(text))return null;
    return {about:false,masked:text.replace(match,'Alex')};
  }

  function classify(s) {
    const t=s.text.normalize('NFKC').trim();
    hard=false;
    if(!t)return '';
    if(/\b(?:password|passphrase|passcode|api[ _-]?key|access[ _-]?token|secret|otp)\s*[:=]\s*\S/i.test(t) ||
       /\b(?:sk-|ghp_|AKIA)[A-Za-z0-9_-]{12,}/.test(t) ||
       /\[DEMO PASSWORD\]/i.test(t)) {
      hard=true;
      return 'This looks like a secret. Remove it before sending.';
    }
    if(!s.group)s.reference=recipientReference(s.who,t);
    const intro=t.match(/^(?:hello|hi|hey|dear|happy birthday|good (?:morning|afternoon|evening))[,!: ]+@?([\p{L}][\p{L}’\x27-]*)\b/iu)
             || t.match(/^([A-Z][a-z]+),\s/);
    const first=s.who.toLowerCase().split(/[\s,]+/)[0];
    const warning=[];
    if(changed)warning.push('The conversation or draft changed.');
    if(pasted)warning.push('Check what you pasted or restored.');
    if(intro && intro[1].toLowerCase()!==first && !/^(?:all|everyone|folks|team|there|okay|yes|no|thanks|well|please|sure)$/i.test(intro[1]))
        warning.push('The greeting may be for someone else.');
    if(s.reference?.about)warning.push("You may be talking about the person you're sending this to.");
    if (s.group && /\b(?:between you and me|for your eyes only|keep this to yourself|in confidence)\b/i.test(t))
        warning.push('This sounds private, and the chat is a group.');
    if (t.length>=12 && !/\s/.test(t) && /[A-Z]/.test(t) && /[a-z]/.test(t) && /\d/.test(t) && /[^\w]/.test(t) && !/^https?:/i.test(t))
        warning.push('This could be a password.');
    return warning.join(' ');
  }
  // A completed answer belongs to this exact draft, destination and edit generation.
  // Completion only updates a notice. It can never dispatch or replay an input event.
  function query(kind,text){
    return new Promise(resolve=>{
      const limit=setTimeout(()=>resolve('unavailable'),4200);
      try{
        chrome.runtime.sendMessage({kind,recipient:kind,text},response=>{
          clearTimeout(limit);
          resolve(!chrome.runtime.lastError && ['warn','clear'].includes(response?.verdict)?response.verdict:'unavailable');
        });
      } catch {clearTimeout(limit);resolve('unavailable');}
    });
  }
  async function checkDraft(token){
    try{
      if(active)await active;
      if(job!==token)return;
      const current=sync();
      if(job!==token || token.epoch!==generation || !same(current,token.s) || current.stop || document.hidden)return;
      active=query(current.group?'group':'direct',token.text);
      const result=await active;
      active=null;
      if(job!==token || token.epoch!==generation)return;
      token.result=result;
      sync();
    }catch{active=null;fail();}
  }
  function eligible(text){
    const t=text.normalize('NFKC');
    if(t.length>320 || text.length>320 || new TextEncoder().encode(text).length>768 ||
       (t.match(/[\p{L}]{2,}/gu)||[]).length<3)return false;
    if(/[\p{Cf}]|[^\S \n\r\t]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(t))return false;
    if(/\b(?:password|passwd|passphrase|passcode|pin|otp|credential|recovery|private[ _-]?key|api[ _-]?key|(?:access[ _-]?)?token|bearer|authorization|security[ _-]?code|verification[ _-]?code|one[ -]?time[ -]?code)\b|\b(?:secret|key|code)\s*(?:[:=]|\bis\b)\s*\S|\b(?:sk-|gh[pousr]_|AKIA|ASIA|xox[baprs]-|glpat-)[a-z0-9_-]{6,}|-----BEGIN|:\/\/|www\.|@|\d{4}|(?:\d[ .()-]*){7}|[a-z0-9_+/=-]{24,}/i.test(t))return false;
    return !t.split(/\s+/).some(w=>w.length>=8 && /\p{N}/u.test(w) && /\p{L}/u.test(w));
  }
  function evaluateDraft(s) {
    const text=s.group?s.text:s.reference?.masked;
    if(!enabled || !text || reason || !eligible(s.text) || (!s.group && !eligible(text)) || document.hidden){
      dropJob();
      if(enabled && s.text.trim())ai='skipped';
      return;
    }
    if(!job || job.epoch!==generation || !same(s,job.s)){
      dropJob();
      const token={epoch:generation,s,text,result:'checking'};
      job=token;
      token.timer=setTimeout(()=>checkDraft(token),140);
    }
    ai=job.result;
    if(ai==='warn')reason=s.group?'Local AI flagged a possible private aside in this group.':
      'Local AI thinks you might be talking about the recipient. Check who will read this.';
    if(ai==='checking')reason='The local check is running. Send again when clear. Nothing sends automatically.';
    if(ai==='unavailable')reason='The local check did not finish. Check this audience yourself.';
  }
  function sync(edited=null) {
    inspectRecords(observer.takeRecords());
    const s=inspect();
    if(s.off) {
      if(last)revoke();
      last=null; pasted=pendingPaste=false;dropJob();if(panel.open)panel.close(); host.remove();ticket=null;return s;
    }
    if(s.stop) {
      if(last?.text.trim())revoke();
      ticket=null;
      updatePanel('unsupported','Wrong Chat · Check unavailable',notices[s.stop]);
      return s;
    }
    if(last && !identity(last,s))revoke();
    if(edited===s.field && identity(last,s) && !last.text.trim() && s.text.trim() && s.blocked){
      expectedEnable={button:s.send,attributes:new Set(['disabled','aria-disabled'].filter(a=>s.send.hasAttribute(a)))};
    }
    if(!s.text.trim()||!s.blocked)expectedEnable=null;
    if(s.text.trim() && (!last || last.text!==s.text) && edited!==s.field) {
      revoke();
      changed=true;
    }
    if(!s.text.trim()){changed=pasted=false; reviewed=null;dropJob();}
    if(edited===s.field) {
      forget();
      if(pendingPaste && s.text.trim())pasted=true;
      pendingPaste=false;
    }
    last=s;
    const isReviewed=reviewed?.epoch===generation && same(reviewed.snapshot,s) && reviewed.until>performance.now();
    if(reviewed && !isReviewed)forget();
    reason=classify(s);
    if(s.blocked && s.text.trim()){
      if(reviewed)forget();
      dropJob();ticket=null;
      updatePanel('unsupported','Wrong Chat · Check unavailable',notices.waiting,false,s.field);
      return {...s,stop:'waiting'};
    }
    evaluateDraft(s);
    if(reason && !isReviewed){
      ticket={epoch:generation,snapshot:s};
      const heading=hard?'Remove the secret':ai==='checking'?'Checking draft…':
        (s.reference?.about || (ai==='warn' && !s.group))?'Talking about the recipient?':
        ai==='warn'?'Private message in a group?':
        ai==='unavailable'?'AI unavailable · Check recipient':pasted?'Check pasted text':changed?'Check conversation':
        reason.startsWith('The greeting')?'Check greeting':'Check before sending';
      updatePanel('hold',heading,reason+(hard?'':' Recipient · '+s.who),!hard && ai!=='checking');
      return {...s,hold:true};
    }
    ticket=null;
    if(isReviewed)updatePanel('reviewed','Reviewed · Send again when ready','',false,s.field);
    else updatePanel('ready',verified?'Wrong Chat '+version+' · Text checks on':'Wrong Chat · Text checks on');
    return s;
  }
  function inspectRecords(changes) {
    if(!last || !last.text.trim())return;
    const critical=[last.box,last.field,last.send,last.link,last.label,last.header,last.list];
    for(const m of changes){
      if(m.target===host)continue;
      const name=m.attributeName;
      // Messages enables Send after the first character's input has bubbled.
      // Accept each initially present flag being cleared once on that very button.
      if(m.target===expectedEnable?.button && !reviewed && expectedEnable.attributes.has(name) &&
          (name==='disabled'?!m.target.disabled:m.target.getAttribute(name)!=='true')){
        expectedEnable.attributes.delete(name);continue;
      }
      if((m.type==='childList' && Array.from(m.removedNodes).some(n=>critical.some(el=>n===el||n.contains(el)))) ||
         (m.type!=='attributes' && (last.header.contains(m.target)||last.label.contains(m.target))) ||
         (m.type==='attributes' && ((critical.includes(m.target) && !['style','class'].includes(name)) ||
                (name==='src'&&m.target.tagName==='SCRIPT')))){
        revoke();return;
      }
    }
  }
  function fail() {
    revoke();ticket=null;
    updatePanel('unsupported','Wrong Chat · Check unavailable',notices.error);
  }
  function refresh(){
    if(frame)return;
    frame=requestAnimationFrame(()=>{frame=0;try{sync();}catch{fail();}});
  }
  const observer=new MutationObserver(records=>{
    if(records.every(r=>r.target===host))return;
    inspectRecords(records);refresh();
  });
  observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true,
    attributeFilter:['class','style','hidden','aria-hidden','aria-selected','href','src','disabled','inert','aria-disabled',
      'data-e2e-message-input-box','data-e2e-send-text-button','data-e2e-header-title','data-e2e-conversation-name',
      'data-e2e-conversation','data-conversation-id','contenteditable','role','readonly']});
  function stop(e){if(e.cancelable)e.preventDefault();e.stopImmediatePropagation();}
  function showDetails(){
    if(!panel.open)panel.showModal();
  }
  summaryButton.addEventListener('click',e=>{stop(e);if(e.isTrusted)showDetails();});
  part('close').addEventListener('click',e=>{stop(e);panel.close();});
  for(const button of [toggle,part('switch')])button.addEventListener('click',e=>{
    stop(e);
    if(!e.isTrusted || button.hidden || host.dataset.state!=='ready')return;
    try{
      const s=sync();
      if(s.stop||s.off||s.hold||reviewed)return;
      enabled=!enabled;forget();sync();
    }catch{fail();}
  });
  for(const button of [review,part('approve')])button.addEventListener('click',e=>{
    stop(e);
    if(!e.isTrusted || button.hidden)return;
    const before=ticket;
    try{
      const s=sync();
      if(!before || !s.hold || hard || ai==='checking' || before.epoch!==generation || !same(s,before.snapshot))return;
      reviewed={snapshot:last,epoch:generation,until:performance.now()+15000};
      if(panel.open)panel.close();
      s.field.focus({preventScroll:true});
      sync();
      setTimeout(refresh,15020);
    }catch{fail();}
  });
  function handle(e) {
    const t=e.target;
    if(!(t instanceof Element) || t===host || t.closest(NAV))return;
    const box=t.closest(ROOT);
    const onConversation=location.pathname.startsWith('/web/conversations/');
    const field=t.closest(EDIT);
    const action=t.closest(ACTION);
    const intent=!!box || (onConversation && (field || t.closest('mws-message-send-button,mw-message-send-button,[data-e2e-send-text-button]')));
    const nearUnknown=onConversation && action && !t.closest('mw-conversation-header,mws-messages-list') &&
         (!document.querySelector(ROOT) || !!t.closest('[data-e2e-send-text-button]'));
    if(!intent && !nearUnknown && !(onConversation && e.type==='submit' && t.querySelector(EDIT)))return;
    if(t.closest('mws-message-compose-picker-buttons') && !t.closest('[data-e2e-send-text-button]'))return;
    if(e.type==='paste'||e.type==='drop'||e.type==='input'||e.type==='beforeinput'){
      if(!field)return;
      if(e.type==='paste'||e.type==='drop'||/^(insertFromPaste|insertFromDrop|historyUndo|historyRedo)/.test(e.inputType||'')){
        pendingPaste=true;pasted=true;forget();
      }
      if(e.type==='input'){sync(e.isTrusted?field:null);return;}
      if(e.type!=='beforeinput'||e.inputType!=='insertParagraph'||e.isComposing)return;
    } else if (e.type.startsWith('key')) {
      if(e.key==='Tab' && e.type==='keydown' && !e.shiftKey && action===last?.send && host.isConnected){
        const next=!review.hidden && ticket?review:!toggle.hidden?toggle:summaryButton;
        stop(e);next.focus({preventScroll:true});return;
      }
      if(e.isComposing||e.keyCode===229 || !((e.key==='Enter'||e.code==='NumpadEnter')||(e.key===' '&&action)))return;
      if(e.shiftKey && field && !e.ctrlKey && !e.altKey && !e.metaKey)return;
      if(e.type==='keyup' && keyStopped){keyStopped=false;stop(e);return;}
      if(e.type==='keydown')keyStopped=false;
      if(e.repeat){stop(e);return;}
    } else if(e.type!=='submit') {
      if(field || (!action && !box))return;
      if(e.type==='pointerdown')pointer=null;
    }
    const s=sync();
    const viaKey=e.type.startsWith('key')||e.type==='beforeinput';
    const known=viaKey ? ((field && field===s.field) || (action && action===s.send)) :
        e.type==='submit'?s.box?.contains(t)&&t.contains(s.field) : action && action===s.send;
    let block=s.off || s.stop || s.hold || s.blocked || !s.text?.trim() || !known;
    if(e.type==='pointerdown')pointer={snapshot:s,epoch:generation,block:!!block};
    if(!viaKey && e.type!=='submit' && pointer && (e.detail>0 || e.type!=='click')) {
      if(pointer.block || !same(pointer.snapshot,s) || pointer.epoch!==generation){
        block=true;
        if(!s.stop && !s.hold && s.text?.trim()){revoke();sync();}
      }
    }
    if(e.type==='click')pointer=null;
    if(block){
      if(e.type==='keydown')keyStopped=true;
      stop(e);
    }
  }
  for(const kind of ['keydown','keypress','keyup','beforeinput','paste','drop','input','pointerdown','mousedown',
                    'pointerup','mouseup','click','auxclick','submit']){
    window.addEventListener(kind,e=>{
      try{handle(e);}catch{stop(e);fail();}
    },{capture:true,passive:false});
  }
  function leave(){revoke();pointer=null;refresh();}
  window.addEventListener('blur',leave);
  window.addEventListener('pagehide',()=>{leave();dropJob();last=null;ticket=null;why.textContent='';shown='';});
  window.addEventListener('pageshow',refresh);
  window.addEventListener('resize',refresh);
  window.visualViewport?.addEventListener('resize',refresh);
  document.fonts?.addEventListener('loadingdone',refresh);
  window.addEventListener('popstate',leave);
  window.navigation?.addEventListener('navigate',leave);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();else refresh();});
  document.addEventListener('DOMContentLoaded',refresh,{once:true});
  refresh();
})();
