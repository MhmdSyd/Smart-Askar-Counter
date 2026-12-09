"""Builds the test fixtures for web.test.js:

  * expected results from the PYTHON implementation (matcher, difflib ratio, audio prep)
  * two small trained tokenizers (Metaspace + ByteLevel) with Python's expected ids / text
  * tiny synthetic encoder/decoder ONNX models that mimic the Moonshine I/O contract

    pip install onnx tokenizers numpy
    python mobile/tests/make_fixtures.py
"""
import os
import sys
import json
import base64
import random
import difflib
import numpy as np
import onnx
from onnx import helper, TensorProto, numpy_helper
from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "server"))
import azkar as az       # noqa: E402
import audio as au       # noqa: E402

OUT = os.path.join(HERE, "fixtures")
os.makedirs(os.path.join(OUT, "engine"), exist_ok=True)
rnd = random.Random(7)
DEFAULT = az.load_default_azkar()
LETTERS = "ابتثجحخدذرزسشصضطظعغفقكلمنهوي"


def dump(name, obj):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)


# ---------------- matcher: ratios + match cases ----------------
ratios = []
for _ in range(400):
    a = "".join(rnd.choice(LETTERS) for _ in range(rnd.randint(1, 26)))
    b = "".join(rnd.choice(LETTERS) for _ in range(rnd.randint(1, 26)))
    if rnd.random() < 0.5:  # related strings are the interesting ones
        b = "".join(c for c in a if rnd.random() > 0.15) + rnd.choice(LETTERS)
    ratios.append([a, b, difflib.SequenceMatcher(None, a, b).ratio()])

custom = DEFAULT + [{"id": "c_1", "text": "ربنا آتنا في الدنيا حسنة", "target": 10}]
aliased = [dict(z, aliases=["كلام غير مفهوم"] if z["id"] == "istighfar" else []) for z in DEFAULT]
texts = ["سبحان الله", "سبحان الله سبحان الله سبحان الله", "سُبْحَانَ اللَّهِ وَبِحَمْدِهِ", "الحمد لله الله اكبر",
         "لا اله الا الله", "لاحول ولا قوة الا بالله", "مرحبا كيف حالك", "كلام غير مفهوم",
         "ربنا اتنا في الدنيا حسنه", "اللهم صلي وسلم علي نبينا محمد", ""]
words = [w for z in custom for w in az.normalize_words(z["text"])]
for _ in range(200):  # random noisy sentences built from azkar words
    ws = [rnd.choice(words) for _ in range(rnd.randint(1, 7))]
    ws = ["".join(c for c in w if rnd.random() > 0.08) for w in ws]
    texts.append(" ".join(ws))
cases = []
for lst in (DEFAULT, custom, aliased):
    for t in texts:
        cases.append({"azkar": lst, "text": t, "expected": az.match_azkar(t, lst)})
dump("matcher.json", {"ratios": ratios, "cases": cases,
                      "variants": az.scoring_variants(aliased)})

# ---------------- audio preparation parity ----------------
rng = np.random.default_rng(3)
sig = np.concatenate([np.zeros(4800), rng.normal(0, 0.2, 8000), np.zeros(6400)]).astype(np.float32)
pcm = (np.clip(sig, -1, 1) * 32767).astype("<i2")
out = au.prepare_audio(pcm.astype(np.float32) / 32768.0)
dump("audio.json", {"pcm": base64.b64encode(pcm.tobytes()).decode(), "length": int(len(out)),
                    "abs_sum": float(np.abs(out).sum()), "samples": [float(x) for x in out[::499]]})

# ---------------- tokenizers ----------------
corpus = [z["text"] for z in DEFAULT] + ["كلام غير مفهوم", "ربنا آتنا في الدنيا حسنة"]
corpus = [az.strip_diacritics(c) for c in corpus] * 20


def train(kind):
    tok = Tokenizer(models.BPE(unk_token="<unk>"))
    specials = ["<unk>", "<s>", "</s>"]
    if kind == "metaspace":
        tok.pre_tokenizer = pre_tokenizers.Metaspace()
        tok.decoder = decoders.Metaspace()
        tr = trainers.BpeTrainer(vocab_size=300, special_tokens=specials)
    else:
        tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
        tok.decoder = decoders.ByteLevel()
        tr = trainers.BpeTrainer(vocab_size=400, special_tokens=specials,
                                 initial_alphabet=pre_tokenizers.ByteLevel.alphabet())
    tok.train_from_iterator(corpus, tr)
    return tok


tok_texts = [z["text"] for z in DEFAULT] + ["كلام غير مفهوم", "سبحان الله سبحان الله", "ربنا آتنا في الدنيا حسنة"]
tok_cases = {}
for kind in ("metaspace", "bytelevel"):
    t = train(kind)
    t.save(os.path.join(OUT, f"tok_{kind}.json"))
    tok_cases[kind] = [{"text": s, "ids": t.encode(s, add_special_tokens=False).ids,
                        "decoded": t.decode(t.encode(s, add_special_tokens=False).ids, skip_special_tokens=True)}
                       for s in tok_texts]
dump("tokenizers.json", tok_cases)

# ---------------- synthetic Moonshine-like ONNX models ----------------
tok = train("metaspace")
GARBAGE = "ضضضض"
tok.add_tokens([GARBAGE])
tok.save(os.path.join(OUT, "engine", "tokenizer.json"))
g_id = tok.token_to_id(GARBAGE)
assert tok.decode([g_id], skip_special_tokens=True).strip() == GARBAGE
V = tok.get_vocab_size(with_added_tokens=True)
BOS, EOS = 1, 2


def save(model, name):
    model.ir_version = 8
    onnx.checker.check_model(model)
    onnx.save(model, os.path.join(OUT, "engine", name))


# encoder: [1, N] -> [1, N/80, 80]   (names + dtypes like the real model)
enc = helper.make_graph(
    [helper.make_node("Reshape", ["input_values", "shape"], ["hidden_states"])], "enc",
    [helper.make_tensor_value_info("input_values", TensorProto.FLOAT, [1, "N"])],
    [helper.make_tensor_value_info("hidden_states", TensorProto.FLOAT, [1, "T", 80])],
    [numpy_helper.from_array(np.array([1, -1, 80], dtype=np.int64), "shape")])
save(helper.make_model(enc, opset_imports=[helper.make_opsetid("", 13)]), "encoder_q8.onnx")


def decoder(W, name):
    """logits[1, V] = W[last input token]  (a bigram table => fully predictable decoding)"""
    g = helper.make_graph(
        [helper.make_node("Gather", ["input_ids", "idx"], ["last"], axis=1),
         helper.make_node("Gather", ["W", "last"], ["rows"], axis=0),
         helper.make_node("Reshape", ["rows", "shape"], ["logits"])], "dec",
        [helper.make_tensor_value_info("input_ids", TensorProto.INT64, [1, "T"]),
         helper.make_tensor_value_info("encoder_hidden_states", TensorProto.FLOAT, [1, "S", 80])],
        [helper.make_tensor_value_info("logits", TensorProto.FLOAT, [1, V])],
        [numpy_helper.from_array(W.astype(np.float32), "W"),
         numpy_helper.from_array(np.array([-1], dtype=np.int64), "idx"),
         numpy_helper.from_array(np.array([1, V], dtype=np.int64), "shape")])
    save(helper.make_model(g, opset_imports=[helper.make_opsetid("", 13)]), name)


def chain(W, ids, first=10.0):
    assert len(set(ids)) == len(ids) and BOS not in ids and EOS not in ids, "pick a text with unique tokens"
    prev = BOS
    for i, t in enumerate(ids):
        W[prev, t] = first if i == 0 else 10.0
        prev = t
    W[prev, EOS] = 10.0


sub_ids = tok.encode("سبحان الله", add_special_tokens=False).ids
W = np.zeros((V, V))
chain(W, sub_ids)                       # greedy decoding reproduces "سبحان الله"
decoder(W, "decoder_q8.onnx")

W2 = np.zeros((V, V))
W2[BOS, g_id], W2[g_id, EOS] = 10.0, 10.0   # greedy says: garbage
chain(W2, sub_ids, first=9.5)               # ...but "سبحان الله" is a close second
decoder(W2, "decoder_rescue.onnx")
dump("engine.json", {"sub_ids": sub_ids, "garbage": GARBAGE, "vocab": V})
print("fixtures written to", OUT)
