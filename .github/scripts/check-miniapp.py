import concurrent.futures,hashlib,json,os,time
from pathlib import Path
from io import BytesIO
from PIL import Image
import requests
from playwright.sync_api import sync_playwright,expect
front=Path('frontend')
files=['index.html','app/index.html','operacao/index.html','assets/app.js','assets/mini-integration.css']+[str(p.relative_to(front)) for p in (front/'miniapp').rglob('*') if p.is_file()]
def verify(file):
 r=requests.get('https://cyara.com.br/'+file+'?release=8a3c10b',timeout=20);r.raise_for_status()
 expected=(front/file).read_bytes()
 if file.endswith('.png'):
  # Hostinger CDN recompresses PNG losslessly; compare decoded pixels.
  live=Image.open(BytesIO(r.content)).convert('RGBA');original=Image.open(BytesIO(expected)).convert('RGBA')
  assert live.size==original.size and live.tobytes()==original.tobytes(),file
 else:assert hashlib.sha256(r.content).digest()==hashlib.sha256(expected).digest(),file
for attempt in range(24):
 try:
  health=requests.get('https://api.cyara.com.br/health',timeout=15);health.raise_for_status();assert health.json().get('miniappVersion')==1
  with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:list(pool.map(verify,files))
  break
 except Exception as e:
  print('Aguardando publicação',attempt+1,type(e).__name__,str(e)[:140],flush=True)
  if attempt==23:raise
  time.sleep(10)
print('produção: OK - API Mini App e',len(files),'arquivos conferidos por SHA256 e pixels dos ícones',flush=True)
manifest=json.loads((front/'miniapp/app.webmanifest').read_text())
assert manifest['display']=='standalone' and manifest['scope']=='/miniapp/'
password=os.environ['HSB_SMOKE_PASSWORD']
with sync_playwright() as p:
 browser=p.chromium.launch()
 context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce')
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('https://cyara.com.br/',wait_until='domcontentloaded')
 page.get_by_label('Senha de acesso').fill(password)
 page.get_by_role('button',name='Entrar no Cyara',exact=True).click()
 expect(page.get_by_role('heading',name='Seu almoxarifado')).to_be_visible(timeout=30000)
 print('API: OK - login do Mini App e leitura autenticada entre frontend e backend',flush=True)
 page.wait_for_function('navigator.serviceWorker.controller!==null',timeout=30000)
 for width,height in [(320,720),(390,844),(844,390),(768,1024),(1440,950)]:
  page.set_viewport_size({'width':width,'height':height})
  assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth'),width
 page.set_viewport_size({'width':390,'height':844})
 page.get_by_role('button',name='Materiais',exact=True).click()
 expect(page.locator('.mini-material-list .live-material').first).to_be_visible()
 page.locator('.mini-material-list .live-material').first.click()
 expect(page.locator('.live-item-title')).to_be_visible()
 expect(page.get_by_text('Registro sistêmico',exact=True)).to_be_visible()
 page.get_by_role('button',name='Fechar painel').click()
 for name,label in [('import','Importar espelho'),('email','E-mail NS'),('batch','Lançamento em lote'),('settings','Configurações e backup'),('audit','Auditoria')]:
  page.get_by_role('button',name='Abrir menu').click()
  page.get_by_role('button',name=label,exact=True).click()
  expect(page.locator('iframe')).to_have_attribute('src','/operacao/?embed=1&view='+name)
  frame=page.frame_locator('iframe')
  expect(frame.locator('#content')).not_to_have_text('Carregando estoque…',timeout=30000)
  expect(frame.locator('#content h1').first).to_be_visible()
 page.get_by_role('button',name='Início',exact=True).click()
 page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
 page.screenshot(path='miniapp-producao.png',full_page=True)
 cache=page.evaluate('(async()=>{let a=[];for(const k of await caches.keys())for(const r of await(await caches.open(k)).keys())a.push(r.url);return a})()')
 assert cache and all('/api/' not in url for url in cache)
 context.set_offline(True);page.reload();expect(page.get_by_role('heading',name='Não foi possível conectar')).to_be_visible()
 context.set_offline(False);expect(page.get_by_role('heading',name='Seu almoxarifado')).to_be_visible(timeout=30000)
 assert not errors,errors
 print('estoque: OK - consulta, timestamps, módulos, cinco tamanhos e cache da interface',flush=True)
 page.get_by_role('button',name='Abrir menu').click();page.get_by_role('button',name='Sair da conta',exact=True).click()
 expect(page.get_by_label('Senha de acesso')).to_be_visible()
 print('logout: OK - sessão encerrada',flush=True)
 browser.close()
