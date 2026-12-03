"""Prepara la cuenta de Cloudflare para el despliegue (idempotente).

- Verifica el token.
- Se asegura de que exista un subdominio workers.dev (lo crea si falta).
- Se asegura de que exista el namespace KV "vamo-content-studio".
- Escribe web/wrangler.jsonc a partir de la plantilla.
Imprime en GITHUB_OUTPUT: url=https://vamo-content-studio.<sub>.workers.dev
No imprime ningún secreto.
"""
import json
import os
import secrets
import sys
import urllib.error
import urllib.request

TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
ACC = os.environ["CLOUDFLARE_ACCOUNT_ID"].strip()
API = "https://api.cloudflare.com/client/v4"
WORKER = "vamo-content-studio"


def cf(method, path, body=None):
    req = urllib.request.Request(API + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"authorization": f"Bearer {TOKEN}", "content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.load(e)
        except Exception:
            return e.code, {}


def fail(msg):
    print(f"::error::{msg}")
    sys.exit(1)


st, d = cf("GET", f"/accounts/{ACC}/workers/scripts")
if st != 200:
    errs = "; ".join(e.get("message", "") for e in d.get("errors", []))
    fail(f"El token de Cloudflare no puede administrar Workers en esa cuenta ({st}): {errs}. "
         "Revisá que el token use la plantilla 'Edit Cloudflare Workers' y que CLOUDFLARE_ACCOUNT_ID sea correcto.")
print("Token de Cloudflare: OK")

st, d = cf("GET", f"/accounts/{ACC}/workers/subdomain")
sub = (d.get("result") or {}).get("subdomain") if st == 200 else None
if not sub:
    for cand in ["vamo-s", "vamo-studio", "vamo-content", f"vamo-{secrets.token_hex(3)}"]:
        st, d = cf("PUT", f"/accounts/{ACC}/workers/subdomain", {"subdomain": cand})
        if st == 200:
            sub = cand
            break
    if not sub:
        fail("No se pudo crear el subdominio workers.dev: " + json.dumps(d.get("errors")))
print(f"Subdominio workers.dev: {sub}")

st, d = cf("GET", f"/accounts/{ACC}/storage/kv/namespaces?per_page=100")
if st != 200:
    fail("El token no puede leer KV (permiso 'Workers KV Storage: Edit').")
ns = next((n for n in d["result"] if n["title"] == WORKER), None)
if not ns:
    st, d = cf("POST", f"/accounts/{ACC}/storage/kv/namespaces", {"title": WORKER})
    if st != 200:
        fail("No se pudo crear el namespace KV: " + json.dumps(d.get("errors")))
    ns = d["result"]
print("KV: OK")

root = os.path.join(os.path.dirname(__file__), "..", "web")
tpl = open(os.path.join(root, "wrangler.template.jsonc"), encoding="utf-8").read()
cfg = tpl.replace("__KV_ID__", ns["id"]).replace("__VERSION__", os.environ.get("GITHUB_SHA", "dev")[:7])
open(os.path.join(root, "wrangler.jsonc"), "w", encoding="utf-8").write(cfg)

url = f"https://{WORKER}.{sub}.workers.dev"
with open(os.environ.get("GITHUB_OUTPUT", "/dev/null"), "a") as f:
    f.write(f"url={url}\n")
print(f"URL: {url}")
