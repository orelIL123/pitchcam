# Drives the real cam.html in headless Chromium with a fake camera, records ~25s, checks segments arrive on the server.
import subprocess, time, json, os, urllib.request, sys
from playwright.sync_api import sync_playwright
PORT=8098; DATA='/home/claude/pitchcam/tmp-data2'
subprocess.run(['rm','-rf',DATA])
srv=subprocess.Popen(['node','server.js'],cwd='/home/claude/pitchcam',env={**os.environ,'PORT':str(PORT),'DATA_DIR':DATA})
time.sleep(1)
def api(p,data=None):
    req=urllib.request.Request(f'http://localhost:{PORT}{p}',data=data,method='POST' if data is not None else 'GET')
    return json.loads(urllib.request.urlopen(req).read())
try:
    g=api('/api/games',b'{"name":"t"}')['id']
    with sync_playwright() as p:
        b=p.chromium.launch(args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'])
        pg=b.new_context(permissions=['camera','microphone']).new_page()
        logs=[]; pg.on('console',lambda m:logs.append(m.text)); pg.on('pageerror',lambda e:logs.append('ERR '+str(e)))
        pg.goto(f'http://localhost:{PORT}/cam.html?g={g}')
        pg.click('#btnStart'); time.sleep(26)
        print('status:',pg.inner_text('#cLabel'),'|',pg.inner_text('#cUp'),'|',pg.inner_text('#cQ'),'|',pg.inner_text('#cTime'))
        pg.once('dialog',lambda d:d.accept()); pg.click('#btnStop'); time.sleep(4)
        print('after stop:',pg.inner_text('#title'))
        b.close(); open('/tmp/lastgame','w').write(g)
    m=api(f'/api/g/{g}'); segs=m['cams'][0]['segs']
    print('server segments:',[(s['i'],s['file'],s['bytes'],round(s['d'])) for s in segs]); print('logs',logs[:5])
    ok=len(segs)>=3 and all(s['bytes']>5000 for s in segs)
    print('BROWSER TEST', 'OK' if ok else 'FAIL'); sys.exit(0 if ok else 1)
finally: srv.kill()
