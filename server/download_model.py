import os
from huggingface_hub import snapshot_download

snapshot_download(
    repo_id="Sharjeelbaig/moonshine-streaming-tiny-ar-tadabbur-onnx",
    local_dir=os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "moonshine-ar"),
    allow_patterns=["encoder_q8.onnx", "decoder_q8.onnx", "tokenizer.json"],
)
print("Download complete!")
