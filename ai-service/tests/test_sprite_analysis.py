from io import BytesIO
import unittest

from PIL import Image
from sprite_analysis import analyze_sprite_sheet, representative_frames


CONFIG = {"frameWidth": 4, "frameHeight": 4, "width": 12, "height": 8, "startFrame": 0, "frameCount": 6,
          "sourceContentVersionId": "v1", "configHash": "config-1"}


class Tagger:
    def __init__(self):
        self.colors = []

    def classify(self, image, vocabulary, asset_type):
        color = image.getpixel((0, 0))
        self.colors.append(color)
        car, truck = (0.46, 0.29) if color[0] > color[2] else (0.36, 0.38)
        ranking = [{"label": "car", "score": car, "facet": "subject"}, {"label": "truck", "score": truck, "facet": "subject"}]
        return ranking, ["car"] if car > truck else ["car", "truck"], {"minimumSimilarity": 0.25, "maximumScoreGap": 0.04}


def encoded_sheet(colored):
    image = Image.new("RGBA", (12, 8))
    if colored:
        image.paste((255, 0, 0, 255), (0, 0, 4, 4))
        image.paste((0, 0, 255, 255), (8, 4, 12, 8))
    stream = BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


class SpriteAnalysisTest(unittest.TestCase):
    def test_row_major_sampling_skips_transparent_cells_and_uses_mean_of_visible_scores(self):
        tagger = Tagger()
        result = analyze_sprite_sheet(lambda: encoded_sheet(True), CONFIG, tagger, {}, "sheet.png")
        self.assertEqual(tagger.colors, [(255, 0, 0), (0, 0, 255)])
        self.assertEqual(result["imageTags"], ["car"])
        self.assertEqual(result["clip"]["tagScores"][0]["score"], 0.41)
        self.assertEqual(result["clip"]["spriteSheet"]["sampledFrames"], [0, 2, 5])
        self.assertEqual(result["clip"]["spriteSheet"]["effectiveFrames"], [0, 5])
        self.assertEqual(result["clip"]["spriteSheet"]["configHash"], "config-1")

    def test_all_transparent_and_invalid_bytes_have_distinct_states(self):
        tagger = Tagger()
        result = analyze_sprite_sheet(lambda: encoded_sheet(False), CONFIG, tagger, {}, "sheet.png")
        self.assertEqual(result["clip"]["spriteSheet"]["status"], "no_visible_frames")
        self.assertEqual(tagger.colors, [])
        failed = analyze_sprite_sheet(lambda: b"broken", CONFIG, tagger, {}, "sheet.png")
        self.assertEqual(failed["clip"]["spriteSheet"]["status"], "failed")
        self.assertEqual(failed["imageTags"], [])
        self.assertEqual(representative_frames({**CONFIG, "startFrame": 3, "frameCount": 1}), [3])
