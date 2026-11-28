from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import uuid,os
admin_password=os.environ.get('CYARA_ADMIN_PASSWORD','Acesso de teste Cyara 2026')
base='http://127.0.0.1:31855';password='Uma frase pessoal de testes 2026'
Path('work').mkdir(exist_ok=True)
with sync_playwright() as p:
 browser=getattr(p,os.environ.get('CYARA_TEST_ENGINE','chromium')).launch();admin=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce');page=admin.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base+'/gestao-interna/');page.get_by_label('Usuário',exact=True).fill('admin');page.get_by_label('Senha',exact=True).fill(admin_password);page.get_by_role('button',name='Entrar na administração').click();expect(page.get_by_role('heading',name='Administração',exact=True)).to_be_visible()
 # Admin cookie cannot silently sign the same browser into the employee application.
 normal=admin.new_page();normal.goto(base+'/miniapp/');expect(normal.get_by_role('heading',name='Bem-vindo ao Cyara')).to_be_visible();normal.get_by_label('Matrícula',exact=True).fill('ADMIN');normal.get_by_label('Senha',exact=True).fill(admin_password);normal.get_by_role('button',name='Entrar no Cyara',exact=True).click();expect(normal.get_by_role('heading',name='Seu almoxarifado')).to_be_visible();normal.get_by_role('button',name='Abrir menu').click();expect(normal.get_by_role('button',name='Painel administrativo',exact=True)).to_have_count(0)
 employee=browser.new_context(viewport={'width':375,'height':812},is_mobile=True,has_touch=True,reduced_motion='reduce');staff=employee.new_page();staff.on('pageerror',lambda e:errors.append(str(e)));staff.goto(base+'/miniapp/');staff.get_by_role('button',name='Ainda não tem acesso? Solicitar cadastro',exact=True).click()
 expect(staff.get_by_text('Primeiro administrador',exact=True)).to_have_count(0);expect(staff.get_by_label('Chave de implantação',exact=True)).to_have_count(0)
 matricula='UI-'+uuid.uuid4().hex[:8].upper()
 for label,value in [('Nome','Ana'),('Sobrenome','Teste'),('Matrícula',matricula),('Senha',password),('Confirmar senha',password)]:staff.get_by_label(label,exact=True).fill(value)
 staff.get_by_label('Cargo',exact=True).select_option('warehouse_clerk');staff.get_by_role('button',name='Solicitar cadastro',exact=True).click();expect(staff.get_by_text('Cadastro recebido.',exact=False)).to_be_visible()
 page.get_by_label('Buscar funcionário').fill(matricula);expect(page.locator('.admin-user-list button')).to_have_count(1);page.locator('.admin-user-list button').click();page.get_by_role('button',name='Aprovar cadastro',exact=True).click();expect(page.get_by_text('Cadastro e permissões atualizados.',exact=True)).to_be_visible()
 staff.get_by_label('Matrícula',exact=True).fill(matricula);staff.get_by_label('Senha',exact=True).fill(password);staff.get_by_role('button',name='Entrar no Cyara',exact=True).click();expect(staff.get_by_role('heading',name='Seu almoxarifado')).to_be_visible()
 page.get_by_role('button',name='Redefinir senha',exact=True).click();page.get_by_role('button',name='Gerar senha temporária',exact=True).click();temp=page.get_by_label('Senha temporária',exact=True);expect(temp).to_be_visible();temporary=temp.input_value();assert len(temporary)==16
 staff.reload();expect(staff.get_by_role('heading',name='Bem-vindo ao Cyara')).to_be_visible();staff.get_by_label('Matrícula',exact=True).fill(matricula);staff.get_by_label('Senha',exact=True).fill(temporary);staff.get_by_role('button',name='Entrar no Cyara',exact=True).click();expect(staff.get_by_role('heading',name='Defina sua nova senha',exact=True)).to_be_visible();expect(staff.get_by_role('heading',name='Seu almoxarifado')).to_have_count(0);assert employee.request.get(base+'/api/state').status==403
 next_password=password+' alterada'
 staff.get_by_label('Senha atual',exact=True).fill(temporary);staff.get_by_label('Nova senha',exact=True).fill(next_password);staff.get_by_label('Confirmar nova senha',exact=True).fill(next_password);staff.get_by_role('button',name='Alterar senha',exact=True).click();expect(staff.get_by_role('heading',name='Seu almoxarifado')).to_be_visible()
 page.get_by_role('button',name='Fechar senha',exact=True).click();expect(page.get_by_label('Senha temporária',exact=True)).to_have_count(0)
 for w,h in [(320,720),(375,812),(844,390),(768,1024),(1440,950)]:page.set_viewport_size({'width':w,'height':h});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
 page.set_viewport_size({'width':390,'height':844});page.screenshot(path='work/admin-reset-ui.png',full_page=True)
 page.get_by_role('button',name='Sair da administração',exact=True).click();expect(page.get_by_role('heading',name='Acesso restrito')).to_be_visible();normal.reload();expect(normal.get_by_role('heading',name='Seu almoxarifado')).to_be_visible()
 assert not errors,errors
 print('UI: painel reservado, sessões separadas, cadastro/aprovação, reset, troca obrigatória e 5 tamanhos OK')
 browser.close()
