from PIL import Image

from usage_naming import USAGES, filename_usage, image_signals, image_usage, naming_suggestion, suggest_usage, suggested_name


def stub(scores):
    """A classify() stand-in that gives each usage the probability in scores (the rest share what is left)."""
    def classify(_image, prompts):
        by_usage = {USAGES[usage]["prompt"]: value for usage, value in scores.items()}
        rest = max(0.0, 1.0 - sum(scores.values())) / max(1, len(prompts) - len(scores))
        return {prompt: by_usage.get(prompt, rest) for prompt in prompts}
    return classify


def test_file_name_clues_point_to_a_usage_and_conflicting_clues_lower_confidence():
    assert filename_usage("crate_01_n.png")["usage"] == "normal"
    assert filename_usage("rockBaseColor.png")["usage"] == "albedo"
    assert filename_usage("image01.png") is None
    assert filename_usage("n.png") is None
    mixed = filename_usage("ui_button_normal.png")
    assert mixed["usage"] == "normal" and mixed["confidence"] == 0.6 and "ui" in mixed["alternatives"]


def test_suggested_names_drop_words_that_restate_the_usage():
    assert suggested_name("crate_01_Normal.png", "normal") == "3D_NORMAL_crate_01.png"
    assert suggested_name("crate_01_n.png", "normal") == "3D_NORMAL_crate_01.png"
    assert suggested_name("new project.png", "ui") == "UI_new_project.png"
    assert suggested_name("3D_NORMAL_crate.png", "normal") == "3D_NORMAL_crate.png"
    assert suggested_name("rock_BaseColor.PNG", "albedo") == "3D_BASE_rock.png"
    assert suggested_name("normal.png", "normal") == "3D_NORMAL_asset.png"
    assert suggested_name("ui_button.png", "ui") == "UI_button.png"


def test_the_uploaders_setting_wins_and_the_image_never_overrides_a_file_name_clue():
    picture = Image.new("RGB", (320, 180), (200, 80, 40))
    assert suggest_usage("menu_bg.png", picture, stub({"background": 0.9}), texture_usage="roughness")["source"] == "user"
    named = suggest_usage("crate_n.png", picture, stub({"background": 0.9}))
    assert named["usage"] == "normal" and named["source"] == "filename"


def test_a_flat_normal_map_is_recognised_from_its_colours():
    flat = Image.new("RGB", (64, 64), (128, 128, 255))
    assert image_signals(flat)["normalMap"] is True
    result = suggest_usage("image01.png", flat, stub({"background": 0.9}))
    assert result["usage"] == "normal" and result["source"] == "image"
    assert result["suggestedName"] == "3D_NORMAL_image01.png"
    assert image_signals(Image.new("RGB", (64, 64), (135, 206, 235)))["normalMap"] is False


def test_a_grayscale_map_is_withheld_instead_of_guessed():
    gray = Image.new("L", (256, 256), 128)
    result = image_usage(gray, stub({"roughness": 0.35, "height": 0.3, "mask": 0.2}))
    assert result["usage"] is None and "grayscale" in result["reason"].lower()


def test_a_clear_image_result_is_suggested_and_a_close_call_is_withheld():
    wide = Image.new("RGB", (320, 180), (200, 80, 40))
    clear = suggest_usage("image01.png", wide, stub({"background": 0.7, "ui": 0.1}))
    assert clear["usage"] == "background" and clear["suggestedName"] == "BG_image01.png"
    close = suggest_usage("image01.png", wide, stub({"background": 0.4, "ui": 0.35}))
    assert close["usage"] is None and close["suggestedName"] is None


def test_without_an_image_model_nothing_is_guessed_from_the_image():
    result = suggest_usage("image01.png", Image.new("RGB", (32, 32), (10, 200, 30)))
    assert result["usage"] is None

def test_a_grayscale_drawing_is_never_called_a_texture_map_even_when_clip_leans_that_way():
    drawing = Image.new("RGB", (1122, 1402), (222, 221, 220))
    result = image_usage(drawing, stub({"roughness": 0.6, "height": 0.1, "sprite": 0.1}))
    assert result["usage"] is None and "grayscale" in result["reason"].lower()

def test_the_stored_naming_suggestion_carries_a_name_for_every_use():
    stored = naming_suggestion("export_07.png", Image.new("L", (64, 64), 120), stub({"mask": 0.6, "roughness": 0.2}))
    assert stored["usage"] is None and stored["suggestedName"] is None
    assert set(stored["names"]) == set(USAGES)
    assert stored["names"]["mask"] == "3D_MASK_export_07.png"
    given = naming_suggestion("rock.tga", None, None, "roughness")
    assert given["usage"] == "roughness" and given["source"] == "user" and given["suggestedName"] == "3D_ROUGH_rock.tga"
