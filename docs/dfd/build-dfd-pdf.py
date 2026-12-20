"""Build 04-DFD.html from 04-DFD.md (for printing to PDF with Word).

Run from docs/dfd/:  python build-dfd-pdf.py
Then run make-dfd-pdf.ps1 to export the PDF.
"""
import html
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))

with open(os.path.join(HERE, "04-DFD.md"), "r", encoding="utf-8") as f:
    md = f.read()


def inline(text):
    text = html.escape(text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"`(.+?)`", r"<span class='code'>\1</span>", text)
    return text


lines = md.split("\n")
out = []
i = 0
n = len(lines)


def fig_html(src, alt):
    # Figure 4 gets its own page; a bit narrower than Figure 3 so the picture and
    # its caption fit on one page (no caption pushed alone to the next page)
    level1 = "Level 1" in alt
    brk = " page-break-before:always;" if level1 else ""
    w = 880 if level1 else 950
    return ("<p class='fig' style='%s'><img src='%s' width='%d'/></p>"
            "<p class='cap' style='text-align:center; margin-top:2pt'><i>%s</i></p>") % (brk, src, w, alt)


def fig_img(name, alt):
    return fig_html("figures/" + name, alt)


while i < n:
    line = lines[i].rstrip()

    # code fence (mermaid diagrams -> use the generated PNG pictures)
    if line.startswith("```"):
        block = []
        i += 1
        while i < n and not lines[i].startswith("```"):
            block.append(lines[i])
            i += 1
        i += 1
        body = "\n".join(block)
        if "flowchart" in body:
            if "Authenticator" in body and "AA[" in body:
                out.append(fig_img("Figure-3-Context-Diagram.png",
                                   "Figure 3. Context Diagram"))
            else:
                out.append(fig_img("Figure-4-DFD-Level-1.png",
                                   "Figure 4. DFD Level 1"))
        continue

    # table
    if line.startswith("|") and i + 1 < n and re.match(r"^\|[\s:|-]+\|$", lines[i + 1].strip()):
        rows = []
        while i < n and lines[i].strip().startswith("|"):
            rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
            i += 1
        out.append("<table border='1' cellspacing='0' cellpadding='5'>")
        out.append("<tr class='head'>" + "".join(
            "<td><b>%s</b></td>" % inline(c) for c in rows[0]) + "</tr>")
        for r in rows[2:]:
            out.append("<tr>" + "".join("<td>%s</td>" % inline(c) for c in r) + "</tr>")
        out.append("</table>")
        continue

    # heading
    m = re.match(r"^(#{1,4})\s+(.*)$", line)
    if m:
        lv = len(m.group(1))
        brk = ""
        if lv == 3 and m.group(2).startswith("2.1"):
            brk = " style='page-break-before:always'"
        if lv == 2 and m.group(2).startswith("2."):
            brk = " style='page-break-before:always'"
        out.append("<h%d%s>%s</h%d>" % (lv, brk, inline(m.group(2)), lv))
        i += 1
        continue

    # markdown image -> picture + caption
    m = re.match(r"^!\[(.*?)\]\((.*?)\)\s*$", line.strip())
    if m:
        out.append(fig_html(m.group(2), inline(m.group(1))))
        i += 1
        continue

    # horizontal rule
    if line.strip() == "---":
        out.append("<hr/>")
        i += 1
        continue

    # blockquote
    if line.startswith(">"):
        q = []
        while i < n and lines[i].startswith(">"):
            q.append(lines[i].lstrip(">").strip())
            i += 1
        out.append("<blockquote>%s</blockquote>" % inline(" ".join(q)))
        continue

    # unordered list
    if line.startswith("- "):
        out.append("<ul>")
        while i < n and lines[i].lstrip().startswith("- "):
            item = lines[i].lstrip()[2:].strip()
            i += 1
            # joined continuation lines (indented)
            while i < n and lines[i].startswith("  ") and lines[i].strip() and \
                    not lines[i].lstrip().startswith("- "):
                item += " " + lines[i].strip()
                i += 1
            out.append("<li>%s</li>" % inline(item))
        out.append("</ul>")
        continue

    # ordered list
    if re.match(r"^\d+\.\s", line):
        out.append("<ol>")
        while i < n and re.match(r"^\d+\.\s", lines[i]):
            item = re.sub(r"^\d+\.\s+", "", lines[i]).strip()
            i += 1
            while i < n and lines[i].startswith("  ") and lines[i].strip() and \
                    not re.match(r"^\d+\.\s", lines[i].strip()):
                item += " " + lines[i].strip()
                i += 1
            out.append("<li>%s</li>" % inline(item))
        out.append("</ol>")
        continue

    # paragraph
    if line.strip():
        p = [line.strip()]
        i += 1
        while i < n and lines[i].strip() and not re.match(
                r"^(#|```|\||>|-\s|\d+\.\s|---)", lines[i]):
            p.append(lines[i].strip())
            i += 1
        out.append("<p>%s</p>" % inline(" ".join(p)))
        continue

    i += 1

page = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>RydeHaul - Data Flow Diagram (DFD)</title>
<style>
body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; color: #111; }
h1 { font-size: 20pt; color: #B45309; }
h2 { font-size: 15pt; color: #B45309; border-bottom: 1px solid #B45309; }
h3 { font-size: 12.5pt; color: #1F2937; }
table { border-collapse: collapse; width: 100%%; font-size: 9pt; margin: 6pt 0; }
td { border: 1px solid #888; vertical-align: top; }
tr.head td { background: #FDE8C8; }
.code { font-family: Consolas, monospace; font-size: 9.5pt; }
p.fig { text-align: center; }
blockquote { margin-left: 18pt; color: #333; font-style: italic; }
</style></head><body>
%s
</body></html>""" % "\n".join(out)

dest = os.path.join(HERE, "04-DFD.html")
with open(dest, "w", encoding="utf-8") as f:
    f.write(page)
print("HTML OK:", dest)
