"""Affiche les sorties texte d'un notebook exécuté (pour vérification)."""
import sys, json, re
nb = json.load(open(sys.argv[1], encoding="utf-8"))
maxlen = int(sys.argv[2]) if len(sys.argv) > 2 else 2500
for i, c in enumerate(nb["cells"]):
    if c["cell_type"] != "code":
        continue
    out = []
    for o in c.get("outputs", []):
        if o.get("output_type") == "stream":
            out.append("".join(o["text"]))
        elif o.get("output_type") in ("execute_result", "display_data"):
            d = o.get("data", {})
            if "text/plain" in d:
                out.append("".join(d["text/plain"]))
            if "image/png" in d:
                out.append("[IMAGE]")
        elif o.get("output_type") == "error":
            out.append("ERROR " + o["ename"] + ": " + o["evalue"])
    s = re.sub(r"\x1b\[[0-9;]*m", "", "\n".join(out))
    s = "\n".join(l for l in s.split("\n") if "Stage" not in l and "WARN" not in l)
    if s.strip():
        print(f"----- cellule {i}\n{s[:maxlen]}")
