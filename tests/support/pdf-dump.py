#!/usr/bin/env python3
"""For tests/smartform-parity.test.ts: what matters about a smart-form PDF, as JSON, the same way for any PDF.

    <python with pikepdf> tests/support/pdf-dump.py <pdf> [<pdf> ...]     prints {"<pdf path>": {...}, ...}

Pages (the page tree, then the hidden page templates by name) with the text they draw and their links; every field by its full name
(type, flags, MaxLen, value, options, tooltip, events) with its boxes (page, rect, flags, look, click and event scripts, the names of its
appearances and a digest of how each looks); the document scripts, the before-save / before-print warnings, the outline, the stored
description of the form. Numbers are left as they are: the test compares them to 0.15 point. A page's drawing is its list of operations (operator, then its
operands: numbers, names, texts), so lines, fills, colours, fonts and where text sits are compared too.
"""
import hashlib
import json
import re
import sys
import zlib

import pikepdf
from pikepdf import Name


def text_of(obj):
    """A script or string object as text (a string, or a stream that may be compressed)."""
    if obj is None:
        return None
    if isinstance(obj, pikepdf.Stream):
        return obj.read_bytes().decode("latin-1")
    return str(obj)


def number(n):
    return round(float(n), 4)


def action(a):
    if a is None:
        return None
    kind = str(a.get("/S"))
    if kind == "/JavaScript":
        return {"js": text_of(a.get("/JS"))}
    return {"kind": kind}


def look(d):
    return {k: ([number(x) for x in v] if isinstance(v, pikepdf.Array) else str(v)) for k, v in dict(d or {}).items()} if d is not None else None


def appearance(ap):
    """The names of a widget's appearances and a short digest of how each draws (state -> digest)."""
    out = {}
    for which in ("/N", "/D"):
        entry = ap.get(which) if ap is not None else None
        if entry is None:
            continue
        if isinstance(entry, pikepdf.Stream):
            out[which] = hashlib.md5(entry.read_bytes()).hexdigest()[:10]
        else:
            out[which] = {k: hashlib.md5(v.read_bytes()).hexdigest()[:10] for k, v in sorted(entry.items())}
    return out


TOKEN = re.compile(rb"\((?:[^()\\]|\\.)*\)|/[^\s/\[\]()]+|[-+]?\d*\.?\d+|\[|\]|[A-Za-z*'\"]+", re.S)


def operations(data):
    """A page's drawing as [operator, operand, ...] lists: numbers as numbers, texts as text."""
    out, operands = [], []
    for t in TOKEN.findall(data):
        if re.fullmatch(rb"[-+]?\d*\.?\d+", t):
            operands.append(float(t))
        elif t[:1] in (b"(", b"/", b"[", b"]"):
            operands.append(t.decode("cp1252", "replace"))
        else:
            out.append([t.decode()] + operands)
            operands = []
    return out


def dump(path):
    pdf = pikepdf.open(path)
    labels = {}
    for i, page in enumerate(pdf.pages):
        labels[page.obj.objgen] = f"page {i}"
    templates = {}
    names = pdf.Root.get("/Names")
    tnames = names.get("/Templates") if names is not None else None
    if tnames is not None:
        items = list(tnames.Names)
        for n, p in zip(items[0::2], items[1::2]):
            labels[p.objgen] = f"template {n}"
            templates[str(n)] = p

    def page_info(page):
        content = page.get("/Contents")
        ops = b" ".join(c.read_bytes() for c in (content if isinstance(content, pikepdf.Array) else [content])) if content is not None else b""
        text = [t.replace("\\(", "(").replace("\\)", ")").replace("\\\\", "\\") for t in re.findall(r"\(((?:[^()\\]|\\.)*)\) Tj", ops.decode("cp1252", "replace"))]
        links = []
        for a in page.get("/Annots") or []:
            if a.get("/Subtype") == Name.Link:
                act = {"goto": labels.get(a.A.D[0].objgen, "?")} if a.A.get("/S") == Name.GoTo else action(a.get("/A"))
                links.append({"rect": [number(x) for x in a.Rect], "action": act})
        return {"type": str(page.get("/Type")), "media": [number(x) for x in page.MediaBox], "text": text, "draw": operations(ops),
                "open": action(page.get("/AA", {}).get("/O")) if page.get("/AA") is not None else None, "links": links}

    pages = [page_info(p.obj) for p in pdf.pages]
    tmpl = {n: page_info(p) for n, p in sorted(templates.items())}

    fields = {}

    def walk(field, prefix):
        name = prefix + str(field["/T"]) if "/T" in field else prefix.rstrip(".")
        kids = list(field.get("/Kids") or [])
        if "/FT" not in field and kids and all("/T" in k or "/Kids" in k for k in kids):
            for k in kids:
                walk(k, name + ".")
            return
        widgets = kids if kids else [field]
        info = {"type": str(field.get("/FT")), "flags": int(field.get("/Ff", 0)),
                "maxlen": int(field["/MaxLen"]) if "/MaxLen" in field else None,
                "value": str(field["/V"]) if "/V" in field else None, "default": str(field["/DV"]) if "/DV" in field else None,
                "options": [(str(o[0]), str(o[1])) if isinstance(o, pikepdf.Array) else str(o) for o in field["/Opt"]] if "/Opt" in field else None,
                "tooltip": str(field["/TU"]) if "/TU" in field else None, "da": str(field["/DA"]) if "/DA" in field else None,
                "events": {k: text_of(v.get("/JS")) for k, v in field["/AA"].items()} if "/AA" in field else None, "widgets": []}
        for w in widgets:
            info["widgets"].append({
                "page": labels.get(w.P.objgen, "?") if "/P" in w else "?", "rect": [number(x) for x in w.Rect], "f": int(w.get("/F", 0)),
                "mk": look(w.get("/MK")), "bs": look(w.get("/BS")), "state": str(w["/AS"]) if "/AS" in w else None,
                "click": text_of(w.A.get("/JS")) if "/A" in w else None,
                "events": {k: text_of(v.get("/JS")) for k, v in w["/AA"].items()} if "/AA" in w else None,
                "ap": appearance(w.get("/AP"))})
        fields[name] = info

    acro = pdf.Root.get("/AcroForm")
    for f in acro.Fields:
        walk(f, "")

    scripts = {}
    if names is not None and "/JavaScript" in names:
        items = list(names.JavaScript.Names)
        scripts = {str(n): text_of(a.get("/JS")) for n, a in zip(items[0::2], items[1::2])}
    outline = [{"title": str(i.title), "action": text_of(i.action.get("/JS")) if i.action is not None else None} for i in pdf.open_outline().root]
    stored = pdf.Root.get("/FormTemplate")
    return {
        "pages": pages, "templates": tmpl, "fields": fields, "scripts": scripts,
        "before": {k: text_of(v.get("/JS")) for k, v in pdf.Root["/AA"].items()} if "/AA" in pdf.Root else None,
        "acroform": {"da": str(acro.DA), "co": [str(c.T) for c in acro.get("/CO", [])], "dr": sorted(acro.DR.Font.keys())},
        "outline": outline, "info": {k: str(v) for k, v in pdf.docinfo.items()}, "pageMode": str(pdf.Root.get("/PageMode")),
        "stored": json.loads(zlib.decompress(stored.read_raw_bytes()) if stored is not None else "null"),
        "problems": pdf.check_pdf_syntax()}


json.dump({p: dump(p) for p in sys.argv[1:]}, sys.stdout, ensure_ascii=False, separators=(",", ":"))
