# Walking pad protocol

This is the Bluetooth Low Energy protocol of the walking pad, as far as Padwalk implements it. Every fact here comes from `web/protocol.js`, its tests in `web/protocol.test.js`, and the watch's port in `watch/app/src/main/kotlin/.../PadProtocol.kt` and `PadLink.kt`. Where the code does not say, this page says "unknown".

Tested on one pad: a Superun or DeerRun BA-series model that advertises as `PitPat-T01`. Other models and firmware may differ.

## Finding the pad

- Advertised name: starts with `PitPat` (the tested pad: `PitPat-T01`).
- The dashboard's device picker accepts a device whose name starts with `PitPat`, or that offers service `0xFBA0`. The watch's scan applies the same two rules.
- The pad accepts one Bluetooth connection at a time.

## GATT

| Role | UUID | Use |
| --- | --- | --- |
| Service | `0xFBA0` (`0000fba0-0000-1000-8000-00805f9b34fb`) | |
| Write characteristic | `0xFBA1` | Commands and heartbeats. Both clients write with response. |
| Notify characteristic | `0xFBA2` | Status frames from the pad. |

Status frames are 31 bytes or longer, more than the 20-byte payload a link starts with. The watch asks for an MTU of 185 before it subscribes. The dashboard does not set the MTU and leaves it to the browser.

## Framing

All packets, in both directions, share one frame:

| Byte | Content |
| --- | --- |
| 0 | Frame type. `0x6A` in everything Padwalk sends. `0x66` and `0x67` in the status frames captured from the tested pad. |
| 1 | Total length of the frame in bytes. |
| 2 to n-3 | Payload. |
| n-2 | Checksum: XOR of bytes 1 to n-3. |
| n-1 | End marker `0x43`. |

Multi-byte fields are big endian.

## Heartbeat

```
6a 05 fd f8 43
```

Byte 2 (`0xFD`) has an unknown meaning. Byte 3 is the checksum of bytes 1 and 2.

## One answer per status frame

The pad sends a status frame about once a second, and expects an answer to each one (comment in `PadLink.kt`). Both clients follow the same rule:

- Each status frame is answered with one write: the waiting command if there is one, otherwise the heartbeat. A frame that arrives while the previous write is still in progress gets no answer of its own.
- A command therefore waits for the next status frame, up to about a second.
- One command waits at a time. A stop is never replaced by a later command. On the dashboard, a pause can only be replaced by a stop.
- When no frame has arrived for 4 seconds, the link counts as silent. Only a stop is still accepted then, and it is written at once instead of waiting for a frame. The dashboard retries it every 300 ms until the write succeeds.
- Right after it subscribes, the watch writes once anyway (the heartbeat, unless a command waits) if no frame has arrived within a second. Whether the pad needs this is unknown.

What the pad does when a frame goes unanswered, and how long it waits before it drops the link, is unknown. When the link drops, the belt keeps doing whatever it was doing (comment in `PadLink.kt`).

## Commands

Commands are 23 bytes. Start, set speed, pause and stop share one layout.

| Byte | Content |
| --- | --- |
| 0 | `0x6A` |
| 1 | `0x17` (23, the length) |
| 2 to 5 | `0x00`. Meaning unknown. |
| 6 to 7 | Speed, u16, in thousandths of km/h (3500 is 3.5 km/h). |
| 8 | Mode: `1` for start, pause and stop, `5` for set speed. |
| 9 | `0x00`. Meaning unknown. |
| 10 | User weight in kg, 1 to 255. |
| 11 | `0x00`. Meaning unknown. |
| 12 | Action: `4` start or run, `2` pause, `0` stop. |
| 13 to 20 | User id, u64: `58965456623` (`00 00 00 0d ba 9d 76 ef`). See [The user id](#the-user-id). |
| 21 | Checksum: XOR of bytes 1 to 20. |
| 22 | `0x43` |

| Command | Mode (byte 8) | Action (byte 12) |
| --- | --- | --- |
| Start, or resume from pause | 1 | 4 |
| Set speed | 5 | 4 |
| Pause | 1 | 2 |
| Stop | 1 | 0 |

Examples, from `web/protocol.js`:

```
start at 2.0 km/h, 80 kg     6a 17 00 00 00 00 07 d0 01 00 50 00 04 00 00 00 0d ba 9d 76 ef 26 43
set speed 3.5 km/h, 72 kg    6a 17 00 00 00 00 0d ac 05 00 48 00 04 00 00 00 0d ba 9d 76 ef 4c 43
pause, 72 kg                 6a 17 00 00 00 00 0d ac 01 00 48 00 02 00 00 00 0d ba 9d 76 ef 4e 43
stop, 72 kg                  6a 17 00 00 00 00 0d ac 01 00 48 00 00 00 00 00 0d ba 9d 76 ef 4c 43
```

Notes:

- The speed field is filled on every command. The dashboard sends its current target speed. The watch sends its target, or 0 in the stop it sends when its session ends. Whether the pad reads the speed on pause and stop is unknown.
- The dashboard sends the weight from Settings, rounded, or 80 kg when none is set. The watch always sends 80 kg. What the pad does with the weight is unknown.
- Both clients keep speeds between 1.0 km/h and the pad's reported maximum, in steps of 0.1 km/h. Whether the pad accepts other values is unknown.
- The packet layout follows KeiranY/PitPat-WebBT. `web/protocol.test.js` checks every command at every speed from 1.0 to 6.0 km/h against that project's packet builder, byte for byte.

## Buzzer

The buzzer command mutes or unmutes the pad's beeps. It was recovered from the official app, via hdxsfbr/walkingpad, and confirmed on the tested pad.

| Byte | Content |
| --- | --- |
| 0 | `0x6A` |
| 1 | `0x17` |
| 2 | `0xF1` |
| 3 to 11 | `0x00` |
| 12 | `0x10` to mute, `0x00` to unmute |
| 13 to 19 | `0x00` (no user id) |
| 20 | `0x01` |
| 21 | Checksum: XOR of bytes 1 to 20 |
| 22 | `0x43` |

```
mute     6a 17 f1 00 00 00 00 00 00 00 00 00 10 00 00 00 00 00 00 00 01 f7 43
unmute   6a 17 f1 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 e7 43
```

The tests hold the mute packet as the pad accepted it, and the frame the pad sent right after it, which reports the beeps as off. The unmute packet differs only in byte 12.

The low bits of byte 12 are zero, the same as in a stop command. The dashboard therefore offers the buzzer only while the belt is stopped. What the command does while the belt moves is unknown. The watch app has no buzzer command.

## Status frames

The pad notifies status frames on `0xFBA2`. A frame is accepted when it is at least 31 bytes long, byte 1 equals its length, it ends in `0x43`, and its checksum matches. Anything else is dropped. The dashboard writes dropped frames to its connection log in hex.

Two frame types were captured from the tested pad, both with the belt stopped: `0x66` (53 bytes) and `0x67` (65 bytes). Why there are two types, and how often each arrives, is unknown. The parser does not look at byte 0, except for the buzzer bit.

| Byte | Field | Notes |
| --- | --- | --- |
| 0 | Frame type | `0x66` or `0x67` seen. |
| 1 | Length | |
| 2 | Unknown | |
| 3 to 4 | Speed, u16 | Thousandths of the pad's unit (km/h, or mph when the imperial bit is set). |
| 5 to 6 | Unknown | |
| 7 to 10 | Distance, u32 | Read as metres. |
| 11 to 13 | Unknown | |
| 14 to 17 | Steps, u32 | The pad's step count. |
| 18 to 19 | Kilocalories, u16 | The pad's own estimate. |
| 20 to 23 | Duration, u32 | Milliseconds. Parsed, but the dashboard measures walk time itself. |
| 24 to 25 | Unknown | |
| 26 | Flags | See below. |
| 27 to 28 | Maximum speed, u16 | Thousandths of km/h. Accepted when between 1000 and 8000, otherwise 6000 is assumed. The tested pad reports 6000. |
| 29 to n-3 | Mostly unknown | See below. |
| n-2 | Checksum | XOR of bytes 1 to n-3. |
| n-1 | `0x43` | |

Known parts beyond byte 28:

- In the `0x67` frame (65 bytes), bit 0 of byte 47 is the beeps setting: 1 on, 0 muted.
- The pad carries text that may identify the unit. The captures in the tests replace it with zeros (comment in `web/protocol.test.js`). The `0x66` capture has 16 ASCII `0` characters at bytes 32 to 47. Where else such text appears, and what it means, is unknown.

The pad's counters may or may not reset between walks. The dashboard and the watch add up frame-to-frame differences, and treat a counter that went backwards as a reset.

The maximum speed field and the status checksum were inferred from frames captured on the tested pad.

### Flags (byte 26)

| Bits | Meaning |
| --- | --- |
| `flags & 0x18` = `0x00` | Stopped |
| `flags & 0x18` = `0x08` | Running |
| `flags & 0x18` = `0x10` | Paused |
| `flags & 0x18` = `0x18` | Starting |
| `0x80` | Imperial units. The dashboard then labels the speed mph. |
| Other bits | Unknown |

The imperial bit is not set in any captured frame, and imperial mode is untested. Whether distance is then still in metres is unknown.

## The user id

Bytes 13 to 20 of every start, speed, pause and stop command carry the constant `58965456623`. It comes from KeiranY/PitPat-WebBT: the reference packet builder in the tests, copied verbatim from that project, uses the same value.

As far as is known, it is not a per-user secret. Every copy of the dashboard and the watch app sends the same value, the tested pad accepts it, and the buzzer packet carries zeros in those bytes and is accepted too. Whether the pad checks the id at all is unknown.

## Unknown

- The meaning of command bytes 2 to 5, 9 and 11, and of byte 20 in the buzzer packet.
- The meaning of byte 2 (`0xFD`) in the heartbeat.
- Status bytes 2, 5 to 6, 11 to 13, 24 to 25, and most bytes from 29 on.
- Flag bits other than those listed.
- Why there are two status frame types.
- How long the pad waits for an answer before it drops the link, and whether it ever stops the belt on its own after the link drops.
- Whether the pad reads the speed field of pause and stop commands, what it does with the weight, and whether it checks the user id.
- What the buzzer command does while the belt moves.
- Units in imperial mode.
- Whether other models and firmware versions use the same layout.

## Keeping the two implementations in step

`web/protocol.js` (the dashboard) and `PadProtocol.kt` (the watch) implement this protocol twice. `PadProtocolTest.kt` holds byte vectors produced by `protocol.js`. Change both files and the vectors together, and update this page.
