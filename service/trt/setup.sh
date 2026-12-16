#!/usr/bin/env bash
# TensorRT-LLM inside the "Redline" WSL distro. Runs as root; safe to re-run, which also repairs it.
# stdout: one JSON line per step for service/trt.mjs. Everything else goes to $LOG.
set -euo pipefail

TRTLLM=1.3.0
TORCH=2.14.0
TORCH_INDEX=https://download.pytorch.org/whl/cu132   # not the default cu130: attention kernels for RTX 50 fail to compile with NVRTC 13.0 (TensorRT-LLM #20944)
CUDA_V=13-4                                          # what TensorRT-LLM 1.3.0 is built on
ROOT=/opt/redline
VENV=$ROOT/venv
LOG=/var/log/redline-setup.log

mkdir -p "$ROOT"
exec 3>&1 >>"$LOG" 2>&1
echo "=== setup $(date -Is) ==="
CUR=start
step() { CUR=$1; printf '{"step":"%s"}\n' "$1" >&3; }
trap 'printf "{\"error\":\"%s\",\"log\":%s}\n" "$CUR" "$(tail -n 5 "$LOG" | python3 -c "import json,sys; print(json.dumps(sys.stdin.read()[-600:]))")" >&3' ERR

if [ "$(cat "$ROOT/VERSION" 2>/dev/null)" = "$TRTLLM" ]; then step done; exit 0; fi

step packages
# a user and a default in wsl.conf keep Ubuntu's first-run prompt away if someone opens the distro
id redline >/dev/null 2>&1 || useradd -m -u 1000 -s /bin/bash redline
grep -q '^\[user\]' /etc/wsl.conf 2>/dev/null || printf '\n[user]\ndefault=redline\n' >>/etc/wsl.conf
export DEBIAN_FRONTEND=noninteractive
dpkg --configure -a     # finish anything a killed earlier run left half-installed
apt-get install -y -f
apt-get update
apt-get install -y python3.12-venv python3-dev build-essential libopenmpi-dev openmpi-bin curl ca-certificates

step cuda
# nvcc, NVRTC and headers for the kernels TensorRT-LLM compiles at load. Never a Linux GPU driver: WSL brings its own.
if [ ! -x /usr/local/cuda/bin/nvcc ]; then
  # the ubuntu2404 repo, because the wsl-ubuntu one stops at CUDA 13.3
  curl -fsSLo /tmp/cuda-keyring.deb https://developer.download.nvidia.com/compute/cuda/repos/ubuntu2404/x86_64/cuda-keyring_1.1-1_all.deb
  dpkg -i /tmp/cuda-keyring.deb
  apt-get update
  # the few parts it needs (~0.25 GB); the whole toolkit (~3.5 GB) only if a package name went away
  apt-get install -y cuda-nvcc-$CUDA_V cuda-crt-$CUDA_V cuda-cudart-dev-$CUDA_V cuda-nvrtc-dev-$CUDA_V \
    cuda-driver-dev-$CUDA_V cuda-culibos-dev-$CUDA_V cuda-cupti-$CUDA_V cuda-cccl-$CUDA_V libcurand-dev-$CUDA_V \
    || apt-get install -y cuda-toolkit-$CUDA_V
  # its attention kernels are compiled with exactly /usr/local/cuda/bin/nvcc (#20515)
  [ -e /usr/local/cuda ] || ln -s "/usr/local/cuda-${CUDA_V/-/.}" /usr/local/cuda
fi
/usr/local/cuda/bin/nvcc --version

step pytorch
python3.12 -m venv "$VENV"   # every time: it repairs one a killed run left without pip
"$VENV/bin/pip" install -q --no-cache-dir --upgrade pip wheel
"$VENV/bin/pip" install --no-cache-dir "torch==$TORCH" torchvision --index-url "$TORCH_INDEX"
# pin what we just installed, so the next step can't swap it for a cu130 build
echo "torch==$("$VENV/bin/python" -c 'import torch; print(torch.__version__)')" >"$ROOT/constraints.txt"

step tensorrt
# PyPI only has the source; the wheel (2.2 GB) is on pypi.nvidia.com
"$VENV/bin/pip" install --no-cache-dir "tensorrt_llm==$TRTLLM" --extra-index-url https://pypi.nvidia.com -c "$ROOT/constraints.txt"

step check
"$VENV/bin/python" -c 'import tensorrt_llm, torch; print(tensorrt_llm.__version__, torch.__version__, torch.cuda.get_device_name(0))'
apt-get clean
echo "$TRTLLM" >"$ROOT/VERSION"
step done
