from pathlib import Path
import re,time,uuid
from playwright.sync_api import sync_playwright,expect
Path('work').mkdir(exist_ok=True)
base='http://127.0.0.1:31855'
password='Uma frase segura de teste 2026'
def register(page,first,matricula):
 page.get_by_role('button',name='Iniciar cadastro do administrador' if first else 'Ainda não tem acesso? Solicitar cadastro',exact=True).click()
 page.get_by_label('Nome',exact=True).fill('Administrador' if first else 'Ana')
 page.get_by_label('Sobrenome',exact=True).fill('Teste' if first else "D'Ávila")
 page.get_by_label('Cargo',exact=True).select_option('corporate' if first else 'warehouse_clerk')
 page.get_by_label('Matrícula',exact=True).fill(matricula)
 page.get_by_label('Senha',exact=True).fill(password)
 page.get_by_label('Confirmar senha',exact=True).fill(password)
 if first:page.get_by_label('Chave de implantação',exact=True).fill('almox')
 page.get_by_role('button',name='Criar administrador e entrar' if first else 'Solicitar cadastro',exact=True).click()
def login(page,matricula):
 page.get_by_label('Matrícula',exact=True).fill(matricula);page.get_by_label('Senha',exact=True).fill(password);page.get_by_role('button',name='Entrar no Cyara',exact=True).click()
with sync_playwright() as p:
 b=p.chromium.launch();admin=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce');page=admin.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 config=admin.request.get(base+'/api/auth/config').json()
 page.goto(base+'/miniapp/')
 expect(page.get_by_role('heading',name='Bem-vindo ao Cyara')).to_be_visible()
 for width in [320,375,390,768,1440]:
  page.set_viewport_size({'width':width,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 page.set_viewport_size({'width':390,'height':844})
 if not config['hasUsers']:register(page,True,'QA-ADMIN')
 else:login(page,'QA-ADMIN')
 expect(page.get_by_role('heading',name='Seu almoxarifado')).to_be_visible()
 staff=b.new_context(viewport={'width':375,'height':812},is_mobile=True,has_touch=True,reduced_motion='reduce');sp=staff.new_page();sp.on('pageerror',lambda e:errors.append(str(e)));sp.goto(base+'/miniapp/');sp.get_by_role('heading',name='Bem-vindo ao Cyara').wait_for()
 matricula='QA-'+uuid.uuid4().hex[:8].upper()
 register(sp,False,matricula)
 expect(sp.get_by_text('Cadastro recebido.',exact=False)).to_be_visible()
 login(sp,matricula);expect(sp.get_by_role('alert')).to_contain_text('aguarda aprovação')
 page.get_by_role('button',name='Abrir menu').click();page.get_by_role('button',name='Painel administrativo',exact=True).click()
 page.get_by_label('Buscar funcionário').fill(matricula)
 expect(page.locator('.admin-user-list button')).to_have_count(1)
 page.locator('.admin-user-list button').click()
 expect(page.get_by_role('heading',name="Ana D'Ávila")).to_be_visible()
 permission='Alterar saldos, consumos e lançamentos em lote'
 page.get_by_label(permission,exact=True).select_option('false')
 page.get_by_role('button',name='Aprovar cadastro',exact=True).click()
 expect(page.get_by_text('Cadastro e permissões atualizados.',exact=True)).to_be_visible()
 login(sp,matricula);expect(sp.get_by_role('heading',name='Seu almoxarifado')).to_be_visible();expect(sp.get_by_role('button',name='Nova entrada',exact=True)).to_be_disabled()
 page.get_by_label(permission,exact=True).select_option('true');page.get_by_role('button',name='Salvar cadastro e acessos',exact=True).click();expect(page.get_by_text('Cadastro e permissões atualizados.',exact=True)).to_be_visible();sp.reload();expect(sp.get_by_role('button',name='Nova entrada',exact=True)).to_be_enabled()
 for width,height in [(320,720),(375,812),(844,390),(768,1024),(1440,950)]:
  page.set_viewport_size({'width':width,'height':height});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
 page.set_viewport_size({'width':390,'height':844});page.screenshot(path='work/accounts-approval.png',full_page=True)
 page.get_by_role('tab',name='Permissões por cargo').click()
 card=page.locator('.role-permission-card').filter(has=page.get_by_role('heading',name='Almoxarife',exact=True))
 card.get_by_label(permission,exact=True).uncheck();card.get_by_role('button',name='Salvar regras do cargo',exact=True).click();expect(page.get_by_text('Permissões de Almoxarife atualizadas.',exact=True)).to_be_visible()
 sp.reload();expect(sp.get_by_role('button',name='Nova entrada',exact=True)).to_be_enabled()
 page.get_by_role('tab',name='Cadastros',exact=True).click();page.get_by_label('Filtrar situação',exact=True).select_option('active');page.get_by_label('Buscar funcionário').fill(matricula);page.locator('.admin-user-list button').click()
 page.get_by_label(permission,exact=True).select_option('inherit');page.get_by_role('button',name='Salvar cadastro e acessos',exact=True).click();expect(page.get_by_text('Cadastro e permissões atualizados.',exact=True)).to_be_visible();sp.reload();expect(sp.get_by_role('button',name='Nova entrada',exact=True)).to_be_disabled()
 page.get_by_label('Consultar estoque, histórico e relatórios',exact=True).select_option('false');page.get_by_role('button',name='Salvar cadastro e acessos',exact=True).click();expect(page.get_by_text('Cadastro e permissões atualizados.',exact=True)).to_be_visible();sp.reload();expect(sp.get_by_role('heading',name='Seu acesso está ativo')).to_be_visible()
 page.get_by_label('Situação',exact=True).select_option('disabled');page.get_by_role('button',name='Salvar cadastro e acessos',exact=True).click();expect(page.get_by_text('Cadastro e permissões atualizados.',exact=True)).to_be_visible();sp.reload();expect(sp.get_by_role('heading',name='Bem-vindo ao Cyara')).to_be_visible()
 assert not errors,errors
 print('UI: primeiro administrador, auto cadastro, aprovação, regras de cargo, exceções individuais, suspensão e 5 tamanhos OK')
 b.close()
