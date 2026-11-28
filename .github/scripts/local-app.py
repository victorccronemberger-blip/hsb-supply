from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
import requests
class Proxy(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(Path('frontend').resolve()),**kwargs)
 def log_message(self,*args):pass
 def do_GET(self):
  if self.path.startswith('/api/') or self.path in ['/login','/logout']:return self.proxy()
  super().do_GET()
 def do_POST(self):return self.proxy()
 def proxy(self):
  data=self.rfile.read(int(self.headers.get('Content-Length',0)))
  headers={k:v for k,v in self.headers.items() if k.lower() not in ['host','connection','content-length','accept-encoding']}
  r=requests.request(self.command,'http://127.0.0.1:31853'+self.path,headers=headers,data=data,timeout=35,allow_redirects=False)
  self.send_response(r.status_code)
  for k,v in r.headers.items():
   if k.lower() not in ['connection','content-length','content-encoding','transfer-encoding']:self.send_header(k,v)
  self.send_header('Content-Length',str(len(r.content)));self.end_headers();self.wfile.write(r.content)
ThreadingHTTPServer(('127.0.0.1',31855),Proxy).serve_forever()
