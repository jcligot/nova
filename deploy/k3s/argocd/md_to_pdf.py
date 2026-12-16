#!/usr/bin/env python3
"""Convert a Markdown file to a styled PDF.

Pipeline:
    markdown (GFM-ish) -> HTML (with fenced code, tables, TOC, anchors)
                       -> WeasyPrint -> PDF (Paged Media CSS).

Usage:
    python md_to_pdf.py <input.md> <output.pdf>
"""
from __future__ import annotations

import sys
from pathlib import Path

import markdown
from weasyprint import HTML, CSS


CSS_STYLES = """
@page {
    size: A4;
    margin: 1.8cm 1.6cm 2.2cm 1.6cm;
    @bottom-right {
        content: counter(page) " / " counter(pages);
        font-family: -apple-system, "Segoe UI", Roboto, sans-serif;
        font-size: 9pt;
        color: #888;
    }
    @bottom-left {
        content: "Annumica — ArgoCD + Zot";
        font-family: -apple-system, "Segoe UI", Roboto, sans-serif;
        font-size: 9pt;
        color: #888;
    }
}

@page :first {
    @bottom-left { content: ""; }
    @bottom-right { content: ""; }
}

body {
    font-family: -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 10.5pt;
    line-height: 1.55;
    color: #1f2328;
}

h1, h2, h3, h4, h5, h6 {
    font-weight: 600;
    color: #0d1117;
    margin-top: 1.4em;
    margin-bottom: 0.5em;
    line-height: 1.2;
    page-break-after: avoid;
}

h1 {
    font-size: 22pt;
    border-bottom: 2px solid #0969da;
    padding-bottom: 0.3em;
    color: #0969da;
}

h2 {
    font-size: 15pt;
    border-bottom: 1px solid #d0d7de;
    padding-bottom: 0.2em;
    margin-top: 1.6em;
}

h3 { font-size: 12.5pt; }
h4 { font-size: 11pt; }

h1 + h2,
h2 + h3 { margin-top: 0.4em; }

p, li {
    margin: 0.4em 0;
    text-align: justify;
}

a {
    color: #0969da;
    text-decoration: none;
    word-break: break-word;
}

code {
    font-family: "Cascadia Code", "Fira Code", "JetBrains Mono", Consolas, Menlo, monospace;
    font-size: 9pt;
    background: #f6f8fa;
    padding: 1px 4px;
    border-radius: 3px;
    border: 1px solid #d0d7de;
    color: #cf222e;
}

pre {
    background: #f6f8fa;
    border: 1px solid #d0d7de;
    border-radius: 6px;
    padding: 0.7em 0.9em;
    overflow-x: hidden;
    font-size: 8.5pt;
    line-height: 1.4;
    page-break-inside: avoid;
    margin: 0.6em 0;
}

pre code {
    background: transparent;
    border: 0;
    padding: 0;
    color: #1f2328;
    white-space: pre-wrap;
    word-break: break-all;
    font-size: inherit;
}

table {
    border-collapse: collapse;
    width: 100%;
    margin: 0.7em 0;
    font-size: 9.5pt;
    page-break-inside: avoid;
}

th, td {
    border: 1px solid #d0d7de;
    padding: 6px 9px;
    text-align: left;
    vertical-align: top;
}

th {
    background: #f6f8fa;
    font-weight: 600;
}

tr:nth-child(even) td {
    background: #fbfcfd;
}

blockquote {
    border-left: 4px solid #d0d7de;
    background: #f6f8fa;
    margin: 0.6em 0;
    padding: 0.4em 0.9em;
    color: #57606a;
}

blockquote p { margin: 0.2em 0; }

ul, ol {
    margin: 0.4em 0;
    padding-left: 1.4em;
}

hr {
    border: 0;
    border-top: 1px solid #d0d7de;
    margin: 1.2em 0;
}

/* The first heading is rendered as a cover-ish title block. */
h1:first-of-type {
    margin-top: 0;
    text-align: center;
    font-size: 26pt;
}

/* Avoid orphan first lines of headings on the next page. */
h2, h3 { break-after: avoid; }
"""


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 64

    src = Path(sys.argv[1]).resolve()
    dst = Path(sys.argv[2]).resolve()
    if not src.is_file():
        print(f"[error] not a file: {src}", file=sys.stderr)
        return 66

    text = src.read_text(encoding="utf-8")

    html_body = markdown.markdown(
        text,
        extensions=[
            "fenced_code",
            "tables",
            "toc",
            "sane_lists",
            "attr_list",
            "admonition",
            "codehilite",
        ],
        extension_configs={
            "codehilite": {"noclasses": True, "css_class": "highlight"},
            "toc": {"permalink": False},
        },
        output_format="html5",
    )

    html_doc = (
        "<!doctype html><html lang=\"fr\"><head><meta charset=\"utf-8\">"
        "<title>Annumica — Déploiement ArgoCD + Zot</title>"
        "</head><body>" + html_body + "</body></html>"
    )

    HTML(string=html_doc, base_url=str(src.parent)).write_pdf(
        str(dst), stylesheets=[CSS(string=CSS_STYLES)]
    )

    size_kb = dst.stat().st_size / 1024
    print(f"[ok] wrote {dst}  ({size_kb:.1f} KiB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
