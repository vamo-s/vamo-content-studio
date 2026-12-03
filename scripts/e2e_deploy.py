"""Prueba de punta a punta contra la app desplegada (corre en GitHub Actions).

Usa la llave temporal CI_KEY (se rota al terminar) para:
  salud profunda -> guion con Workers AI real -> render real -> video descargable (Range + descarga).
Uso: python scripts/e2e_deploy.py https://...workers.dev
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = sys.argv[1].rstrip("/")
KEY = os.environ["CI_KEY"]
H = {"x-ci-key": KEY, "content-type": "application/json", "user-agent": "vamo-e2e"}


def call(method, path, body=None, headers=None, raw=False):
    req = urllib.request.Request(BASE + path, method=method, headers={**H, **(headers or {})},
                                 data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            data = r.read()
            return r.status, dict(r.headers), (data if raw else json.loads(data or b"{}"))
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), (e.read() if raw else json.loads(e.read() or b"{}"))


def mp4_info(b):
    """Lee ancho/alto del track de video (tkhd) y los códecs (stsd) sin ffprobe."""
    import struct
    dims, codecs = [], b""
    def walk(off, end):
        nonlocal codecs
        while off + 8 <= end:
            size, typ = struct.unpack(">I4s", b[off:off + 8])
            hdr = 8
            if size == 1:
                size = struct.unpack(">Q", b[off + 8:off + 16])[0]; hdr = 16
            if size < hdr:
                break
            if typ in (b"moov", b"trak", b"mdia", b"minf", b"stbl"):
                walk(off + hdr, off + size)
            elif typ == b"tkhd":
                w, h = struct.unpack(">II", b[off + size - 8:off + size])
                dims.append((w >> 16, h >> 16))
            elif typ == b"stsd":
                codecs += b[off + hdr + 12:off + hdr + 16]
            off += size
    walk(0, len(b))
    w, h = max(dims) if dims else (0, 0)
    return w, h, codecs


def step(msg):
    print(f"\n== {msg}", flush=True)


for i in range(10):  # el despliegue tarda unos segundos en propagarse
    st, _, d = call("GET", "/api/health")
    if st == 200 and d.get("version") == os.environ.get("GITHUB_SHA", "")[:7]:
        break
    time.sleep(3)
step("Salud")
for i in range(20):  # los secretos recién cargados tardan unos segundos en propagarse
    st, _, d = call("GET", "/api/health?deep=1")
    if "kv" in d:
        break
    time.sleep(5)
print(st, d)
assert st == 200 and d.get("kv") and d.get("ai") and d.get("ghToken") and d.get("ghWorkflow") == 200, "Configuración incompleta"

step("Sin llave -> 401")
req = urllib.request.Request(BASE + "/api/jobs", headers={"user-agent": "vamo-e2e"})
try:
    urllib.request.urlopen(req, timeout=30)
    raise SystemExit("ERROR: /api/jobs respondió sin autenticación")
except urllib.error.HTTPError as e:
    print(e.code)
    assert e.code == 401

step("Guion con Workers AI")
t = time.time()
st, _, d = call("POST", "/api/script", {"topic": "cómo ordenar el escritorio para trabajar mejor desde casa", "tone": "cercano y práctico", "seconds": 30})
print(st, f"{time.time() - t:.1f}s")
assert st == 200, d
script = d["script"]
print(json.dumps(script, ensure_ascii=False, indent=1)[:1500])
assert len(script["scenes"]) >= 3

step("Render en GitHub Actions")
script["source"] += " · prueba de despliegue"
st, _, d = call("POST", "/api/render", {"script": script})
assert st == 200, d
job = d["job"]
print(job["id"], job["status"])
deadline = time.time() + 15 * 60
while time.time() < deadline:
    time.sleep(15)
    st, _, d = call("GET", f"/api/jobs/{job['id']}")
    print(int(time.time() - t), "s", d.get("job", {}).get("status"), flush=True)
    if d["job"]["status"] in ("done", "failed"):
        break
assert d["job"]["status"] == "done", d

step("Video: streaming con Range y descarga")
st, h, _ = call("GET", f"/api/jobs/{job['id']}/video", headers={"range": "bytes=0-1023"}, raw=True)
print(st, h.get("Content-Type"), h.get("Content-Range"))
assert st == 206 and h.get("Content-Type") == "video/mp4"
st, h, data = call("GET", f"/api/jobs/{job['id']}/video?dl=1", raw=True)
print(st, h.get("Content-Disposition"), len(data), "bytes")
assert st == 200 and "attachment" in (h.get("Content-Disposition") or "") and len(data) > 100_000
open("e2e.mp4", "wb").write(data)
w, hh, codecs = mp4_info(data)
print("MP4:", w, "x", hh, codecs)
assert (w, hh) == (1080, 1920) and b"avc1" in codecs and b"mp4a" in codecs
print(f"\nE2E OK en {time.time() - t:.0f}s — {script['title']}")
