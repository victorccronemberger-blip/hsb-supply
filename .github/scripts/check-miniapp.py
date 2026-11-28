import concurrent.futures,hashlib,json,os,time
from pathlib import Path
from io import BytesIO
from PIL import Image
import requests
from playwright.sync_api import sync_playwright,expect
front=Path('frontend')
files=['index.html','app/index.html','operacao/index.html','assets/app.js','assets/bootstrap.js','assets/mini-integration.css']+[str(p.relative_to(front)) for p in (front/'miniapp').rglob('*') if p.is_file()]
def verify(file):
 r=requests.get('https://cyara.com.br/'+file+'?release=122d3f1',timeout=20);r.raise_for_status()
 expected=(front/file).read_bytes()
 if file.endswith('.png'):
  # Hostinger CDN recompresses PNG losslessly; compare decoded pixels.
  live=Image.open(BytesIO(r.content)).convert('RGBA');original=Image.open(BytesIO(expected)).convert('RGBA')
  assert live.size==original.size and live.tobytes()==original.tobytes(),file
 else:assert hashlib.sha256(r.content).digest()==hashlib.sha256(expected).digest(),file
for attempt in range(24):
 try:
  health=requests.get('https://api.cyara.com.br/health',timeout=15);health.raise_for_status();assert health.json().get('authVersion')==3
  with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:list(pool.map(verify,files))
  break
 except Exception as e:
  print('Aguardando publicação',attempt+1,type(e).__name__,str(e)[:140],flush=True)
  if attempt==23:raise
  time.sleep(10)
print('produção: OK - API Mini App e',len(files),'arquivos conferidos por SHA256 e pixels dos ícones',flush=True)
manifest=json.loads((front/'miniapp/app.webmanifest').read_text())
assert manifest['display']=='standalone' and manifest['scope']=='/miniapp/'
config=requests.get('https://api.cyara.com.br/api/auth/config',timeout=15).json()
assert config['registrationMode']=='approval' and len(config['roles'])==5
assert config['passwordMinLength']==15
assert requests.get('https://api.cyara.com.br/api/admin/users',timeout=15).status_code==401
if not config['hasUsers']:
 client=requests.Session()
 headers={'X-HSB-Request':'1','Origin':'https://cyara.com.br'}
 login=client.post('https://api.cyara.com.br/login',json={'password':os.environ['HSB_SMOKE_PASSWORD']},headers=headers,timeout=15)
 assert login.status_code==204
 state=client.get('https://api.cyara.com.br/api/state',headers=headers,timeout=15)
 assert state.status_code==200 and len(state.json()['items'])==4483
 assert state.headers.get('Access-Control-Allow-Origin')=='https://cyara.com.br'
 assert client.post('https://api.cyara.com.br/logout',headers=headers,timeout=15).status_code==204
 print('API: OK - migração sem perda de estoque; chave anterior válida somente até o primeiro cadastro',flush=True)
else: print('API: OK - contas já implantadas; nenhuma conta de teste criada em produção',flush=True)
with sync_playwright() as p:
 browser=p.chromium.launch()
 context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce')
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('https://cyara.com.br/',wait_until='domcontentloaded')
 expect(page.get_by_role('heading',name='Bem-vindo ao Cyara')).to_be_visible(timeout=30000)
 expect(page.get_by_label('Matrícula',exact=True)).to_be_visible()
 expect(page.get_by_label('Senha',exact=True)).to_be_visible()
 for width,height in [(320,720),(390,844),(844,390),(768,1024),(1440,950)]:
  page.set_viewport_size({'width':width,'height':height})
  assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth'),width
 page.set_viewport_size({'width':390,'height':844})
 page.get_by_role('button',name='Iniciar cadastro do administrador' if not config['hasUsers'] else 'Ainda não tem acesso? Solicitar cadastro',exact=True).click()
 for label in ['Nome','Sobrenome','Cargo','Matrícula','Senha','Confirmar senha']:
  expect(page.get_by_label(label,exact=True)).to_be_visible()
 assert page.get_by_label('Cargo',exact=True).locator('option').count()==6
 # Read-only production check: never submit the first administrator or a fictitious employee.
 page.wait_for_function('navigator.serviceWorker.controller!==null',timeout=30000)
 page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
 page.screenshot(path='miniapp-producao.png',full_page=True)
 cache=page.evaluate('(async()=>{let a=[];for(const k of await caches.keys())for(const r of await(await caches.open(k)).keys())a.push(r.url);return a})()')
 assert cache and all('/api/' not in url for url in cache)
 assert not errors,errors
 print('produção: OK - cadastro por aprovação, cinco cargos, login individual, cinco tamanhos e PWA',flush=True)
 browser.close()
