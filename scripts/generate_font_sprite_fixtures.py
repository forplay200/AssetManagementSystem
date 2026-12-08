"""Generate original, redistributable fixtures for font and sprite sheet QA."""
import argparse
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTCollection, TTFont
from PIL import Image, ImageDraw


def make_font(path, true_type, variable=False):
    builder = FontBuilder(1000, isTTF=true_type)
    glyph_names = [".notdef", "space", "A", "B", "zero", "eacute"]
    builder.setupGlyphOrder(glyph_names)
    builder.setupCharacterMap({32: "space", 65: "A", 66: "B", 48: "zero", 233: "eacute"})
    outlines = {}
    width = 680 if true_type else 860
    for i, name in enumerate(glyph_names):
        pen = TTGlyphPen(None) if true_type else T2CharStringPen(width, None)
        if name != "space":
            points = [(50, 0), (width - 70, 40), (width - 110 - i * 10, 580), (180 + i * 10, 680)]
            pen.moveTo(points[0])
            for point in points[1:]:
                pen.lineTo(point)
            pen.closePath()
        outlines[name] = pen.glyph() if true_type else pen.getCharString()
    if true_type:
        builder.setupGlyf(outlines)
    else:
        builder.setupCFF("AetherQAShape-Regular", {"FullName": "Aether QA Shape Regular", "FamilyName": "Aether QA Shape", "Weight": "Regular"}, outlines, {})
    builder.setupHorizontalMetrics({name: (width, 0 if name == "space" else 50) for name in glyph_names})
    builder.setupHorizontalHeader(ascent=800, descent=-200)
    builder.setupNameTable({"familyName": "Aether QA Shape", "styleName": "Regular", "fullName": "Aether QA Shape Regular",
                            "psName": "AetherQAShape-Regular", "uniqueFontIdentifier": "Aether QA test shapes"})
    builder.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    builder.setupPost()
    if variable:
        builder.setupFvar([("wght", 100, 400, 900, "Weight")], [])
    builder.save(path)


def car(color, offset=0):
    frame = Image.new("RGBA", (64, 64))
    draw = ImageDraw.Draw(frame)
    draw.rounded_rectangle((5 + offset, 29, 56 + offset, 48), 4, fill=color)
    draw.polygon([(15 + offset, 30), (24 + offset, 18), (40 + offset, 18), (49 + offset, 30)], fill=color)
    draw.polygon([(22 + offset, 28), (26 + offset, 21), (38 + offset, 21), (44 + offset, 28)], fill="#bbdefb")
    for x in (12 + offset, 42 + offset):
        draw.ellipse((x, 42, x + 11, 53), fill="#18181b", outline="#fafafa")
    return frame


def generate(directory):
    directory.mkdir(parents=True, exist_ok=True)
    make_font(directory / "Fixture.TTF", True)
    make_font(directory / "Fixture.OTF", False)
    make_font(directory / "Variable.ttf", True, variable=True)
    with TTFont(directory / "Fixture.TTF") as font:
        font.flavor = "woff"
        font.save(directory / "RenamedWebFont.ttf")
    collection = TTCollection()
    collection.fonts = [TTFont(directory / "Fixture.TTF"), TTFont(directory / "Fixture.OTF")]
    collection.save(directory / "RenamedCollection.ttf")
    for font in collection.fonts:
        font.close()
    broken = bytearray((directory / "Fixture.TTF").read_bytes())
    broken[20:24] = (len(broken) + 8).to_bytes(4, "big")
    (directory / "Corrupt.ttf").write_bytes(broken)
    frames = [car("#ff2828"), car("#ff9900"), Image.new("RGBA", (64, 64)), car("#8f52ee"), car("#59adff"), car("#ff2828", 2)]
    matrix = Image.new("RGBA", (192, 128))
    for i, frame in enumerate(frames):
        matrix.paste(frame, (i % 3 * 64, i // 3 * 64))
    matrix.save(directory / "Matrix.png")
    strip = Image.new("RGBA", (256, 64))
    for i, frame in enumerate(frames[:4]):
        strip.paste(frame, (i * 64, 0))
    strip.save(directory / "Strip.png")
    Image.new("RGBA", (64, 128)).save(directory / "Empty.png")
    frames[0].save(directory / "Animated.png", save_all=True, append_images=[frames[1]], duration=100, loop=0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    generate(parser.parse_args().output)
