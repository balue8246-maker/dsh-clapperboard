"""fx-director（12-20）：自检那句话和实际一致。

真做片时导演跑 `doctor.py --film promo,voice`，得到「必配缺口 1 项：asr。先配好这些再开工」，
其实那部片不配音，去掉 voice 就能开工。必配缺口只是附加片型带进来的时候，话要说清楚。
"""
import contextlib
import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import doctor  # noqa: E402

CAT = doctor.load_catalog()


DET = {
    "_where": "本机", "ffmpeg": "/usr/bin/ffmpeg", "ffmpeg_ver": "9.1",
    "ff_filters": ["loudnorm", "ebur128", "xfade"], "ff_encoders": ["libx264", "prores"],
    "uv": "/usr/bin/uv", "python3": "/usr/bin/python3", "pymods": "ok",
    "font": "/tmp/Hiragino Sans GB.ttc", "blender": "", "node": "/usr/bin/node",
    "codex": "", "codex_login": "", "mlx_whisper": "", "whisper_cli": "", "arch": "arm64", "whisper_model": "",
    "say": "/usr/bin/say", "acestep": "", "comfyui": "000",
}


def rows_for(films, caps, need=()):
    """真的评一遍（没有任何密钥、没有转写权重的机器），只留要看的那几项必配缺口。"""
    level, _ = doctor.expand_film(CAT, list(films), list(need))
    rows = [r for r in doctor.evaluate(CAT, {}, {}, level, DET, {}, {}, {}) if r["cap"] in caps]
    assert [r["cap"] for r in rows if r["state"] == "缺" and r["level"] == "必配"], rows
    return rows


def report(films, caps, need=(), pass_films=True):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        kw = {"films": list(films), "need": list(need)} if pass_films else {}
        rc = doctor.print_report(rows_for(films, caps, need), CAT, "meta", [], False, det=DET, **kw)
    return buf.getvalue().strip().splitlines()[-1], rc


class DoctorWording(unittest.TestCase):
    def test_which_gaps_only_come_from_an_extra_film_type(self):
        self.assertEqual(doctor.only_from_extras(CAT, ["promo", "voice"], [], ["asr"]), {"asr": ["voice"]})
        self.assertEqual(doctor.only_from_extras(CAT, ["promo", "voice"], [], ["asr", "img.gen"]), {"asr": ["voice"]})
        self.assertEqual(doctor.only_from_extras(CAT, ["promo", "voice"], ["asr"], ["asr"]), {})   # 点名要的就是要
        self.assertEqual(doctor.only_from_extras(CAT, ["voice"], [], ["asr"]), {})                 # 只做口播片：真必配
        self.assertEqual(doctor.only_from_extras(CAT, ["promo"], [], ["img.gen"]), {})
        self.assertEqual(doctor.only_from_extras(CAT, None, None, ["asr"]), {})

    def test_gap_only_from_voice_says_drop_it_instead_of_go_configure(self):
        last, rc = report(["promo", "voice"], ["asr"])
        self.assertEqual(rc, 2)                      # 退出码不变：带着 voice 确实缺
        self.assertIn("asr", last)
        self.assertIn("去掉 --film 里的 voice 重跑", last)
        self.assertIn("不用让人去配", last)
        self.assertNotIn("先配好这些再开工", last)

    def test_a_real_gap_still_says_configure_first(self):
        last, rc = report(["promo"], ["img.gen"])
        self.assertEqual(rc, 2)
        self.assertTrue(last.endswith("先配好这些再开工。"), last)
        last, _ = report(["promo", "voice"], ["img.gen", "asr"])
        self.assertIn("先配好这些再开工（其中 asr 只是 --film 里的 voice 带进来的", last)
        last, _ = report(["voice"], ["asr"])
        self.assertTrue(last.endswith("先配好这些再开工。"), last)
        last, _ = report(["promo", "voice"], ["asr"], need=["asr"])
        self.assertTrue(last.endswith("先配好这些再开工。"), last)
        # 老调用（不带 films）一个字不变
        last, _ = report(["promo", "voice"], ["asr"], pass_films=False)
        self.assertEqual(last, "必配缺口 1 项：asr。先配好这些再开工。")

if __name__ == "__main__":
    unittest.main()
