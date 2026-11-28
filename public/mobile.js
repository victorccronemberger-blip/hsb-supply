function menu(open) {
  document.body.classList.toggle('menu-visible',open);
  $('open-menu').setAttribute('aria-expanded',String(open));
  if(open) $('close-menu').focus(); else $('open-menu').focus();
}
$('open-menu').onclick=()=>menu(true);
$('close-menu').onclick=$('scrim').onclick=()=>menu(false);
document.querySelector('aside').addEventListener('click', event=>{
  if(event.target.closest('.nav') && document.body.classList.contains('menu-visible'))menu(false);
});
document.addEventListener('keydown',event=>{
  if(!document.body.classList.contains('menu-visible'))return;
  if(event.key==='Escape')menu(false);
  if(event.key==='Tab'){
    const buttons=[...document.querySelectorAll('aside button')].filter(b=>b.offsetWidth);
    if(event.shiftKey && document.activeElement===buttons[0]){event.preventDefault();buttons.at(-1).focus();}
    if(!event.shiftKey && document.activeElement===buttons.at(-1)){event.preventDefault();buttons[0].focus();}
  }
});
const smallScreen=matchMedia('(max-width:800px)');
function labelTables() {
  if(!smallScreen.matches)return;
  for(const table of document.querySelectorAll('.tablewrap table:not([data-mobile])')){
    table.dataset.mobile='1';
    const headers=[...table.querySelectorAll('th')].map(h=>h.textContent);
    for(const row of table.tBodies[0]?.rows || []){
      const cells=[...row.cells];
      cells.forEach((cell,i)=>{
        cell.dataset.label=headers[i]||'';
        if(/descrição|detalhes/i.test(headers[i]))cell.classList.add('wide-cell');
        if(i>=4)cell.classList.add('secondary-cell');
      });
      if(cells.length<=6 || row.querySelector('select,input'))continue;
      row.classList.add('compact-row');
      const action=row.insertCell();action.className='row-actions';
      const button=document.createElement('button');button.className='mobile-expand';button.textContent='Ver detalhes';
      button.setAttribute('aria-expanded','false');
      button.onclick=()=>{const open=row.classList.toggle('expanded');button.textContent=open?'Recolher':'Ver detalhes';button.setAttribute('aria-expanded',String(open));};
      action.append(button);
    }
  }
}
for(const id of ['content','dialog']) new MutationObserver(labelTables).observe($(id),{childList:true,subtree:true});
smallScreen.addEventListener('change',()=>{if(!smallScreen.matches)document.body.classList.remove('menu-visible');labelTables();});
labelTables();

async function loadBatchWorkbook(input) {
  const file=input.files[0], box=$('batchtext');
  if(!file)return;
  input.value='';
  batchPending=null;$('batchpreview').textContent='';
  try {
    if(file.size>40e6)throw Error('O limite de arquivo é 40 MB.');
    const entry=await unzip(await file.arrayBuffer());
    const workbook=xml(await entry('xl/workbook.xml'));
    const sheet=nodes(workbook,'sheet').find(s=>norm(s.getAttribute('name'))==='lancamentos');
    if(!sheet)throw Error('A planilha precisa conter a aba Lançamentos do modelo.');
    const rel=nodes(xml(await entry('xl/_rels/workbook.xml.rels')),'Relationship').find(r=>r.getAttribute('Id')===sheet.getAttribute('r:id'));
    if(!rel)throw Error('A referência da aba é inválida.');
    const target=rel.getAttribute('Target');
    const rows=nodes(xml(await entry(target.startsWith('/')?target.slice(1):'xl/'+target)),'row');
    const saved=await entry('xl/sharedStrings.xml');
    const strings=saved?nodes(xml(saved),'si').map(s=>nodes(s,'t').map(t=>t.textContent).join('')):[];
    const result=[];
    for(const row of rows){
      const values=['','','','',''];
      for(const cell of nodes(row,'c')){
        const col=cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        let value=first(cell,'v')?.textContent||'';
        const type=cell.getAttribute('t');
        if(type==='s')value=strings[Number(value)]??'';
        if(type==='inlineStr')value=nodes(cell,'t').map(t=>t.textContent).join('');
        if(type==='e'||(first(cell,'f')&&!value)||/[\t\r\n]/.test(value))throw Error('Há uma célula inválida na linha '+row.getAttribute('r')+'.');
        if(!/^[A-E]$/.test(col)){if(value)throw Error('O modelo tem cinco colunas.');continue;}
        values[col.charCodeAt(0)-65]=value;
      }
      if(values.some(v=>v!==''))result.push(values);
    }
    if(result.shift()?.map(v=>norm(v).trim()).join('|')!=='codigo|sistemico|fisico|consumo semanal|monitorar')throw Error('Confira os cinco cabeçalhos do modelo.');
    if(box!==$('batchtext'))return;
    box.value=result.map(values=>values.join('\t')).join('\n');
    previewBatch();
  }catch(error){if(box===$('batchtext'))$('batchpreview').textContent=error.message;}
}
