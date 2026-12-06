#!/usr/bin/env python3
# 最小的 VNC（RFB 3.8）截圖：連上不需密碼的 VNC，要一張完整畫面，存成 PPM。只讀不送任何輸入。
# 業主版-FR-027：檢查收款機畫面通道用。用法：rfbgrab.py 主機或unix:路徑 [埠] 輸出.ppm
import socket, struct, sys

def recvn(s, n):
    b = b''
    while len(b) < n:
        c = s.recv(n - len(b))
        if not c:
            raise EOFError('連線中斷')
        b += c
    return b

def grab(target, port, out):
    if target.startswith('unix:'):
        s = socket.socket(socket.AF_UNIX); s.connect(target[5:])
    else:
        s = socket.create_connection((target, int(port)))
    recvn(s, 12); s.sendall(b'RFB 003.008\n')
    n = recvn(s, 1)[0]
    types = recvn(s, n)
    if 1 not in types:
        raise SystemExit('對方要密碼，這個工具只接受無密碼的通道')
    s.sendall(b'\x01')
    if struct.unpack('>I', recvn(s, 4))[0] != 0:
        raise SystemExit('握手失敗')
    s.sendall(b'\x01')  # 共用連線，不踢掉別人
    w, h = struct.unpack('>HH', recvn(s, 4)); recvn(s, 16)
    recvn(s, struct.unpack('>I', recvn(s, 4))[0])
    # 32 位元、小端、紅綠藍各 8 位元
    s.sendall(b'\x00\x00\x00\x00' + struct.pack('>BBBBHHHBBB3x', 32, 24, 0, 1, 255, 255, 255, 16, 8, 0))
    s.sendall(struct.pack('>BBH', 2, 0, 1) + struct.pack('>i', 0))  # 只要 raw
    s.sendall(struct.pack('>BBHHHH', 3, 0, 0, 0, w, h))
    fb = bytearray(w * h * 3)
    while True:
        t = recvn(s, 1)[0]
        if t != 0:  # 只處理畫面更新
            raise SystemExit(f'意外的訊息 {t}')
        recvn(s, 1); nr = struct.unpack('>H', recvn(s, 2))[0]
        for _ in range(nr):
            x, y, rw, rh, enc = struct.unpack('>HHHHi', recvn(s, 12))
            if enc != 0:
                raise SystemExit(f'不支援的編碼 {enc}')
            data = recvn(s, rw * rh * 4)
            for r in range(rh):
                row = data[r * rw * 4:(r + 1) * rw * 4]
                o = ((y + r) * w + x) * 3
                fb[o:o + rw * 3] = bytes(b for i in range(rw) for b in (row[i*4+2], row[i*4+1], row[i*4]))
        break
    open(out, 'wb').write(b'P6\n%d %d\n255\n' % (w, h) + fb)
    print(out, w, h)

if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0].startswith('unix:'):
        grab(a[0], 0, a[1])
    else:
        grab(a[0], a[1], a[2])
