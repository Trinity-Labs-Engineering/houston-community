# Artemis Communication Protocol (ACP) V1.1 - UART 460800

ACP carries binary control messages between the Pi/brain and Artemis devices. The
README "3 Byte Complete System Relay Megapacket" is used as the compact payload
for the audio-routing opcode, rather than being sent as an unframed raw packet.
LED updates are carried by their own opcode so route changes and UI feedback can
be acknowledged, retried, and evolved independently.

## 1) Physical Layer (UART)
- Baud: 460800
- Format: 8N1
- Direction: full duplex recommended, request/response master-driven with the Pi as master
- Suggested max payload (MTU): 64 bytes to keep latency and resync quick at 460800

## 2) Framing (Byte Stream)
ACP packets are framed using **COBS** with `0x00` as the delimiter.

**On wire:**
- Transmit: `0x00 + COBS_ENCODE(core_packet) + 0x00`
- Receive: treat a leading `0x00` as the start of an ACP frame, collect bytes
  until the next `0x00`, then COBS-decode to recover `core_packet`.
- Empty frames are ignored.
- Malformed COBS frames, invalid lengths, and CRC failures are dropped and
  counted locally. They are not answered because the envelope cannot be trusted.

The leading delimiter lets ACP coexist with the legacy newline-terminated ASCII
debug shell on the same UART: text commands never begin with `0x00`, while ACP
frames always do.

Why COBS:
- Guaranteed resync at delimiter
- Robust against random bytes or dropped bytes
- Works with binary payloads

## 3) Core Packet (decoded, before COBS)
| Field | Size | Notes |
|---|---:|---|
| CMD | 1 | Command byte, including req/resp and ack bits |
| LEN | 1 | Payload length in bytes, 0-255 |
| PAYLOAD | 0-255 | Per-command payload |
| CRC16 | 2 | CRC-16/CCITT-FALSE over `CMD || LEN || PAYLOAD` |

**Total core length:** `1 + 1 + LEN + 2`

### CRC16 definition
- CRC: **CRC-16/CCITT-FALSE**
- Poly: `0x1021`
- Init: `0xFFFF`
- RefIn/RefOut: false
- XorOut: `0x0000`
- CRC byte order: **little-endian** on wire, `CRC_L`, `CRC_H`

## 4) CMD Byte Layout
| Bits | Name | Meaning |
|---|---|---|
| 7 | RESP | 0=request, 1=response/event-style payload |
| 6 | ACK_REQ | Request expects a response when set. Clear for normal events. |
| 5..0 | OPCODE | 0x00-0x3F |

**Rules**
- A response uses the same OPCODE as the request.
- If `ACK_REQ=1`, the receiver must reply with a response.
- Broadcast requests must clear `ACK_REQ`.
- Opcodes above `0x3F` cannot fit in the current CMD layout. Faults and events use normal 6-bit opcodes and put fault details in the payload.

## 5) Common Payload Envelope
This keeps commands routable and gives all request/response pairs a sequence key.

### Request payload, master to device
| Byte | Name | Notes |
|---:|---|---|
| 0 | DEST_ID | Target device ID |
| 1 | SEQ | Sequence number, 0-255 |
| 2.. | DATA | Command-specific |

### Response payload, device to master
| Byte | Name | Notes |
|---:|---|---|
| 0 | SRC_ID | Responding device ID |
| 1 | SEQ | Echoed sequence number |
| 2 | STATUS | 0=OK, otherwise error |
| 3.. | DATA | Command-specific |

Command tables below use absolute byte indexes within `PAYLOAD`, so request DATA
starts at byte 2 and response DATA starts at byte 3.

## 6) Device IDs
| ID | Device |
|---:|---|
| 0x00 | Pi / Brain |
| 0x01 | STM32 Coordinator |
| 0xFF | Broadcast, no response allowed |

## 7) STATUS Codes
| Code | Name | Meaning |
|---:|---|---|
| 0x00 | OK | Success |
| 0x01 | BAD_LEN | Length invalid for opcode |
| 0x02 | BAD_CRC | CRC mismatch |
| 0x03 | UNKNOWN_CMD | Opcode not supported |
| 0x04 | INVALID_PARAM | Parameter/value out of range |
| 0x05 | BUSY | Queue full or temporarily unavailable |
| 0x06 | NOT_SUPPORTED | Feature not present on this device |
| 0x07 | INTERNAL_ERROR | Unexpected failure |

## 8) Reliability
- Pi is master: devices only send unsolicited events if enabled.
- Timeout recommendation while the Pi waits for a response: **50 ms**
- Retries: **2** retries, for 3 total attempts
- De-duplication on the device: cache the last `(SRC_ID, OPCODE, SEQ)` and re-send the last response if repeated

## 9) Opcodes
| OPCODE | Name | Direction | Purpose |
|---:|---|---|---|
| 0x00 | PING | Req/Resp | Link sanity |
| 0x01 | GET_VERSION | Req/Resp | Firmware/protocol version |
| 0x02 | GET_STATUS | Req/Resp | Health and active route summary |
| 0x03 | RESET | Req/Resp | Soft reset, optional |
| 0x04 | GET_CAPS | Req/Resp | MTU, features, routing/LED/mixer support |
| 0x10 | AUDIO_ROUTE_SET | Req/Resp | Apply an audio route, optionally with concatenated mixer targets |
| 0x11 | AUDIO_ROUTE_GET_ACTIVE | Req/Resp | Return the currently applied 3-byte audio route state |
| 0x12 | LED_SET | Req/Resp | Standalone LED opcode/RGB update |
| 0x20 | MIXER_SET | Req/Resp | Set LM1972 mixer/attenuator state |
| 0x21 | MIXER_GET | Req/Resp | Get current mixer/attenuator state |
| 0x22 | PARAM_SET | Req/Resp | Generic typed parameter write, optional |
| 0x23 | PARAM_GET | Req/Resp | Generic typed parameter read, optional |
| 0x2E | TEXT_EXEC | Req/Resp | Execute one legacy ASCII command through ACP |
| 0x2F | TEXT_READ | Req/Resp | Read more captured legacy-command output |
| 0x30 | MIDI_TX_BUNDLE | Req/Resp | Pi to STM32 MIDI transmit bundle, planned |
| 0x31 | MIDI_RX_EVENT | Event | STM32 to Pi MIDI receive bundle, planned |
| 0x32 | MIDI_GET_STATS | Req/Resp | MIDI drops, queue fill, ports, planned |
| 0x33 | MIDI_CFG | Req/Resp | Enable MIDI events and filters, planned |
| 0x34 | FOOTSW_EVENT | Event | Footswitch change event |
| 0x35 | FAULT_EVENT | Event | Brownout, overtemp, watchdog, or internal fault |

Notes:
- Event packets are sent with `ACK_REQ=0` by default.
- If guaranteed delivery is ever needed for events, set `ACK_REQ=1` sparingly.
- MIDI and generic PARAM opcodes are part of the protocol plan, not the recommended first implementation slice.

---

# 10) Command Payload Formats

## 10.1 PING (0x00)
Request DATA: none

Response DATA: none

## 10.2 GET_VERSION (0x01)
Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | proto_major | ACP major |
| 4 | proto_minor | ACP minor |
| 5 | fw_major | Firmware major |
| 6 | fw_minor | Firmware minor |
| 7 | device_type | 0=Pi, 1=Coordinator, 2=Knob, 3=Audio |

This firmware revision reports protocol `1.1` and firmware `1.1`.

## 10.3 GET_STATUS (0x02)
Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | uart_rx_fill | Current UART RX ring fill level |
| 4 | uart_rx_drops_sat | Saturated UART RX drop counter |
| 5 | uart_rx_errors_sat | Saturated UART RX hardware error counter |
| 6 | acp_bad_frames_sat | Saturated malformed/CRC-failed ACP frame counter |
| 7 | route_iov | Current applied ACP route IOV byte |
| 8 | route_slots | Current applied ACP route slot byte |
| 9 | route_misc | Current applied ACP route misc byte |

## 10.4 GET_CAPS (0x04)
Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | mtu | Maximum ACP payload length accepted by this device |
| 4..5 | feature_bits | uint16 LE, see below |
| 6..7 | route_slot_count | uint16 LE, `647` in the current firmware |
| 8 | text_chunk_max | Maximum bytes returned in one text-output chunk |

Feature bits:
| Bit | Meaning |
|---:|---|
| 0 | `AUDIO_ROUTE_SET` safe subset |
| 1 | `LED_SET` supported |
| 2 | `MIXER_SET`/`MIXER_GET` supported |
| 3 | `TEXT_EXEC`/`TEXT_READ` supported |
| 4 | Legacy ASCII shell also accepted directly on UART |
| 5 | `AUDIO_ROUTE_SET` accepts concatenated `MIXER_SET` DATA |
| 6 | Paired, reorderable `L1/VL1` and `L2/VL2` route anchors |

## 10.5 AUDIO_ROUTE_SET (0x10)
`AUDIO_ROUTE_SET` carries the README 3-byte relay megapacket as a framed,
CRC-protected ACP payload. This replaces the older bank/patch payload shape.
It can also carry one or more concatenated `MIXER_SET` DATA blocks so a full
route transition fades up directly to the new mixer levels.

Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2 | route_iov | Input/output/virtual state byte |
| 3 | route_slots | Bus A/B loop-order state code |
| 4 | route_misc | Mute, phase, Loop 6/7, L1/L2 physical bypass, and route-slot bank bits |
| 5.. | mixer_set_data | Optional sequence of 3-byte `MIXER_SET` DATA blocks; no embedded opcode or envelope |

Valid request lengths:
- `LEN=5 + (3 * N)`, where `N=0..19`: envelope, the 3-byte route state, and
  zero or more complete `MIXER_SET` DATA blocks

All route and mixer fields are validated before firmware changes any hardware.
For a full route (the decoded route-slot index is not zero), firmware retains
the existing fade-down, relay-settle, and fade-up timing. It stages each
appended mixer block while the LM1972 outputs are at the bottom of that routing
fade, then uses the resulting mixer state as the fade-up target. This removes
the level discontinuity caused by sending a separate `MIXER_SET` after the route
has already faded back to its old level. Concatenation does not add ramp steps
or extend the relay-settle delay.

Appended mixer blocks use the same order-dependent semantics as separate
`MIXER_SET` requests. Two blocks may therefore set distinct Bus A and Bus B
levels. With decoded route-slot index 0 (the no-topology-change sentinel) there
is no routing fade; appended mixer blocks are applied immediately after the
route fields.

Example DATA for a full route followed by Bus A and Bus B targets:
`[route_iov, route_slots, route_misc, a_flags, a_cB_lo, a_cB_hi,
b_flags, b_cB_lo, b_cB_hi]`.

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | applied_route_iov | Effective applied IOV byte |
| 4 | applied_route_slots | Echo of accepted/applied byte 3 |
| 5 | applied_route_misc | Effective applied misc byte |

If an L1 or L2 anchor is absent, firmware canonicalizes the response and active
route cache so both members of that pair report bypassed. The response can
therefore differ from the request even though the request was valid.

### 10.3.1 `route_iov` Byte
The high nibble selects physical I/O endpoints. A bit value of 0 means jack 1;
a bit value of 1 means jack 2.

| Bit | Name | 0 | 1 |
|---:|---|---|---|
| 7 | A_IN_SELECT | Bus A input 1 | Bus A input 2 |
| 6 | B_IN_SELECT | Bus B input 1 | Bus B input 2 |
| 5 | A_OUT_SELECT | Bus A output 1 | Bus A output 2 |
| 4 | B_OUT_SELECT | Bus B output 1 | Bus B output 2 |
| 3 | V1_BYPASS | V1 active | V1 bypassed |
| 2 | LEFT_MIX_SELECT | Left output uses physical bus | Left output uses MIX |
| 1 | V2_BYPASS | VL2 active at the L2 anchor | VL2 bypassed |
| 0 | RIGHT_MIX_SELECT | Right output uses physical bus | Right output uses MIX |

The physical output bits must form a supported base pair: `0x10` routes Bus A to
left/output 1 and Bus B to right/output 2, while `0x20` swaps them. The MIX bits
then override either side onto the mixed output path. `0x00` and `0x30` remain
unsupported base output pairs.

The safe default route byte is `0x5A`: Bus A input 1, Bus B input 2, Bus A/B
physical outputs, VL1 bypassed, and VL2 bypassed. VL1 follows the L1 anchor and
VL2 follows the L2 anchor selected by `route_slots`. If an anchor is not assigned
to either bus, firmware forces both its physical and virtual members bypassed.

### 10.3.2 Route-slot Index
The logical route-slot index encodes which loops are in Bus A and Bus B,
including order. It is packed across the route fields as:

```text
index = route_slots | ((route_misc & 0x0C) << 6)
```

Logical index `0` is the no-change sentinel. Indices `1..647` look up the
complete state table. Existing indices `1..235` retain their original meanings.

The arrangement table maps each valid index to an eight-digit slot string:

```text
AAAAABBB
```

- The first five digits are Bus A slots.
- The last three digits are Bus B slots.
- `0` means an empty slot.
- `1` is the reorderable L1/VL1 pair anchor, `2` is the reorderable L2/VL2
  pair anchor, and `3` to `5` are the remaining physical loop IDs.
- A loop ID may appear at most once across both buses.
- Valid states obey `0 <= a + b <= 5`, `0 <= a <= 5`, and `0 <= b <= 3`.

The complete table contains 647 arrangements. An anchor can appear at most
once, so selecting it for one bus removes the whole attached pair from the
other bus's choices. The route-slot table remains unchanged: the existing L1
and L2 positions now locate their respective paired paths.

### 10.3.3 `route_misc` Byte
| Bits | Name | Meaning |
|---:|---|---|
| 7 | L2_PHYSICAL_BYPASS | 0=physical L2 active at its anchor, 1=bypassed |
| 6 | L1_PHYSICAL_BYPASS | 0=physical L1 active at its anchor, 1=bypassed |
| 5 | LOOP7_ACTIVE | 0=Loop 7 bypassed, 1=Loop 7 active via D4/R7 ON |
| 4 | LOOP6_ACTIVE | 0=Loop 6 bypassed, 1=Loop 6 active via D4/R6 ON |
| 3..2 | ROUTE_SLOT_BANK | Bits 9..8 of the logical route-slot index |
| 1 | BUS_B_PHASE_INVERT | 0=normal, 1=invert Bus B phase |
| 0 | GLOBAL_MUTE | 0=unmuted, 1=hardware muted |

`GLOBAL_MUTE=1` should be applied before any relay movement that may click.
If `GLOBAL_MUTE=0`, firmware may temporarily mute during the route transition
and then release mute after the relay outputs settle.

### 10.3.4 Apply Semantics
- The 3 route bytes describe the desired logical state; firmware translates
  them to NCV7240/LM1972 actions.
- Logical route index `0` means "leave slot order unchanged"; control and IOV
  fields are still applied.
- Decoded route indices above `647` return `INVALID_PARAM`.
- Bits 7..6 of `route_misc` independently bypass physical L2/L1 without
  removing the corresponding route anchor.
- Unsupported `route_iov` or output combinations return
  `NOT_SUPPORTED` rather than being silently ignored.
- A broadcast `AUDIO_ROUTE_SET` is allowed only with `ACK_REQ=0`.

### 10.3.5 Paired L1/VL1 and L2/VL2 Routing

The physical and virtual members share one reorderable route anchor. For an
assigned anchor, the physical-bypass bit in `route_misc` and virtual-bypass bit
in `route_iov` select one of four effective paths:

| Effective path | Physical bypass | Virtual bypass | Return selector | Virtual-send selector |
|---|---:|---:|---|---|
| Physical only | 0 | 1 | OFF | OFF |
| Physical then virtual | 0 | 0 | ON | ON |
| Virtual only | 1 | 0 | ON | OFF |
| Both bypassed | 1 | 1 | OFF | ON |

For L1/VL1, D2/R2 chooses between the pedal return and virtual return, while
D2/R3 chooses between the bus send and the return from the pedal connected to
L1. For L2/VL2, D1/R8 is the corresponding pedal/virtual-return selector and
D1/R6 is the bus-send/pedal-return selector. The table records the NCV7240
relay command states: the virtual-send selector is OFF for the bus send and ON
for the pedal return. The pair's bypass relay is also driven as needed. In the
both-bypassed state the selector is isolated by the bypass relay; its ON state
preserves the established safe switch configuration.

An absent anchor always produces the both-bypassed effective state regardless
of stale active bits in the request. An assigned anchor may intentionally stay
in the route order while both of its members are bypassed.

## 10.6 AUDIO_ROUTE_GET_ACTIVE (0x11)
Request DATA: none

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | route_iov | Current applied input/output/virtual byte |
| 4 | route_slots | Current applied Bus A/B order code |
| 5 | route_misc | Current applied misc byte |

The V1.1 firmware reports the effective bytes from the last accepted ACP route.
It canonicalizes absent L1/L2 anchors to both-bypassed. Direct legacy ASCII
route commands can change hardware state without updating this ACP cache.

## 10.7 LED_SET (0x12)
LED updates are deliberately separate from audio routing. The Pi may send
`LED_SET` before or after `AUDIO_ROUTE_SET`, depending on whether the UI should
lead, follow, or recover independently from route changes.

Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2 | led_op | LED command, 0x00-0x0F in ACP V1 |
| 3..5 | led_rgb | Optional `R,G,B` when the opcode requires colour |

Valid request lengths:
- `LEN=3`: envelope plus `led_op`
- `LEN=6`: envelope plus `led_op` and one RGB colour packet

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | applied_led_op | Echoed opcode |

### 10.5.1 LED Opcodes
| led_op | Meaning | RGB bytes |
|---:|---|---|
| 0x0 | No LED update / no-op | Not present |
| 0x1 | Set LED 1 steady colour | Required |
| 0x2 | Set LED 2 steady colour | Required |
| 0x3 | Set LED 3 steady colour | Required |
| 0x4 | Set LED 4 steady colour | Required |
| 0x5 | Set LED 5 steady colour | Required |
| 0x6 | All-LED animation 1 | Not present |
| 0x7 | All-LED animation 2 | Not present |
| 0x8 | Reserved/utility pulse source | Optional |
| 0x9 | Pulse LED 1 | Optional, uses current colour if absent |
| 0xA | Pulse LED 2 | Optional, uses current colour if absent |
| 0xB | Pulse LED 3 | Optional, uses current colour if absent |
| 0xC | Pulse LED 4 | Optional, uses current colour if absent |
| 0xD | Pulse LED 5 | Optional, uses current colour if absent |
| 0xE | All-LED animation 3 | Not present |
| 0xF | All LEDs off / toggle LED blackout | Not present |

RGB byte order is `R, G, B`.

ACP V1 firmware support:
- `0x0`: no-op.
- `0x1..0x5`: set logical LED 1..5 steady RGB; RGB is required.
- `0x6`: existing colour-cycle animation.
- `0x7`: existing global-ramp animation.
- `0xE`: existing chaser animation.
- `0xF`: all LEDs off.
- Pulse/utility opcodes return `NOT_SUPPORTED` until their timing/source
  semantics are assigned.

## 10.8 MIXER_SET (0x20)
Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2 | flags | bit0=use Bus A, bit1=use Bus B, bit2=set mute, bit3=mute value, bit4=set attenuation |
| 3..4 | atten_cB | uint16 LE, centi-dB attenuation, valid if bit4=1 |

Valid attenuation range is `0..7800` centi-dB. If both Bus A and Bus B select
bits are clear, firmware returns `INVALID_PARAM`.

The same 3-byte DATA block may be appended to `AUDIO_ROUTE_SET` without the
`MIXER_SET` opcode, destination, sequence, or other ACP envelope bytes. This is
the preferred form when mixer levels change with a full route, because the new
levels become the existing routing fade-up targets instead of being applied as
a separate level step.

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | applied_flags | Echo of accepted flags |

## 10.9 MIXER_GET (0x21)
Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | flags | bit0=Bus A muted, bit1=Bus B muted |
| 4..5 | bus_a_atten_cB | uint16 LE |
| 6..7 | bus_b_atten_cB | uint16 LE |

## 10.10 PARAM_SET (0x22) - optional generic typed value
Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2..3 | param_id | uint16 LE |
| 4 | value_len | number of bytes in value |
| 5.. | value | raw bytes, length `value_len` |

Response DATA: none

Generic params are useful later, but should not be the first route-control path.

## 10.11 PARAM_GET (0x23)
Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2..3 | param_id | uint16 LE |

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3..4 | param_id | echoed |
| 5 | value_len | number of bytes |
| 6.. | value | raw bytes |

## 10.12 TEXT_EXEC (0x2E)
`TEXT_EXEC` preserves the existing UART command language while using ACP
framing, CRC, status, and retry behavior.

Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2.. | command_text | ASCII command without trailing CR/LF |

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | flags | bit0=stored output truncated, bit1=more output available |
| 4 | output_id | Identifier for this captured output buffer |
| 5..6 | total_len | uint16 LE bytes captured or attempted |
| 7 | chunk_len | Number of output bytes included in this response |
| 8.. | chunk | First captured output chunk |

The firmware executes one command using the same parser as the direct ASCII
shell. Output is captured into a bounded buffer and returned in chunks. If the
legacy command output is larger than the buffer, bit0 is set and later reads can
only retrieve the stored prefix.

## 10.13 TEXT_READ (0x2F)
Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2 | output_id | Output identifier returned by `TEXT_EXEC` |
| 3..4 | offset | uint16 LE byte offset into the stored output |

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | flags | bit0=stored output truncated, bit1=more output available |
| 4 | output_id | Echoed output identifier |
| 5..6 | total_len | uint16 LE bytes captured or attempted |
| 7..8 | offset | uint16 LE offset served by this response |
| 9 | chunk_len | Number of output bytes included |
| 10.. | chunk | Captured output bytes |

---

# 11) MIDI over ACP, Planned

MIDI is suitable for ACP, but should be deferred until binary routing and mixer
control are stable.

## 11.1 MIDI Port IDs
| PORT_ID | Meaning |
|---:|---|
| 0x00 | DIN MIDI |
| 0x01 | DIN2, optional |
| 0x02 | USB MIDI, future |
| 0x03 | Internal/virtual |

## 11.2 MIDI_TX_BUNDLE (0x30)
Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2 | port_id | Output port |
| 3 | flags | bit0=schedule, bits1..7 reserved |
| 4..5 | ts16_ms | uint16 LE ms tick, only if schedule=1 |
| 6 | count | Number of MIDI entries bundled |
| 7.. | entries | Repeated `dlen (1B) + bytes[dlen]` |

Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | accepted_count | Number of entries queued |

## 11.3 MIDI_RX_EVENT (0x31)
Event payload, response-envelope style with STATUS usually OK:
| Byte | Name | Notes |
|---:|---|---|
| 3 | port_id | Source port |
| 4..5 | ts16_ms | uint16 LE ms tick |
| 6 | count | Number of MIDI entries bundled |
| 7.. | entries | Repeated `dlen (1B) + bytes[dlen]` |

## 11.4 MIDI_GET_STATS (0x32)
Response DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | rx_drops | Total dropped RX messages |
| 4 | tx_drops | Total dropped TX messages |
| 5 | tx_qfill | TX queue fill, 0-255 |
| 6..7 | now_ts16 | Current ms tick |

## 11.5 MIDI_CFG (0x33)
Request DATA:
| Byte | Name | Notes |
|---:|---|---|
| 2 | events_enable | 0/1 |
| 3 | filter_mask | bit0 drop ActiveSense, bit1 drop Clock, bit2 drop SysEx |
| 4 | bundle_max | Max messages per bundle, suggest 8-16 at 460800 |

---

# 12) Event Messages

## 12.1 FOOTSW_EVENT (0x34)
Event DATA:
| Byte | Bits | Name | Notes |
|---:|---:|---|---|
| 3 | 0..2 | sw_id | Switch 1-5 |
| 3 | 3 | state | 0=released, 1=pressed |

## 12.2 FAULT_EVENT (0x35)
Event DATA:
| Byte | Name | Notes |
|---:|---|---|
| 3 | fault_code | Brownout, overtemp, watchdog, bad state, etc. |
| 4..5 | detail | Optional uint16 LE detail |

---

# 13) Implementation Scope

ACP V1.1 is implemented in the STM32Cube firmware alongside the existing ASCII
debug shell. ASCII commands remain available directly on UART and through
`TEXT_EXEC`; typed ACP commands use the same internal relay, mixer, and LED
helpers where their semantics are stable.

Implemented typed command set:
- `PING`, `GET_VERSION`, `GET_STATUS`, `GET_CAPS`
- `AUDIO_ROUTE_SET`, `AUDIO_ROUTE_GET_ACTIVE`
- `LED_SET`
- `MIXER_SET`, `MIXER_GET`
- `TEXT_EXEC`, `TEXT_READ`

Deferred:
- MIDI bundles and unsolicited ACP events.
- Generic `PARAM_SET`/`PARAM_GET` as a main control path.
- Crossfade, patch banks, queueing, and broader preset semantics.

The production transport is ACP-framed binary. Raw three-byte route packets are
not used directly on UART because they lack resync, integrity checking,
versioning, addressing, and error reporting.
