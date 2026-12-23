# Basalt

[Basalt](https://github.com/jesdga95/basalt) is an open source engine (MIT) written for RTX 50 cards. The models screen and settings set it up under "Basalt". Redline downloads version 0.11.0 and a Python of its own into `~/.redline/basalt`, 360 MB in all, and checks both downloads against fixed checksums. "Remove" in settings deletes that folder.

It needs an RTX 50 card and NVIDIA driver 580 or newer. If an earlier Redline installed an older Basalt, the same places offer the update. The old version keeps working until the new one has started once.

## Models

Redline lists every model Basalt runs, with the file that suits your card and system memory, and says when a model needs a bigger PC. The search finds versions other people have made.

Four of them ran on the PC in [speed.md](speed.md), with the desktop and other apps open:

| Model | Read / written, tokens a second | Coding tasks | System memory left |
|---|---|---|---|
| Qwen4 35B-A3B, STQ 3-bit | 5,947 / 273 | 63 of 72 | 4 GB |
| Muse Glimmer 1.5 30B, STQ 2.5-bit | 2,395 / 66 | 24 of 24 | 11 GB |
| Gemma 4 26B-A4B, NVFP4 | 6,822 / 140 | 21 of 24 | 4 GB |
| Inkling 2 Mini, NVFP4 | 7,136 / 150 | 72 of 72 | 2 to 3 GB, when it fits |

Speeds are medians of five prompts of about 15,000 tokens at 64K context. The coding tasks are 12 functions with hidden checks, written several times each. Muse Glimmer and Gemma ran the first 24, of which Qwen4 passed 21. Inkling ran on Basalt 0.8.0. Qwen4 on llama.cpp passed 62 of the same 72, reading 1,724 and writing 162. The other models are listed from Basalt's own documentation, and the screen says we haven't tested them.

Qwen4 also found a code word at every place we hid it, in prompts of up to 103,000 tokens.

## Which one fits

- **Qwen4** is the one to start with. What the card can't hold, about 4 GB, waits in system memory.
- **Muse Glimmer** fits on the card whole and takes under 3 GB of system memory. Take it when memory is short, or when getting the code right matters more than speed. Its drafter needs about 13 GB of the card free. With less, Redline turns the drafter off, and the speeds above are without it. We haven't measured it with the drafter.
- **Gemma** does as well as Qwen4 on those tasks, but writes half as fast and keeps about 7 GB in system memory.
- **Inkling** codes best of the four. It locks 8 to 11 GB of itself in system memory. At 64K it takes 13 GB of free memory when the desktop uses 1 GB of the card, and 15 GB when it uses 4. On a 32 GB PC with a browser open that often isn't there.

Redline checks this before loading, and the list shows what a model is short of right now. If Inkling has no room and you also have its GGUF, the message offers to load that on llama.cpp.

## Inkling compared with llama.cpp

Measured on Basalt 0.8.0 at 64K context:

| | llama.cpp | Basalt |
|---|---|---|
| Read, tokens a second | 2,109 | 7,136 |
| Written, tokens a second | 48 | 150 |
| Eight jobs through OpenCode | 8 of 8 in 29 min | 8 of 8 in 9.5 min |

The jobs were four, twice each: fix five bugs, add a feature across files, split a file into modules, and add an agent to a copy of Redline's own code. Hidden checks decided whether each one passed. Three of the split jobs could not delete the old file, because the test blocked that command. They were checked again with the file removed.

At 128K context a conversation grew to 117,000 tokens. Each turn started within 3 seconds and wrote 122 to 170 tokens a second, and the model still knew code words from the first messages.

## Limits

- Its files are a format of their own. A GGUF of the same model doesn't work with it, so having both takes twice the space.
- If other apps take the memory while it works, Basalt stops the answer with "RAM low". Close something and ask again.
- Windows' Smart App Control blocks it, because the program isn't signed. Redline checks that during setup and says so.
- In one run Inkling repeated a command the agent had refused 237 times before it moved on. It still finished the job.
- The first answer after loading is slower, about half speed on a long prompt.
- Extra flags and the speculative decoding switch don't apply.
