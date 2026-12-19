# Basalt

[Basalt](https://github.com/jesdga95/basalt) is an open source engine (MIT) written for RTX 50 cards. The models screen and settings set it up under "Basalt". Redline downloads version 0.8.0 and a Python of its own into `~/.redline/basalt`, 360 MB in all, and checks both downloads against fixed checksums. "Remove" in settings deletes that folder.

It needs an RTX 50 card and NVIDIA driver 580 or newer. Its model, Inkling 2 Mini, was tested with 16 GB of card memory and 32 GB of system memory, so Redline doesn't offer it below that.

## Compared with llama.cpp

Inkling 2 Mini at 64K context, with the desktop and other apps open:

| | llama.cpp | Basalt |
|---|---|---|
| Read, tokens a second | 2,109 | 7,136 |
| Written, tokens a second | 48 | 150 |
| Eight jobs through OpenCode | 8 of 8 in 29 min | 8 of 8 in 9.5 min |

The jobs were four, twice each: fix five bugs, add a feature across files, split a file into modules, and add an agent to a copy of Redline's own code. Hidden checks decided whether each one passed. Three of the split jobs could not delete the old file, because the test blocked that command. They were checked again with the file removed.

At 128K context a conversation grew to 117,000 tokens. Each turn started within 3 seconds and wrote 122 to 170 tokens a second, and the model still knew code words from the first messages.

## Limits

- It runs one model for now, from a file of its own format. The GGUF of the same model doesn't work with it, so having both takes 36 GB.
- Memory is tight on a 32 GB PC. The card holds what fits and the rest of the model, 8 to 11 GB, is locked in system memory. At 64K that takes 13 GB of free memory when the desktop uses 1 GB of the card, and 15 GB when it uses 4. Redline works this out before loading and says how much to free up. A smaller context needs less.
- If other apps take the memory while it works, Basalt stops the answer with "RAM low". Close something and ask again.
- Windows' Smart App Control blocks it, because the program isn't signed. Redline checks that during setup and says so.
- In one run the model repeated a command the agent had refused 237 times before it moved on. It still finished the job.
- The first answer after loading is slower, about half speed on a long prompt.
- Extra flags and the speculative decoding switch don't apply. Its drafter is always on.

Its Qwen4 35B-A3B read 5,917 tokens a second against 1,724 here, and wrote 178 against 162. It isn't offered: with the settings that make it fastest, free system memory fell below 2 GB.
