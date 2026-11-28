let lastConfirmed = state;
let queued = Promise.resolve();
let failed = false;
let serial = 0;
const mutable = ['s','sd','st','source','f','fd','ft','fsource','manual','monitor'];
function deltaFrom(previous, next) {
  const items = [];
  const oldItems = new Map(previous.items.map(item => [item.code,item]));
  for (const item of next.items) {
    const before = oldItems.get(item.code);
    const values = {};
    for (const key of mutable) if (before[key] !== item[key]) values[key] = item[key];
    if (Object.keys(values).length) items.push({code:item.code,values});
  }
  return {items,settings:next.settings,audit:next.audit.slice(previous.audit.length),
    receipts:next.receipts.slice(previous.receipts.length),batches:next.batches.slice(previous.batches.length)};
}
function save(restore = false) {
  dirty = true;
  cacheRows = null;
  if (failed) return Promise.resolve(false);
  const ticket = ++serial;
  const snapshot = structuredClone(state);
  $('save-status').textContent = 'Salvando…';
  queued = queued.then(async () => {
    if (failed) return false;
    try {
      const change = restore ? {restore:snapshot} : {delta:deltaFrom(lastConfirmed,snapshot)};
      const response = await fetch('/api/state',{method:'POST',headers:{'Content-Type':'application/json','X-HSB-Request':'1'},
        body:JSON.stringify({revision,...change})});
      if (!response.ok) throw Error(response.status===409?'Outro aparelho salvou uma alteração.':response.status===401?'Sua sessão expirou.':'O servidor não confirmou a gravação.');
      revision = (await response.json()).revision;
      lastConfirmed = snapshot;
      if (ticket===serial) {dirty=false;$('save-status').textContent='Sincronizado';}
      return true;
    } catch (error) {
      failed = true;
      $('save-status').textContent='Alteração pendente';
      $('sync-error').hidden=false;
      $('sync-message').textContent=error.message+' Guarde uma cópia das alterações antes de recarregar.';
      return false;
    }
  });
  return queued;
}
async function init() {
  revision = window.hsbBoot.revision;
  lastConfirmed = structuredClone(state);
  index();
  render();
  $('save-status').textContent='Sincronizado';
  async function refresh() {
    if(document.hidden || dirty || failed || $('modal').classList.contains('open') || ['email','batch','import','settings'].includes(current)) return;
    const currentSerial=serial;
    try {
      const check=await fetch('/api/revision');
      if(check.status===401){location.replace('/');return;}
      if(!check.ok) return;
      if((await check.json()).rev!==revision){
        const response=await fetch('/api/state');
        if(!response.ok)return;
        const fresh=await response.json();
        if(serial!==currentSerial || dirty || $('modal').classList.contains('open') || ['email','batch','import','settings'].includes(current))return;
        state=fresh; revision=Number(response.headers.get('X-HSB-Revision')); lastConfirmed=structuredClone(fresh);
        cacheRows=null; index();render();
      } else if(day()!==$('today').dataset.day) render();
    } catch { /* A failed read never replaces the last loaded inventory. */ }
  }
  setInterval(refresh,45000);
  document.addEventListener('visibilitychange',refresh);
  $('logout').onclick=async()=>{
    if(dirty && !confirm('Ainda há alterações pendentes. Sair desta sessão?'))return;
    await fetch('/logout',{method:'POST',headers:{'X-HSB-Request':'1'}});
    location.replace('/');
  };
}
