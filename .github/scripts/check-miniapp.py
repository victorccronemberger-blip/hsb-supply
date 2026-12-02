import concurrent.futures,hashlib,json,os,time
from pathlib import Path
from io import BytesIO
from PIL import Image
import requests
from playwright.sync_api import sync_playwright,expect
front=Path('frontend')
files=['index.html','app/index.html','gestao-interna/index.html','operacao/index.html','assets/app.js','assets/bootstrap.js','assets/mini-integration.css']+[str(p.relative_to(front)) for p in (front/'miniapp').rglob('*') if p.is_file()]
def verify(file):
 r=requests.get('https://cyara.com.br/'+file+'?release=d32bc6c',timeout=20);r.raise_for_status()
 expected=(front/file).read_bytes()
 if file.endswith('.png'):
  # Hostinger CDN recompresses PNG losslessly; compare decoded pixels.
  live=Image.open(BytesIO(r.content)).convert('RGBA');original=Image.open(BytesIO(expected)).convert('RGBA')
  assert live.size==original.size and live.tobytes()==original.tobytes(),file
 else:assert hashlib.sha256(r.content).digest()==hashlib.sha256(expected).digest(),file
for attempt in range(24):
 try:
  health=requests.get('https://api.cyara.com.br/health',timeout=15);health.raise_for_status();assert health.json().get('authVersion')==4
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
seed=json.loads(Path('backend/private/admin-bootstrap.json').read_text())
password=os.environ['HSB_SMOKE_PASSWORD'];username=None
for candidate in ['ADMIN','CYARA.ADMIN','ADMIN.CYARA','CYARA.'+seed['id'][:8].upper()]:
 client=requests.Session();headers={'X-HSB-Request':'1','Origin':'https://cyara.com.br'}
 login=client.post('https://api.cyara.com.br/admin/login',json={'matricula':candidate,'password':password},headers=headers,timeout=15)
 if login.status_code!=204:continue
 me=client.get('https://api.cyara.com.br/api/admin/me',headers=headers,timeout=15).json()
 if me['user']['id']==seed['id']:username=candidate
 client.post('https://api.cyara.com.br/api/admin/logout',headers=headers,timeout=15)
 if username:break
assert username,'Conta administrativa provisionada não encontrada'
print('API: OK - administrador provisionado e endpoint administrativo autenticado',flush=True)
with sync_playwright() as p:
 browser=p.chromium.launch();context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce')
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('https://cyara.com.br/gestao-interna/',wait_until='domcontentloaded')
 expect(page.get_by_role('heading',name='Acesso restrito')).to_be_visible()
 page.get_by_label('Usuário',exact=True).fill(username);page.get_by_label('Senha',exact=True).fill(password);page.get_by_role('button',name='Entrar na administração').click()
 expect(page.get_by_role('heading',name='Administração',exact=True)).to_be_visible(timeout=30000)
 for width,height in [(320,720),(390,844),(844,390),(768,1024),(1440,950)]:
  page.set_viewport_size({'width':width,'height':height});assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth'),width
 page.set_viewport_size({'width':390,'height':844});page.screenshot(path='miniapp-producao.png',full_page=True)
 normal=context.new_page();normal.on('pageerror',lambda e:errors.append(str(e)));normal.goto('https://cyara.com.br/miniapp/')
 expect(normal.get_by_role('heading',name='Bem-vindo ao Cyara')).to_be_visible(timeout=30000)
 expect(normal.get_by_text('Iniciar cadastro do administrador',exact=True)).to_have_count(0)
 normal.get_by_label('Matrícula',exact=True).fill(username);normal.get_by_label('Senha',exact=True).fill(password);normal.get_by_role('button',name='Entrar no Cyara',exact=True).click()
 expect(normal.get_by_role('heading',name='Seu almoxarifado')).to_be_visible(timeout=30000)
 normal.get_by_role('button',name='Abrir menu').click();expect(normal.get_by_role('button',name='Painel administrativo',exact=True)).to_have_count(0)
 normal.get_by_role('button',name='Conferência',exact=True).click();expect(normal.frame_locator('iframe').get_by_role('heading',name='Conferência de recebimento')).to_be_visible();normal.get_by_role('button',name='Início',exact=True).click()
 page.get_by_role('button',name='Sair da administração').click();expect(page.get_by_role('heading',name='Acesso restrito')).to_be_visible()
 normal.reload();expect(normal.get_by_role('heading',name='Seu almoxarifado')).to_be_visible()
 normal.get_by_role('button',name='Abrir menu').click();normal.get_by_role('button',name='Sair da conta',exact=True).click();expect(normal.get_by_role('heading',name='Bem-vindo ao Cyara')).to_be_visible()
 assert not errors,errors
 print('produção: OK - painel fora do menu, login administrativo, sessões separadas e cinco tamanhos',flush=True)
 browser.close()
