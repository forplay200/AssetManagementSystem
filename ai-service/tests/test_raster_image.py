from io import BytesIO

import numpy as np
from PIL import Image

import pytest

from raster_image import open_tiff, open_webp
from sprite_analysis import composite_neutral
from video_policy import detect_container


def tiff_bytes(image):
    buffer = BytesIO()
    image.save(buffer, format="TIFF")
    return buffer.getvalue()


def test_sixteen_bit_tiff_is_stretched_instead_of_clipped():
    ramp = np.linspace(0, 4000, 64, dtype=np.uint16).reshape(8, 8)
    image = open_tiff(tiff_bytes(Image.fromarray(ramp)), composite=lambda img: img)
    pixels = np.asarray(image)
    assert image.mode == "RGB"
    assert pixels.min() == 0 and pixels.max() == 255


def test_transparent_tiff_uses_the_neutral_composite():
    seen = []
    rgba = Image.new("RGBA", (4, 4), (255, 0, 0, 0))
    result = open_tiff(tiff_bytes(rgba), composite=lambda img: seen.append(img.mode) or img.convert("RGB"))
    assert seen == ["RGBA"] and result.mode == "RGB"


def test_webp_uses_only_the_first_frame_and_composites_transparent_pixels():
    first = Image.new("RGBA", (8, 8), (255, 0, 0, 0))
    first.paste((0, 0, 255, 255), (4, 0, 8, 8))
    second = Image.new("RGBA", (8, 8), (0, 255, 0, 255))
    encoded = BytesIO()
    first.save(encoded, format="WEBP", save_all=True, append_images=[second], lossless=True, duration=200, loop=0)
    with open_webp(encoded.getvalue(), composite_neutral) as image:
        assert image.getpixel((0, 0)) == (128, 128, 128)
        assert image.getpixel((6, 3)) == (0, 0, 255)
    with pytest.raises(ValueError, match="format"):
        open_webp(tiff_bytes(first), composite_neutral)


def test_tiff_uses_only_the_first_page_and_preserves_finite_float_range():
    first = Image.fromarray(np.array([[np.nan, 10], [20, 30]], dtype=np.float32))
    encoded = BytesIO()
    first.save(encoded, format="TIFF", save_all=True, append_images=[Image.new("RGB", (2, 2), "red")])
    with open_tiff(encoded.getvalue(), composite_neutral) as image:
        assert list(image.getdata()) == [(0, 0, 0), (0, 0, 0), (127, 127, 127), (255, 255, 255)]


def test_quicktime_brand_uses_the_mp4_family():
    header = (16).to_bytes(4, "big") + b"ftypqt  " + b"\x00" * 4
    assert detect_container(header) == "mp4"
