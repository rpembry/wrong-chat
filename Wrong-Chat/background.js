'use strict';
// No page bridge. One bounded native request at a time, with no queue of old drafts.
let busy=false;
chrome.runtime.onMessage.addListener((job, sender, reply)=>{
  const unavailable=()=>reply({verdict:'unavailable'});
  if(busy || !sender.tab || sender.id!==chrome.runtime.id || sender.frameId!==0 ||
     sender.origin!=='https://messages.google.com' || !sender.url?.startsWith('https://messages.google.com/web/') ||
     !job || Object.keys(job).sort().join(',')!=='kind,recipient,text' ||
     job.kind!=='group' || job.recipient!=='group' || typeof job.text!=='string' ||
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
