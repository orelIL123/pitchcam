# Opens cam.html with a fake camera, runs the half-pitch scan (tapped counter-clockwise on purpose), checks the saved homography.
import subprocess, time, json, os, urllib.request, sys
from playwright.sync_api import sync_playwright
PORT=8097; DATA='/tmp/pc-calib'; subprocess.run(['rm','-rf',DATA])
srv=subprocess.Popen(['node','server.js'],cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),env={**os.environ,'PORT':str(PORT),'DATA_DIR':DATA}); time.sleep(1)
def api(p,d=None): return json.loads(urllib.request.urlopen(urllib.request.Request(f'http://localhost:{PORT}{p}',data=d,method='POST' if d is not None else 'GET')).read())
try:
    g=api('/api/games',b'{}')['id']
    with sync_playwright() as p:
        b=p.chromium.launch(args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'])
        pg=b.new_context(permissions=['camera','microphone'],viewport={'width':844,'height':390}).new_page()
        errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto(f'http://localhost:{PORT}/cam.html?g={g}'); pg.click('#btnStart'); time.sleep(3)
        pg.click('#btnCal'); time.sleep(0.5); pg.click('#calModes button[data-mode=half1]')
        box=pg.locator('#calc').bounding_box(); fw,fh=pg.evaluate('[fw,fh]'); PAD=0.15
        scale=min(box['width']/(fw*1.3),box['height']/(fh*1.3)); ox=(box['width']-fw*1.3*scale)/2; oy=(box['height']-fh*1.3*scale)/2
        # counter-clockwise on screen, one corner slightly outside the frame (x=-0.05)
        taps=[(0.2,0.35),(-0.05,0.9),(0.95,0.85),(0.7,0.3)]
        for (nx,ny) in taps: pg.mouse.click(box['x']+ox+(nx+PAD)*fw*scale, box['y']+oy+(ny+PAD)*fh*scale); time.sleep(0.2)
        ok_visible=pg.is_visible('#calOk'); msg=pg.inner_text('#calmsg'); pg.screenshot(path='/tmp/calib.png')
        pg.click('#calOk'); time.sleep(1); b.close()
    cal=list(api(f'/api/g/{g}')['calibration'].values())[0]; H=cal['H']
    def pr(u,v): w=H[6]*u+H[7]*v+H[8]; return ((H[0]*u+H[1]*v+H[2])/w,(H[3]*u+H[4]*v+H[5])/w)
    err=max(abs(a-c)+abs(bb-d) for (u,v),(c,d) in zip(cal['pitch'],cal['img']) for a,bb in [pr(u,v)])
    area=sum(cal['img'][i][0]*cal['img'][(i+1)%4][1]-cal['img'][(i+1)%4][0]*cal['img'][i][1] for i in range(4))
    print('mode',cal['mode'],'| ok button',ok_visible,'| reprojection err',round(err,6),'| clockwise',area>0,'| outside-frame point kept',min(p[0] for p in cal['img'])<0,'| errors',errs)
    print('msg:',msg)
    ok = ok_visible and err<1e-6 and area>0 and cal['mode']=='half1' and not errs
    print('CALIB TEST','OK' if ok else 'FAIL'); sys.exit(0 if ok else 1)
finally: srv.kill()
