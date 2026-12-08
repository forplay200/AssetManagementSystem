"""Decode the first displayable WebP or TIFF frame for CLIP."""
from io import BytesIO

import numpy as np
from PIL import Image, ImageOps

HIGH_DEPTH_MODES = ("I;16", "I;16B", "I;16L", "I;16N", "I", "F")
MAX_PIXELS = 16_777_216


def open_raster(content, composite, expected):
    with Image.open(BytesIO(content)) as source:
        if source.format != expected or not 0 < source.width * source.height <= MAX_PIXELS:
            raise ValueError("Unsupported raster format or dimensions")
        source.seek(0)
        with ImageOps.exif_transpose(source) as image:
            if image.mode in HIGH_DEPTH_MODES:
                # Direct RGB conversion clips high-depth grayscale pixels. Stretch only
                # finite values; some floating-point TIFFs use NaN as a no-data marker.
                array = np.array(image, dtype=np.float64)
                finite = np.isfinite(array)
                if not finite.any():
                    raise ValueError("TIFF contains no finite pixels")
                low = array.min(where=finite, initial=np.inf)
                high = array.max(where=finite, initial=-np.inf)
                array[~finite] = low
                array -= low
                array /= (high - low) or 1.0
                array *= 255
                np.clip(array, 0, 255, out=array)
                with Image.fromarray(array.astype(np.uint8)) as grayscale:
                    return grayscale.convert("RGB")
            if "A" in image.getbands() or (image.mode == "P" and "transparency" in image.info):
                with image.convert("RGBA") as rgba:
                    return composite(rgba)
            return image.convert("RGB")


def open_tiff(content, composite):
    return open_raster(content, composite, "TIFF")


def open_webp(content, composite):
    return open_raster(content, composite, "WEBP")
