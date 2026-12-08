"""Regenerate the self-made PDF test fixtures (requires reportlab and pypdf; not runtime dependencies)."""
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas

HERE = Path(__file__).parent


def concept():
    c = canvas.Canvas(str(HERE / "concept.pdf"), pagesize=landscape(A4))
    c.setFillColorRGB(0.85, 0.1, 0.1)
    c.circle(420, 300, 160, fill=1, stroke=0)
    c.setFillColorRGB(0, 0, 0)
    c.setFont("Helvetica-Bold", 28)
    c.drawString(60, 540, "Dragon concept sheet")
    c.save()


def guide():
    c = canvas.Canvas(str(HERE / "guide-25.pdf"), pagesize=A4)
    for number in range(1, 26):
        c.setFont("Helvetica", 14)
        if number == 1:
            c.setFont("Helvetica-Bold", 30)
            c.drawString(72, 700, "Aether Style Guide")
        else:
            c.drawString(72, 760, f"Style guide page {number}")
            c.drawString(72, 730, f"Environment palette notes marker{number:02d}")
            if number == 3:
                c.drawString(72, 700, "The crystal sword glows with a cyan rim light.")
            if number == 22:
                c.drawString(72, 700, "Only page twenty two mentions uniquephrase22.")
        c.showPage()
    c.save()


def mixed():
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    c = canvas.Canvas(str(HERE / "mixed-cjk.pdf"), pagesize=A4)
    c.setFont("STSong-Light", 20)
    c.drawString(72, 760, "龙的概念设计 dragon design notes")
    c.drawString(72, 720, "水晶剑 crystal sword")
    c.save()


def large_text():
    c = canvas.Canvas(str(HERE / "large-text.pdf"), pagesize=A4)
    line = "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor " * 2
    for number in range(1, 21):
        text = c.beginText(20, 820)
        text.setFont("Helvetica", 1)
        text.setLeading(1.08)
        for row in range(740):
            text.textLine(f"p{number:02d} {line}")
        c.drawText(text)
        c.showPage()
    c.save()


def rotated_and_small():
    for count in (2, 3):
        c = canvas.Canvas(str(HERE / f"pages-{count}.pdf"), pagesize=A4)
        for number in range(1, count + 1):
            c.setFont("Helvetica", 20)
            c.drawString(72, 760, f"Short document page {number}")
            c.showPage()
        c.save()
    writer = PdfWriter(clone_from=str(HERE / "pages-2.pdf"))
    writer.pages[1].rotate(90)
    writer.write(str(HERE / "rotated.pdf"))


def encrypted():
    for name, user, owner in (("encrypted-user.pdf", "secret", "owner"), ("encrypted-owner.pdf", "", "owner")):
        writer = PdfWriter(clone_from=str(HERE / "concept.pdf"))
        writer.encrypt(user_password=user, owner_password=owner, permissions_flag=0, algorithm="AES-128")
        writer.write(str(HERE / name))


def broken():
    data = (HERE / "concept.pdf").read_bytes()
    (HERE / "corrupt.pdf").write_bytes(data[: len(data) // 3])
    (HERE / "not-a-pdf.pdf").write_bytes(b"This is plain text renamed to .pdf\n")
    PdfWriter().write(str(HERE / "zero-pages.pdf"))


if __name__ == "__main__":
    concept(); guide(); mixed(); large_text(); rotated_and_small(); encrypted(); broken()
    for path in sorted(HERE.glob("*.pdf")):
        print(path.name, path.stat().st_size)
