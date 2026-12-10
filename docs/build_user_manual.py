#!/usr/bin/env python3
"""Build Discenda's illustrated user manual PDF from USER-MANUAL.md.

Requires reportlab (pip install reportlab). Run from any directory:
    python docs/build_user_manual.py
All image paths are relative to this script, so the build is reproducible offline.
"""
from __future__ import annotations

import html
import re
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, Flowable, Frame, Image, KeepTogether, PageBreak,
    PageTemplate, Paragraph, Spacer, Table, TableStyle,
)
from reportlab.platypus.tableofcontents import TableOfContents

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "USER-MANUAL.md"
OUTPUT = ROOT / "Discenda_User_Manual.pdf"
ASSETS = ROOT / "manual-assets"

FONT_DIR = Path("/usr/share/fonts/truetype/dejavu")
FONT_FILES = {
    "Discenda": "DejaVuSans.ttf",
    "Discenda-Bold": "DejaVuSans-Bold.ttf",
    "Discenda-Italic": "DejaVuSans.ttf",
    "Discenda-BoldItalic": "DejaVuSans-Bold.ttf",
    "Discenda-Mono": "DejaVuSansMono.ttf",
}
missing_fonts = sorted({filename for filename in FONT_FILES.values() if not (FONT_DIR / filename).exists()})
if missing_fonts:
    raise SystemExit(
        "Install reportlab and the DejaVu Sans fonts (for example, Debian/Ubuntu: "
        "apt install python3-reportlab fonts-dejavu-core) before building this PDF."
    )
for name, filename in FONT_FILES.items():
    pdfmetrics.registerFont(TTFont(name, str(FONT_DIR / filename)))
pdfmetrics.registerFontFamily(
    "Discenda", normal="Discenda", bold="Discenda-Bold",
    italic="Discenda-Italic", boldItalic="Discenda-BoldItalic",
)

NAVY = colors.HexColor("#17324D")
BLUE = colors.HexColor("#2167A5")
PALE = colors.HexColor("#EEF5FA")
INK = colors.HexColor("#202A35")
MUTED = colors.HexColor("#586675")
LINE = colors.HexColor("#D7E0E8")

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(
    "ManualTitle", parent=styles["Title"], fontName="Discenda-Bold", fontSize=25,
    leading=31, textColor=NAVY, alignment=TA_LEFT, spaceAfter=8,
))
styles.add(ParagraphStyle(
    "ManualSubtitle", fontName="Discenda", fontSize=11, leading=16,
    textColor=MUTED, spaceAfter=4,
))
styles.add(ParagraphStyle(
    "ManualH1", fontName="Discenda-Bold", fontSize=18, leading=23,
    textColor=NAVY, spaceBefore=14, spaceAfter=8, keepWithNext=True,
))
styles.add(ParagraphStyle(
    "ManualH2", fontName="Discenda-Bold", fontSize=13, leading=17,
    textColor=BLUE, spaceBefore=10, spaceAfter=5, keepWithNext=True,
))
styles.add(ParagraphStyle(
    "ManualH3", fontName="Discenda-Bold", fontSize=10.5, leading=14,
    textColor=NAVY, spaceBefore=7, spaceAfter=3, keepWithNext=True,
))
styles.add(ParagraphStyle(
    "ManualBody", fontName="Discenda", fontSize=8.5, leading=12.2,
    textColor=INK, spaceAfter=5, allowWidows=0, allowOrphans=0,
))
styles.add(ParagraphStyle(
    "ManualSmall", fontName="Discenda", fontSize=7.1, leading=9.4,
    textColor=MUTED,
))
styles.add(ParagraphStyle(
    "ManualList", parent=styles["ManualBody"], leftIndent=15,
    firstLineIndent=-9, bulletIndent=2, spaceAfter=3.3,
))
styles.add(ParagraphStyle(
    "ManualQuote", fontName="Discenda-Italic", fontSize=8.3, leading=11.7,
    textColor=MUTED, leftIndent=9, rightIndent=9, borderColor=LINE,
    borderWidth=0.6, borderPadding=7, backColor=PALE, spaceBefore=4, spaceAfter=8,
))
styles.add(ParagraphStyle(
    "ManualTableHead", fontName="Discenda-Bold", fontSize=7.1, leading=9,
    textColor=colors.white,
))
styles.add(ParagraphStyle(
    "ManualTable", fontName="Discenda", fontSize=7.0, leading=9,
    textColor=INK,
))
styles.add(ParagraphStyle(
    "ManualCaption", fontName="Discenda-Italic", fontSize=7.2, leading=9.5,
    textColor=MUTED, alignment=TA_CENTER, spaceBefore=2, spaceAfter=9,
))
styles.add(ParagraphStyle(
    "TOCTitle", fontName="Discenda-Bold", fontSize=17, leading=22,
    textColor=NAVY, spaceBefore=9, spaceAfter=8,
))


def slug(text: str) -> str:
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[^\w\s-]", "", text.lower())
    return re.sub(r"[-\s]+", "-", text).strip("-")


def inline(text: str) -> str:
    """Translate the small Markdown inline subset used by this handbook."""
    tokens: list[str] = []

    def stash(value: str) -> str:
        tokens.append(value)
        return f"\x00{len(tokens)-1}\x00"

    text = re.sub(r"`([^`]+)`", lambda m: stash(
        f'<font name="Discenda-Mono" size="7.5">{html.escape(m.group(1))}</font>'), text)
    def link(m: re.Match[str]) -> str:
        label, target = m.group(1), m.group(2)
        safe_label = html.escape(label)
        if target.startswith("#"):
            return stash(f'<link href="{html.escape(target, quote=True)}" color="#2167A5">{safe_label}</link>')
        if target.startswith(("https://", "http://", "mailto:")):
            return stash(f'<link href="{html.escape(target, quote=True)}" color="#2167A5">{safe_label}</link>')
        return stash(safe_label)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", link, text)
    text = html.escape(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<i>\1</i>", text)
    text = re.sub(r"(?<!_)_([^_]+)_(?!_)", r"<i>\1</i>", text)
    for i, value in enumerate(tokens):
        text = text.replace(f"\x00{i}\x00", value)
    return text


def split_table_row(line: str) -> list[str]:
    line = line.strip().strip("|")
    return [cell.strip() for cell in re.split(r"(?<!\\)\|", line)]


class ManualDocTemplate(BaseDocTemplate):
    def __init__(self, filename: str):
        super().__init__(filename, pagesize=letter, rightMargin=.67*inch,
                         leftMargin=.67*inch, topMargin=.66*inch, bottomMargin=.62*inch,
                         title="Discenda User Manual", author="Discenda",
                         subject="Student, teacher and administrator guide")
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height,
                      id="normal", leftPadding=0, rightPadding=0, topPadding=0,
                      bottomPadding=0)
        self.addPageTemplates([PageTemplate(id="manual", frames=frame, onPage=self.draw_page)])
        self._heading_ids: dict[str, int] = {}

    def draw_page(self, canvas, doc):
        canvas.saveState()
        w, h = letter
        if doc.page > 1:
            canvas.setStrokeColor(LINE)
            canvas.setLineWidth(.5)
            canvas.line(self.leftMargin, h-.43*inch, w-self.rightMargin, h-.43*inch)
            canvas.setFont("Discenda", 7)
            canvas.setFillColor(MUTED)
            label = "DISCENDA  /  USER MANUAL"
            if doc.page == 2:
                label += "  ·  CONTENTS CONTINUED"
            canvas.drawString(self.leftMargin, h-.34*inch, label)
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(.5)
        canvas.line(self.leftMargin, .43*inch, w-self.rightMargin, .43*inch)
        canvas.setFont("Discenda", 7)
        canvas.setFillColor(MUTED)
        canvas.drawString(self.leftMargin, .28*inch, "Version 1.2 · 10 December 2026")
        canvas.drawRightString(w-self.rightMargin, .28*inch, f"Page {doc.page}")
        canvas.restoreState()

    def afterFlowable(self, flowable: Flowable):
        if not isinstance(flowable, Paragraph) or not getattr(flowable, "_manual_heading", False):
            return
        level = flowable._manual_level
        text = flowable.getPlainText()
        key = flowable._manual_anchor
        self.canv.bookmarkPage(key)
        self.canv.addOutlineEntry(text, key, level=max(0, level-1),
                                  closed=(level == 1))
        self.notify("TOCEntry", (level-1, text, self.page, key))


def heading(text: str, level: int) -> Paragraph:
    style = {1: "ManualH1", 2: "ManualH2", 3: "ManualH3"}[level]
    p = Paragraph(inline(text), styles[style])
    p._manual_heading = True
    p._manual_level = level
    p._manual_anchor = slug(text)
    return p


def make_table(rows: list[list[str]]) -> Table:
    cols = max(map(len, rows))
    rows = [row + [""] * (cols-len(row)) for row in rows]
    avail = letter[0] - 1.34*inch
    if cols == 1:
        widths = [avail]
    elif cols == 2:
        widths = [avail*.34, avail*.66]
    else:
        widths = [avail/cols] * cols
    converted = []
    for ri, row in enumerate(rows):
        style = "ManualTableHead" if ri == 0 else "ManualTable"
        converted.append([Paragraph(inline(cell.replace(r"\|", "|")), styles[style]) for cell in row])
    t = Table(converted, colWidths=widths, repeatRows=1, hAlign="LEFT")
    commands = [
        ("BACKGROUND", (0, 0), (-1, 0), NAVY),
        ("GRID", (0, 0), (-1, -1), .35, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    for ri in range(1, len(rows)):
        if ri % 2 == 0:
            commands.append(("BACKGROUND", (0, ri), (-1, ri), PALE))
    t.setStyle(TableStyle(commands))
    return t


def make_image(path: Path) -> Image:
    img = Image(str(path))
    max_w = letter[0] - 1.75*inch
    max_h = 5.2*inch
    scale = min(max_w/img.imageWidth, max_h/img.imageHeight, 1)
    img.drawWidth = img.imageWidth * scale
    img.drawHeight = img.imageHeight * scale
    img.hAlign = "CENTER"
    return img


def parse_markdown() -> list[Flowable]:
    lines = SOURCE.read_text(encoding="utf-8").splitlines()
    story: list[Flowable] = []
    i = 0
    in_contents = False
    content_started = False
    first_chapter = True

    while i < len(lines):
        raw = lines[i]
        line = raw.strip()
        if not line:
            i += 1
            continue
        if re.fullmatch(r"(?:-{3,}|\*{3,}|_{3,})", line):
            i += 1
            continue

        if line == "## Contents":
            story.extend([Spacer(1, 10), Paragraph("Contents", styles["TOCTitle"])])
            toc = TableOfContents()
            toc.levelStyles = [
                ParagraphStyle("TOC0", fontName="Discenda-Bold", fontSize=9.2,
                               leading=13, leftIndent=0, firstLineIndent=0,
                               textColor=NAVY, spaceBefore=3),
                ParagraphStyle("TOC1", fontName="Discenda", fontSize=8.1,
                               leading=11, leftIndent=16, firstLineIndent=0,
                               textColor=INK),
                ParagraphStyle("TOC2", fontName="Discenda", fontSize=7.5,
                               leading=10, leftIndent=30, firstLineIndent=0,
                               textColor=MUTED),
            ]
            story.append(toc)
            in_contents = True
            i += 1
            continue

        if in_contents:
            if line.startswith("# 1."):
                in_contents = False
                content_started = True
                if first_chapter:
                    story.append(PageBreak())
                    first_chapter = False
            else:
                i += 1
                continue

        if line.startswith("# "):
            title = line[2:].strip()
            if title == "Discenda User Manual":
                story.append(Paragraph(html.escape(title), styles["ManualTitle"]))
                i += 1
                continue
            if content_started and re.match(r"\d+\. ", title):
                story.append(heading(title, 1))
            else:
                story.append(Paragraph(inline(title), styles["ManualTitle"]))
            i += 1
            continue

        if line.startswith("## ") or line.startswith("### "):
            level = 2 if line.startswith("## ") else 3
            text = line[3:] if level == 2 else line[4:]
            story.append(heading(text, level))
            i += 1
            continue

        # The subtitle and version directly follow the title.
        if line.startswith("**A practical guide"):
            story.append(Paragraph(inline(line), styles["ManualSubtitle"]))
            i += 1
            continue
        if line.startswith("Version "):
            story.append(Paragraph(html.escape(line), styles["ManualSmall"]))
            story.append(Spacer(1, 8))
            i += 1
            continue

        if line.startswith("> "):
            quote = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(lines[i].strip()[1:].strip())
                i += 1
            story.append(Paragraph(inline(" ".join(quote)), styles["ManualQuote"]))
            continue

        if line.startswith("!["):
            match = re.match(r"!\[([^\]]*)\]\(([^)]+)\)", line)
            if match:
                image_path = (ROOT / match.group(2)).resolve()
                if image_path.exists():
                    story.append(Spacer(1, 2))
                    story.append(make_image(image_path))
                else:
                    story.append(Paragraph(f"[Image not found: {html.escape(match.group(2))}]", styles["ManualSmall"]))
            i += 1
            continue

        # Markdown table: header, separator, then body rows.
        if line.startswith("|") and i + 1 < len(lines) and re.match(r"\s*\|?\s*:?-{2,}", lines[i+1]):
            rows = [split_table_row(line)]
            i += 2
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append(split_table_row(lines[i]))
                i += 1
            story.extend([make_table(rows), Spacer(1, 5)])
            continue

        if re.match(r"(?:- |\d+\. )", line):
            items = []
            ordered = bool(re.match(r"\d+\. ", line))
            while i < len(lines) and re.match(r"(?:- |\d+\. )", lines[i].strip()):
                item = re.sub(r"^(?:- |\d+\. )", "", lines[i].strip())
                items.append(item)
                i += 1
            for n, item in enumerate(items, 1):
                bullet = f"{n}." if ordered else "•"
                story.append(Paragraph(f"<b>{bullet}</b> {inline(item)}", styles["ManualList"]))
            story.append(Spacer(1, 2))
            continue

        # A standalone bold figure caption or normal prose paragraph.
        paragraph = [line]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if (not nxt or nxt.startswith(("#", "> ", "![", "|")) or
                    re.match(r"(?:- |\d+\. )", nxt)):
                break
            paragraph.append(nxt)
            i += 1
        text = " ".join(paragraph)
        if text.startswith("*Figure ") and text.endswith("*"):
            story.append(Paragraph(inline(text[1:-1]), styles["ManualCaption"]))
        else:
            story.append(Paragraph(inline(text), styles["ManualBody"]))

    return story


def main() -> None:
    doc = ManualDocTemplate(str(OUTPUT))
    doc.multiBuild(parse_markdown())
    print(f"Wrote {OUTPUT} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
