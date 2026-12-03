"""Arma las notas del Release (texto listo para copiar en cada red)."""
import json, sys
m = json.load(open(sys.argv[1], encoding="utf-8"))
tags = " ".join(m["hashtags"])
v = m["video"]
print(f"""## {m['title']}

**Descripción para publicar**

{m['description']}

{tags}

---
- Video: {v['width']}x{v['height']}, {v['duration_s']} s
- Guion: {m['script_source']}
- Render: {m['render']['seconds']} s · costo USD {m['cost_usd']}
- Estado: NO publicado (se publica a mano, con autorización)
""")
