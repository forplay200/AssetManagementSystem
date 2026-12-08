from io import BytesIO
from unittest.mock import Mock
import unittest
from PIL import Image
from psd_analysis import analyze_psd_preview


class PsdAnalysisTest(unittest.TestCase):
    def test_uses_saved_composite_with_neutral_transparency_and_carries_job_identity(self):
        buffer = BytesIO()
        Image.new("RGBA", (3, 2), (255, 0, 0, 0)).save(buffer, "PNG")
        tagger = Mock()
        def classify(image, vocabulary, kind):
            self.assertEqual(image.getpixel((0, 0)), (128, 128, 128))
            self.assertEqual(vocabulary["revision"], "r2")
            self.assertEqual(kind, "image")
            return [], ["car"], {}
        tagger.classify.side_effect = classify
        job = {"contentVersionId": "v3", "processorVersion": "psd-v1", "vocabulary": {"revision": "r2"}}
        result = analyze_psd_preview(lambda: buffer.getvalue(), tagger, job, "original.psd")
        self.assertEqual(result["imageTags"], ["car"])
        self.assertEqual(result["clip"]["psd"], {"contentVersionId": "v3", "processorVersion": "psd-v1", "source": "embedded_composite"})
        self.assertEqual(result["clip"]["vocabularyRevision"], "r2")
        failed = analyze_psd_preview(lambda: b"8BPS", tagger, job, "original.psd")
        self.assertEqual(failed["clip"]["status"], "failed")
        self.assertEqual(failed["imageTags"], [])
        self.assertEqual(tagger.classify.call_count, 1)
