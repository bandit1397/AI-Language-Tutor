"""시험용 '휴대폰 촬영 교재' PDF 생성기.

실제 교재 대신, Windows 글꼴로 가로쓰기 본문(일본어는 후리가나 포함)을 그린 뒤
기울기·조명 얼룩·노이즈·흐림을 넣어 휴대폰 촬영본처럼 만든다.
내용은 이 프로젝트에서 직접 쓴 문장이다.

    python -m builder sample  →  D:\\LanguageTutor\\samples\\sample-ja.pdf, sample-zh.pdf
"""
from __future__ import annotations

import random
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONTS = {
    "ja": "C:/Windows/Fonts/YuGothM.ttc",
    "zh": "C:/Windows/Fonts/msyh.ttc",
}

# 페이지 = 문단 목록. "#" 로 시작하면 제목. 문단은 실제 책처럼 줄 너비에 맞춰 줄바꿈된다.
JA_PAGES = [
    ["#第一課　図書館で",
     "{毎週|まいしゅう}{土曜日|どようび}の{朝|あさ}、わたしは{駅|えき}の{近|ちか}くにある{図書館|としょかん}へ{行|い}きます。"
     "{静|しず}かな{部屋|へや}で{新聞|しんぶん}を{読|よ}んだり、{日本語|にほんご}の{本|ほん}を{借|か}りたりします。"
     "{先週|せんしゅう}は、{昔|むかし}の{町|まち}の{暮|く}らしについて{書|か}かれた{本|ほん}を{見|み}つけました。"
     "{知|し}らない{言葉|ことば}が{多|おお}かったので、{辞書|じしょ}を{引|ひ}きながらゆっくり{読|よ}みました。",
     "{図書館|としょかん}の{人|ひと}はとても{親切|しんせつ}で、{読|よ}みやすい{本|ほん}を{教|おし}えてくれました。"
     "これからも{毎週|まいしゅう}{通|かよ}って、{少|すこ}しずつ{読|よ}める{本|ほん}を{増|ふ}やしたいと{思|おも}います。"],
    ["{雨|あめ}の{日|ひ}は{外|そと}に{出|で}られないので、{家|いえ}で{手紙|てがみ}を{書|か}くことにしています。"
     "{去年|きょねん}{留学|りゅうがく}したときにお{世話|せわ}になった{家族|かぞく}に、{近況|きんきょう}を{知|し}らせるためです。",
     "「{元気|げんき}ですか。」と{書|か}き{始|はじ}めると、{不思議|ふしぎ}なことに{言葉|ことば}が{自然|しぜん}に{出|で}てきます。"
     "{漢字|かんじ}を{間違|まちが}えないように、{何度|なんど}も{読|よ}み{直|なお}してから{送|おく}ります。"],
]
ZH_PAGES = [
    ["#第一课　在图书馆",
     "每个星期六早上，我都去车站附近的图书馆看书。图书馆里非常安静，我常常在那里看报纸，也借一些中文小说。"
     "上个星期，我找到了一本介绍老北京生活的书，内容很有意思。虽然书里有很多我不认识的词，但是我一边查词典一边慢慢地读。",
     "图书馆的工作人员对我很热情，还给我推荐了几本比较容易的书。我打算以后每个星期都来，让自己能看懂的书越来越多。"],
    ["下雨的时候我不能出门，所以就在家里给朋友写信。去年我在上海留学，一个中国家庭给了我很多帮助。",
     "“你好吗？”刚写下这句话，想说的话就自然而然地出来了。为了不写错汉字，我把信读了好几遍才寄出去。"],
]
NO_LINE_START = set("。、，．！？」』）”’")


def _draw_page(lines: list[str], lang: str, page_no: int, rng: random.Random) -> Image.Image:
    W, H = 1240, 1754  # A4 150dpi
    img = Image.new("RGB", (W, H), (250, 248, 242))
    d = ImageDraw.Draw(img)
    size = 34
    font = ImageFont.truetype(FONTS[lang], size)
    small = ImageFont.truetype(FONTS[lang], 15)
    head = ImageFont.truetype(FONTS[lang], 22)
    left, right, top, line_h = 110, W - 110, 190, 80 if lang == "ja" else 66
    d.text((left, 90), "日本語読本" if lang == "ja" else "汉语阅读", font=head, fill=(110, 110, 110))
    y = top
    for raw in lines:
        title = raw.startswith("#")
        f = ImageFont.truetype(FONTS[lang], 42) if title else font
        # 단위: {漢字|かんじ} 묶음 또는 한 글자. 첫 줄은 한 글자 들여쓰기.
        units = []
        for m in re.finditer(r"\{([^|}]+)\|([^}]+)\}|([^{])", raw.lstrip("#")):
            units.append((m.group(1) or m.group(3), m.group(2)))
        x = left + (0 if title else size)
        for base, rt in units:
            w = d.textlength(base, font=f)
            if x + w > right and base[0] not in NO_LINE_START:  # 줄바꿈 (문장부호는 줄 첫머리 금지)
                x, y = left, y + line_h
            if rt and lang == "ja":
                rw = d.textlength(rt, font=small)
                d.text((x + (w - rw) / 2, y - 19), rt, font=small, fill=(40, 40, 40))
            d.text((x, y), base, font=f, fill=(25, 25, 25))
            x += w
        y += line_h + (30 if title else 0)
    d.text((W / 2 - 10, H - 100), str(page_no), font=head, fill=(110, 110, 110))
    return simulate_photo(img, rng)


def simulate_photo(img: Image.Image, rng: random.Random) -> Image.Image:
    """휴대폰 촬영 흉내: 조명 얼룩, 기울기, 흐림, 노이즈."""
    img = img.convert("RGB")
    W, H = img.size
    shade = Image.linear_gradient("L").resize((W, H)).rotate(rng.uniform(20, 70), expand=False)
    img = Image.composite(img, Image.new("RGB", (W, H), (205, 200, 190)), shade.point(lambda v: 150 + v * 105 // 255))
    img = img.rotate(rng.uniform(-1.8, 1.8), resample=Image.BICUBIC, expand=True, fillcolor=(70, 66, 60))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    noise = Image.effect_noise(img.size, 18).convert("RGB")
    img = Image.blend(img, noise, 0.06)
    return img


def make_samples(out_dir: Path) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(7)
    paths = []
    for lang, pages in (("ja", JA_PAGES), ("zh", ZH_PAGES)):
        imgs = [_draw_page(p, lang, i + 1, rng) for i, p in enumerate(pages)]
        path = out_dir / f"sample-{lang}.pdf"
        imgs[0].save(path, "PDF", resolution=150, save_all=True, append_images=imgs[1:])
        paths.append(path)
    return paths
