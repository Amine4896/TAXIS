"""Convertit un script au format 'percent' (# %% / # %% [markdown]) en notebook Jupyter."""
import sys
import nbformat as nbf


def convert(src, dst):
    cells, kind, buf = [], None, []

    def flush():
        if kind is None:
            return
        text = "\n".join(buf).strip("\n")
        if not text:
            return
        if kind == "md":
            text = "\n".join(l[2:] if l.startswith("# ") else (l[1:] if l.startswith("#") else l)
                             for l in text.split("\n"))
            cells.append(nbf.v4.new_markdown_cell(text))
        else:
            cells.append(nbf.v4.new_code_cell(text))

    for line in open(src, encoding="utf-8").read().split("\n"):
        if line.startswith("# %%"):
            flush()
            kind, buf = ("md" if "[markdown]" in line else "code"), []
        else:
            buf.append(line)
    flush()
    nb = nbf.v4.new_notebook(cells=cells)
    nb.metadata["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
    nbf.write(nb, dst)
    print("ok", dst, len(cells), "cellules")


if __name__ == "__main__":
    convert(sys.argv[1], sys.argv[2])
