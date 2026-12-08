import io
import os
from pathlib import Path
import tempfile
import unittest

from PIL import Image, ImageCms
from psd_tools import PSDImage
from psd_tools.api.layers import Group, PixelLayer
from psd_tools.constants import Resource
from psd_tools.psd.image_resources import ImageResource, ThumbnailResource, VersionInfo

from psd_inspect import Rejected, inspect


class PsdInspectionTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.file = Path(self.directory.name) / "fixture.psd"
        self.preview = self.file.with_suffix(".png")
        self.layers = self.file.with_suffix(".json")

    def examine(self):
        return inspect(os.fspath(self.file), os.fspath(self.preview), os.fspath(self.layers))

    def test_saved_composite_and_duplicate_layers_are_read_with_icc(self):
        doc = PSDImage.new("RGB", (32, 16), color=(255, 255, 255))
        group = Group.new(doc, "Parent")
        group.visible = False
        PixelLayer.frompil(Image.new("RGB", (16, 8), "red"), group, "Duplicate")
        PixelLayer.frompil(Image.new("RGB", (16, 8), "green"), group, "Duplicate")
        profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        doc.image_resources[Resource.ICC_PROFILE] = ImageResource(key=Resource.ICC_PROFILE, data=profile)
        doc.save(self.file)
        technical = self.examine()
        self.assertEqual(technical["preview"]["source"], "embedded_composite")
        self.assertEqual(technical["preview"]["colorHandling"], "embedded_icc_to_srgb")
        self.assertEqual((technical["layerCount"], technical["groupCount"]), (2, 1))
        import json
        group, a, b = json.loads(self.layers.read_text())["layers"]
        self.assertFalse(group["visible"])
        self.assertTrue(a["visible"])
        self.assertEqual(a["name"], b["name"])
        self.assertNotEqual(a["id"], b["id"])
        self.assertEqual(a["depth"], 1)

    def test_version_info_can_mark_saved_pixels_unavailable_without_losing_layers(self):
        doc = PSDImage.new("RGB", (32, 16))
        PixelLayer.frompil(Image.new("RGB", (16, 8), "red"), doc, "private label")
        doc.save(self.file)
        doc = PSDImage.open(self.file)
        doc.image_resources[Resource.VERSION_INFO] = ImageResource(
            key=Resource.VERSION_INFO, data=VersionInfo(version=1, has_composite=False, writer="QA", reader="QA", file_version=1))
        doc.save(self.file)
        technical = self.examine()
        self.assertEqual(technical["preview"]["status"], "unavailable")
        self.assertFalse(self.preview.exists())
        self.assertEqual(technical["layerCount"], 1)

    def test_rejects_spoof_psb_color_depth_canvas_and_truncated_section(self):
        PSDImage.new("RGB", (32, 16)).save(self.file)
        valid = self.file.read_bytes()
        cases = [(0, b"FAKE", "invalid"), (4, b"\x00\x02", "version"), (22, b"\x00\x10", "variant"),
                 (24, b"\x00\x04", "variant"), (18, (20000).to_bytes(4, "big"), "canvas"),
                 (26, b"\xff\xff\xff\xff", "invalid")]
        for offset, replacement, reason in cases:
            with self.subTest(reason=reason):
                self.file.write_bytes(valid[:offset] + replacement + valid[offset + len(replacement):])
                with self.assertRaisesRegex(Rejected, reason):
                    self.examine()

    def test_thumbnail_only_does_not_masquerade_as_composite(self):
        PSDImage.new("RGB", (32, 16)).save(self.file)
        doc = PSDImage.open(self.file)
        doc.image_resources[Resource.VERSION_INFO] = ImageResource(
            key=Resource.VERSION_INFO, data=VersionInfo(version=1, has_composite=False, writer="QA", reader="QA", file_version=1))
        buffer = io.BytesIO()
        Image.new("RGB", (8, 4), "blue").save(buffer, "JPEG")
        doc.image_resources[Resource.THUMBNAIL_RESOURCE] = ImageResource(
            key=Resource.THUMBNAIL_RESOURCE, data=ThumbnailResource(fmt=1, width=8, height=4, row=24, total_size=96,
                                                                  bits=24, planes=1, data=buffer.getvalue()))
        doc.save(self.file)
        data = self.examine()
        self.assertFalse(data["hasComposite"])
        self.assertTrue(data["hasThumbnail"])
        self.assertEqual(data["preview"]["source"], "embedded_thumbnail")
        self.assertEqual(data["preview"]["width"], 8)

    def test_bad_icc_leaves_layers_intact_and_reports_preview_failure(self):
        PSDImage.new("RGB", (32, 16)).save(self.file)
        doc = PSDImage.open(self.file)
        doc.image_resources[Resource.ICC_PROFILE] = ImageResource(key=Resource.ICC_PROFILE, data=b"invalid")
        doc.save(self.file)
        data = self.examine()
        self.assertTrue(data["hasComposite"])
        self.assertEqual(data["preview"]["status"], "failed")
        self.assertTrue(self.layers.exists())
        self.assertFalse(self.preview.exists())


if __name__ == "__main__":
    unittest.main()
