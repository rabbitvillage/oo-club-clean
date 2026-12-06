#!/usr/bin/env python3
# 從主機點收款機 VM 110 的畫面（業主版-FR-027 安裝與設定用）：經 QEMU 的 QMP 送觸控板的絕對座標。
# 用法：tap.py X Y [W H]   X、Y 是截圖上的像素；W、H 是截圖大小（預設 1280 800）
#       tap.py drag X1 Y1 X2 Y2 [W H]
import json, socket, sys, time

SOCK = '/var/run/qemu-server/110.qmp'

def qmp():
    s = socket.socket(socket.AF_UNIX); s.connect(SOCK); f = s.makefile('rw')
    f.readline()
    def cmd(c, a=None):
        f.write(json.dumps({'execute': c, **({'arguments': a} if a else {})}) + '\n'); f.flush()
        while True:
            r = json.loads(f.readline())
            if 'return' in r or 'error' in r: return r
    cmd('qmp_capabilities')
    return cmd

def ev(cmd, events):
    r = cmd('input-send-event', {'events': events})
    if 'error' in r: sys.exit(r['error'])

def at(x, y, W, H):
    return [{'type': 'abs', 'data': {'axis': 'x', 'value': int(x * 32767 / W)}},
            {'type': 'abs', 'data': {'axis': 'y', 'value': int(y * 32767 / H)}}]

def btn(down):
    return [{'type': 'btn', 'data': {'down': down, 'button': 'left'}}]

a = sys.argv[1:]
cmd = qmp()
if a[0] == 'drag':
    x1, y1, x2, y2 = map(float, a[1:5]); W, H = (map(float, a[5:7]) if len(a) >= 7 else (1280, 800))
    ev(cmd, at(x1, y1, W, H)); time.sleep(0.05); ev(cmd, btn(True))
    for i in range(1, 21):
        ev(cmd, at(x1 + (x2 - x1) * i / 20, y1 + (y2 - y1) * i / 20, W, H)); time.sleep(0.02)
    ev(cmd, btn(False))
else:
    x, y = map(float, a[:2]); W, H = (map(float, a[2:4]) if len(a) >= 4 else (1280, 800))
    ev(cmd, at(x, y, W, H)); time.sleep(0.05); ev(cmd, btn(True)); time.sleep(0.08); ev(cmd, btn(False))
