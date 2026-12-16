# Phone remote

`mobile/` is an Android app for driving coding agents on this PC from a phone: OpenCode, Hermes Agent, or anything else that speaks the [Agent Client Protocol](https://agentclientprotocol.com). The service runs the bridge (`service/phone.mjs`); the app's phone screen shows the pairing code, kept in `~/.redline-remote.json`. Windows asks once whether it may accept connections on private networks; allow it.

Pairing: open the app on the same Wi-Fi. It finds the PC by UDP broadcast on port 47820 (the reply carries the PC's name and addresses, never the code), so you only type the code, once. The app saves every address the PC reports: its LAN addresses, plus its Tailscale IP and MagicDNS name when Tailscale is running. On launch, and whenever the current address stops answering, it tries them all and keeps the first that answers.

From anywhere: install [Tailscale](https://tailscale.com) on the PC and the phone, signed in to the same account. The traffic is WireGuard-encrypted and the port never opens to the internet. Don't forward 47820 on your router instead: the bridge is plain HTTP, guarded only by the pairing code, and it locks an address out for a minute after ten wrong codes.

On the phone:

- **Sessions.** Start one in a recent folder, any git repo in your home folder, or any folder on the PC. An empty session lists the folder's earlier ones, including desktop TUI sessions, to pick back up.
- **Output.** Markdown with tables, task lists and highlighted code with a copy button.
- **Files.** "+" uploads to `<project>/.redline/uploads` (git-ignored) and passes them to the agent. "files" browses the project; tool calls and diffs link to the files they touched.
- **Agent control.** Approve or deny tool calls, read diffs, and switch the model, effort and mode the harness offers. The engine's live speed shows while it works.

Sessions keep running on the PC when the phone sleeps; reopening one replays it.

More harnesses go in `~/.redline-remote.json`:

```json
{ "harnesses": { "claude": { "name": "Claude Code", "command": ["npx", "-y", "@zed-industries/claude-code-acp"] } } }
```

The app is `Redline-Android.apk` on the [releases page](https://github.com/SambuddhaRoy/redline/releases/latest) (Android 11 or newer). To build it yourself: `mobile/gradlew assembleRelease` (JDK 17+, Android SDK 37).
