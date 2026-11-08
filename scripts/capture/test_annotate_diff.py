"""Diff-region logic. Run: python3 scripts/capture/test_annotate_diff.py"""

import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from annotate_diff import diff_regions, images_identical  # noqa: E402
from annotate_render import captions_for, describe_change, load_font, place_name, render_composite  # noqa: E402
from annotate_set import gallery_html, slider_html  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402


def blank(w=400, h=300, color=(240, 240, 240)):
    im = np.zeros((h, w, 3), dtype=np.uint8)
    im[:] = color
    return im


def paint(im, x, y, w, h, color):
    im[y : y + h, x : x + w] = color
    return im


class DiffRegionsTest(unittest.TestCase):
    def test_identical_is_empty(self):
        a = blank()
        self.assertTrue(images_identical(a, a.copy()))
        self.assertEqual(diff_regions(a, a.copy()), [])

    def test_one_block(self):
        a = blank()
        b = blank()
        paint(b, 40, 50, 80, 40, (20, 90, 200))
        regs = diff_regions(a, b)
        self.assertEqual(len(regs), 1)
        r = regs[0]
        self.assertLessEqual(r["x"], 40)
        self.assertLessEqual(r["y"], 50)
        self.assertGreaterEqual(r["x"] + r["w"], 120)
        self.assertGreaterEqual(r["y"] + r["h"], 90)

    def test_two_separated_blocks_reading_order(self):
        a = blank(600, 400)
        b = a.copy()
        paint(b, 40, 220, 70, 50, (200, 40, 40))
        paint(b, 400, 30, 70, 50, (20, 40, 200))
        regs = diff_regions(a, b)
        self.assertEqual(len(regs), 2)
        self.assertLess(regs[0]["y"], regs[1]["y"])

    def test_speckle_dropped(self):
        a = blank()
        b = a.copy()
        b[10, 10] = (0, 0, 0)
        b[12, 14] = (0, 0, 0)
        self.assertEqual(diff_regions(a, b), [])

    def test_nearby_blocks_merge(self):
        a = blank()
        b = a.copy()
        paint(b, 30, 40, 40, 30, (10, 10, 10))
        paint(b, 78, 40, 40, 30, (10, 10, 10))
        regs = diff_regions(a, b)
        self.assertEqual(len(regs), 1)

    def test_cap(self):
        a = blank(800, 800)
        b = a.copy()
        for i in range(20):
            paint(b, 20 + (i % 5) * 150, 20 + (i // 5) * 180, 40, 30, (i * 10, 20, 200))
        regs = diff_regions(a, b, max_regions=12)
        self.assertLessEqual(len(regs), 12)
        self.assertGreaterEqual(len(regs), 1)

    def test_place_names_match_the_surface(self):
        self.assertEqual(place_name({"x": 0, "y": 800, "w": 400, "h": 40}, 1440, 900), "Footer")
        self.assertEqual(place_name({"x": 0, "y": 40, "w": 240, "h": 700}, 1440, 900), "Sidebar")
        self.assertEqual(place_name({"x": 400, "y": 720, "w": 700, "h": 120}, 1440, 900), "Composer")
        self.assertNotEqual(place_name({"x": 460, "y": 250, "w": 700, "h": 80}, 1440, 900), "Composer")
        boxes = [
            {"x": 400, "y": 40, "w": 200, "h": 40},
            {"x": 700, "y": 60, "w": 200, "h": 40},
        ]
        self.assertEqual(captions_for(boxes, None, 1440, 900), ["Upper 1", "Upper 2"])

    def test_sentence_names_new_words(self):
        before = Image.new("RGB", (640, 160), (18, 18, 20))
        after = before.copy()
        draw = ImageDraw.Draw(after)
        draw.text((24, 48), "Open a folder", fill=(244, 241, 234), font=load_font(42))
        sentence = describe_change(np.array(before), np.array(after), {"x": 10, "y": 20, "w": 500, "h": 120})
        self.assertTrue(sentence.startswith("Now reads"), sentence)
        self.assertIn("folder", sentence.lower())

    def test_extra_strip_is_not_the_whole_frame(self):
        a = blank(200, 150)
        b = blank(280, 150)
        regs = diff_regions(a, b)
        self.assertTrue(regs)
        for r in regs:
            self.assertGreaterEqual(r["x"], 200)
            self.assertLess(r["w"], 200)

    def test_size_mismatch_still_returns_boxes(self):
        a = blank(200, 150)
        b = blank(260, 180)
        paint(b, 10, 10, 60, 40, (0, 0, 0))
        regs = diff_regions(a, b)
        self.assertGreaterEqual(len(regs), 1)


    def test_gallery_counts_what_was_left_out(self):
        page = gallery_html(
            [
                {
                    "title": "Header",
                    "scene": "header",
                    "theme": "dark",
                    "width": "1440",
                    "lane": "header",
                    "regions": 8,
                    "omitted": 1,
                    "identical": False,
                    "captions": ["Upper"],
                    "composite_rel": "a.png",
                    "slider": "sliders/a.html",
                }
            ]
        )
        self.assertIn("8 changes, 1 smaller not shown", page)
        self.assertIn(">1</kbd>", page)
        self.assertIn('id="now"', page)
        self.assertIn("data-before", page)
        slider = slider_html({"title": "Header", "scene": "header"}, "a.png", "b.png", [{"x": 10, "y": 20, "w": 30, "h": 40, "caption": "Footer"}])
        self.assertIn('data-x="10"', slider)
        self.assertIn('data-y="20"', slider)
        self.assertIn("Half and half", slider)
        self.assertIn('id="spot"', slider)
        self.assertIn("Footer", slider)

    def test_narrow_pair_still_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            a = folder / "before-phone-dark-390.png"
            b = folder / "after-phone-dark-390.png"
            Image.new("RGB", (390, 700), (20, 20, 24)).save(a)
            im = Image.new("RGB", (390, 700), (20, 20, 24))
            im.paste(Image.new("RGB", (200, 80), (230, 230, 230)), (40, 500))
            im.save(b)
            info = render_composite(a, b, folder / "out.png", title="Phone", theme="dark")
            self.assertFalse(info["identical"])
            self.assertTrue((folder / "out-jira.jpg").exists())
            self.assertLess((folder / "out-jira.jpg").stat().st_size, 300 * 1024)
            self.assertTrue((folder / "out.regions.json").exists())


if __name__ == "__main__":
    unittest.main()
