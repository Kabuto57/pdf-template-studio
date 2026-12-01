#!/usr/bin/env python3
"""For tests/smartform-parity.test.ts: builds every form, and the one-PDF main menu, with lc-form's own Python (read only).

    <python with pikepdf> tests/support/lc-build.py <lc-form folder> <output folder>

Writes <output>/<form file>.pdf (pdf_writer.build, as `python build.py` makes it) and <output>/main-menu.pdf (build_all.py, with its
output moved here: nothing is written inside lc-form). Same order of forms as the Studio's list (src/canvas/smartforms.json).
"""
import importlib.util
import os
import sys

lc, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
os.chdir(lc)
sys.path[:0] = [lc, os.path.join(lc, "forms")]
sys.dont_write_bytecode = True
import build_all
import pdf_writer
from build import load_form

os.makedirs(out, exist_ok=True)
for name in sorted(os.listdir(os.path.join(lc, "forms"))):
    if not name.endswith("_form.py") or name == "example_form.py":
        continue
    spec = load_form(name)
    with open(os.path.join(out, name[:-3] + ".pdf"), "wb") as f:
        f.write(pdf_writer.build(spec.FORM, spec.DEFAULTS))
build_all.OUT = os.path.join(out, "main-menu.pdf")
build_all.main()
