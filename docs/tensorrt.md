# TensorRT

The models screen sets it up under "TensorRT". It downloads Ubuntu, PyTorch, the CUDA compiler and TensorRT-LLM 1.3.0 into a WSL distro named `Redline`, about 18 GB in `~/.redline/trt`, and never touches your other distros. It needs an RTX 30 card or newer (RTX 50 for the NVFP4 models), driver 615 or newer, and WSL 2.4.4 or newer. "Remove" in settings deletes the distro and everything in it.

How it compares with llama.cpp:

- The model, its cache and its buffers must all fit in VRAM. Nothing spills into system memory. Redline checks before it loads, and says how much is missing.
- Loading takes 60 to 95 seconds instead of seconds, because the engine compiles its kernels each time. WSL reads Windows files at 130 MB/s, so Redline pipes the model in as a tar stream (520 MB/s) and keeps the last one on the Linux disk.
- The models with recurrent layers (the 2B, 4B and 9B) can only resume a prompt where the engine kept a snapshot of that state. Redline turns that on. Without it every agent turn read the whole conversation again.
- It refuses requests with fields it doesn't know, so Redline drops those.
