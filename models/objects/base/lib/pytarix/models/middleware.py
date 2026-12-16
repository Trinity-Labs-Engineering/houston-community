'''middleware.py - native firmware command helpers for HoustonObject instances.'''

from __future__ import annotations

from collections.abc import Iterable
from time import sleep
from typing import TYPE_CHECKING, Any, Callable

if TYPE_CHECKING:
    from .nasa import HoustonObject

try:
    from backend.artemis_acp_runtime import (
        apply_route_bytes,
        artemis_acp,
        execute_text_commands,
        firmware_baudrate,
        firmware_retries,
        firmware_serial_port,
        mixer_set as native_mixer_set,
    )
    from backend.uart_history import append_uart_history
except Exception:  # pragma: no cover - import resilience for isolated model tests
    artemis_acp = None  # type: ignore[assignment]
    apply_route_bytes = None  # type: ignore[assignment]
    execute_text_commands = None  # type: ignore[assignment]
    native_mixer_set = None  # type: ignore[assignment]

    def firmware_serial_port(port: str | None = None) -> str:
        return str(port or "/dev/ttyAMA0")

    def firmware_baudrate(baudrate: int | None = None) -> int:
        return int(baudrate or 460800)

    def firmware_retries(retries: int | None = None) -> int:
        return int(retries or 2)

    def append_uart_history(event: str, **fields: Any) -> None:
        return None


def _clean_text(value: Any) -> str:
    '''Normalise one string-like value.'''
    return str(value or "").strip()


def normalise_firm_data(source: Any) -> list[Any] | None:
    '''Normalise firmware packet collection shape.'''
    if source is None:
        return None
    if isinstance(source, list):
        return source
    if isinstance(source, tuple):
        return list(source)
    return [source]


class Firmware:
    '''Per-object firmware helper bound to one HoustonObject instance.'''

    DEFAULT_BAUDRATE = 460800

    def __init__(self, owner: HoustonObject) -> None:
        self.owner = owner

    @staticmethod
    def coerce_byte(value: Any) -> int:
        '''Coerce one value into an unsigned byte.'''
        if isinstance(value, bool):
            parsed = int(value)
        elif isinstance(value, int):
            parsed = value
        elif isinstance(value, float) and value.is_integer():
            parsed = int(value)
        elif isinstance(value, str):
            text = value.strip().lower()
            base = 16 if text.startswith("0x") else 10
            parsed = int(text, base)
        else:
            raise ValueError(f"Cannot coerce byte from value: {value!r}")

        if parsed < 0 or parsed > 255:
            raise ValueError(f"Byte value out of range: {parsed}")
        return parsed

    @classmethod
    def hex_string_to_bytes(cls, raw: str) -> bytes | None:
        '''Attempt to parse a human-readable hex string to bytes.'''
        text = _clean_text(raw)
        if not text:
            return b""

        compact = text.replace(",", " ").replace(";", " ").replace("|", " ")
        tokens = [token for token in compact.split() if token]
        if not tokens:
            return None

        if len(tokens) == 1:
            candidate = tokens[0].lower().removeprefix("0x")
            if len(candidate) > 2 and len(candidate) % 2 == 0:
                if all(char in "0123456789abcdef" for char in candidate):
                    tokens = [candidate[index : index + 2] for index in range(0, len(candidate), 2)]

        parsed_values: list[int] = []
        for token in tokens:
            candidate = token.lower()
            if candidate.startswith("0x"):
                candidate = candidate[2:]
            if not candidate:
                return None
            if any(char not in "0123456789abcdef" for char in candidate):
                return None
            parsed_values.append(int(candidate, 16))
        try:
            return bytes(cls.coerce_byte(value) for value in parsed_values)
        except ValueError:
            return None

    @classmethod
    def _route_bytes(cls, packet: dict[str, Any]) -> bytes | None:
        if {"route_iov", "route_slots", "route_misc"}.issubset(packet):
            from models.objects.base.route_contract import encode_route_slot_fields

            slot_byte, misc_byte = encode_route_slot_fields(
                packet["route_slots"],
                packet["route_misc"],
            )
            return bytes(
                [
                    cls.coerce_byte(packet["route_iov"]),
                    slot_byte,
                    misc_byte,
                ]
            )

        route_bytes = packet.get("route_bytes")
        if isinstance(route_bytes, (bytes, bytearray, memoryview)):
            route_bytes = list(bytes(route_bytes))
        if isinstance(route_bytes, tuple):
            route_bytes = list(route_bytes)
        if isinstance(route_bytes, list) and len(route_bytes) >= 3:
            return bytes(cls.coerce_byte(value) for value in route_bytes[:3])
        return None

    @classmethod
    def packet_to_bytes(cls, packet: Any) -> bytes:
        '''Normalise one firmware packet definition to raw bytes.'''
        if isinstance(packet, (bytes, bytearray, memoryview)):
            return bytes(packet)

        if isinstance(packet, str):
            hex_bytes = cls.hex_string_to_bytes(packet)
            if hex_bytes is not None:
                return hex_bytes
            return packet.encode("utf-8")

        if isinstance(packet, dict):
            if "bytes" in packet:
                return cls.packet_to_bytes(packet["bytes"])
            if "payload" in packet:
                return cls.packet_to_bytes(packet["payload"])
            if "hex" in packet:
                return cls.packet_to_bytes(packet["hex"])

            route_bytes = cls._route_bytes(packet)
            if route_bytes is not None:
                return route_bytes

            if "route_bytes" in packet:
                raw_route_bytes = packet["route_bytes"]
                if isinstance(raw_route_bytes, (bytes, bytearray, memoryview)):
                    return bytes(raw_route_bytes)
                if isinstance(raw_route_bytes, Iterable):
                    return bytes(cls.coerce_byte(value) for value in raw_route_bytes)

            if {"cmd", "dest_id", "seq"}.issubset(packet):
                cmd = cls.coerce_byte(packet["cmd"])
                dest_id = cls.coerce_byte(packet["dest_id"])
                seq = cls.coerce_byte(packet["seq"])
                data = cls._data_bytes(packet.get("data", b""))
                payload = bytes([dest_id, seq]) + data
                if bool(packet.get("cobs", True)):
                    acp = artemis_acp() if artemis_acp is not None else None
                    if acp is None:
                        raise RuntimeError("Artemis ACP encoder is unavailable.")
                    return acp.encode_frame(cmd, payload)

                acp = artemis_acp() if artemis_acp is not None else None
                if acp is None:
                    raise RuntimeError("Artemis ACP encoder is unavailable.")
                core = bytes([cmd, len(payload)]) + payload
                crc = acp.crc16_ccitt_false(core)
                return core + bytes([crc & 0xFF, crc >> 8])

            raise ValueError(f"Unsupported packet dictionary shape: {packet!r}")

        if isinstance(packet, Iterable):
            return bytes(cls.coerce_byte(value) for value in packet)

        raise ValueError(f"Unsupported firmware packet type: {type(packet)!r}")

    def packets(self) -> list[bytes]:
        '''Build the raw packet list from the owner's `firm_data` field.'''
        entries = list(self.owner.firm_data or [])
        self._validate_raw_export(entries)
        return [self.packet_to_bytes(entry) for entry in entries]

    @staticmethod
    def _virtual_route_from_entry(entry: Any) -> Any:
        if not isinstance(entry, dict):
            return None
        payload = entry.get("data", entry)
        if not isinstance(payload, dict):
            return None
        return payload.get("virtual_route", payload.get("virtualRoute"))

    @classmethod
    def _validate_raw_export(cls, entries: list[Any]) -> None:
        if any(cls._virtual_route_from_entry(entry) is not None for entry in entries):
            raise ValueError(
                "Independent virtual routes require acknowledged native ACP commands. "
                "Use the native firmware runtime instead of raw packets or a custom writer."
            )

    @classmethod
    def _text_command_suffix(cls, entry: Any, packet: bytes, line_ending: bytes) -> bytes:
        '''Return the line ending for one packet, adding newlines to explicit text.'''
        if line_ending:
            return line_ending
        if not isinstance(entry, str):
            return b""
        if cls.hex_string_to_bytes(entry) is not None:
            return b""
        return b"" if packet.endswith(b"\n") else b"\n"

    @classmethod
    def _data_bytes(cls, source: Any) -> bytes:
        '''Normalise ACP DATA bytes from a packet dictionary.'''
        if source is None:
            return b""
        if isinstance(source, (bytes, bytearray, memoryview)):
            return bytes(source)
        if isinstance(source, str):
            parsed = cls.hex_string_to_bytes(source)
            if parsed is not None:
                return parsed
            return source.encode("utf-8")
        if isinstance(source, dict):
            route_bytes = cls._route_bytes(source)
            if route_bytes is not None:
                return route_bytes
            raise ValueError(f"Unsupported ACP DATA dictionary: {source!r}")
        if isinstance(source, Iterable):
            return bytes(cls.coerce_byte(value) for value in source)
        raise ValueError(f"Unsupported ACP DATA payload: {source!r}")

    @classmethod
    def _route_state_from_entry(cls, entry: Any) -> tuple[int, int, int] | None:
        if not isinstance(entry, dict):
            return None

        route_bytes = cls._route_bytes(entry)
        if route_bytes is not None and len(route_bytes) == 3:
            return route_bytes[0], route_bytes[1], route_bytes[2]

        if {"cmd", "dest_id", "seq"}.issubset(entry):
            opcode = cls.coerce_byte(entry["cmd"]) & 0x3F
            if opcode != 0x10:
                return None
            data = cls._data_bytes(entry.get("data", b""))
            if len(data) != 3:
                raise ValueError("AUDIO_ROUTE_SET DATA must be 3 bytes long.")
            return data[0], data[1], data[2]
        return None

    @classmethod
    def _text_command_from_entry(cls, entry: Any) -> str | None:
        if isinstance(entry, str):
            return None if cls.hex_string_to_bytes(entry) is not None else _clean_text(entry)
        if not isinstance(entry, dict) or not {"cmd", "dest_id", "seq"}.issubset(entry):
            return None
        opcode = cls.coerce_byte(entry["cmd"]) & 0x3F
        if opcode != 0x2E:
            return None
        return cls._data_bytes(entry.get("data", b"")).decode("ascii", errors="replace").strip()

    @classmethod
    def _mixer_results_from_entry(
        cls,
        entry: Any,
        *,
        source: str,
        port: str | None,
        baudrate: int,
        timeout: float,
    ) -> list[dict[str, Any]] | None:
        if not isinstance(entry, dict) or not {"cmd", "dest_id", "seq"}.issubset(entry):
            return None
        opcode = cls.coerce_byte(entry["cmd"]) & 0x3F
        if opcode != 0x20:
            return None
        data = cls._data_bytes(entry.get("data", b""))
        if native_mixer_set is None:
            raise RuntimeError("Artemis ACP mixer helper is unavailable.")

        results: list[dict[str, Any]] = []
        if len(data) == 3:
            flags = data[0]
            bus_bits = flags & 0x03
            bus = "a" if bus_bits == 0x01 else "b" if bus_bits == 0x02 else "both" if bus_bits == 0x03 else ""
            if not bus:
                raise ValueError("MIXER_SET DATA does not select a bus.")
            mute = bool(flags & 0x08) if flags & 0x04 else None
            attenuation_db = int.from_bytes(data[1:3], "little") / 100.0 if flags & 0x10 else None
            results.append(
                native_mixer_set(
                    bus,
                    mute=mute,
                    attenuation_db=attenuation_db,
                    source=source,
                    port=port,
                    baudrate=baudrate,
                    timeout=timeout,
                )
            )
            return results

        if len(data) == 5:
            flags = data[0]
            results.append(
                native_mixer_set(
                    "both",
                    mute=bool(flags & 0x01),
                    source=source,
                    port=port,
                    baudrate=baudrate,
                    timeout=timeout,
                )
            )
            if flags & 0x02:
                results.append(
                    native_mixer_set(
                        "a",
                        attenuation_db=int.from_bytes(data[1:3], "little") / 100.0,
                        source=source,
                        port=port,
                        baudrate=baudrate,
                        timeout=timeout,
                    )
                )
            if flags & 0x04:
                results.append(
                    native_mixer_set(
                        "b",
                        attenuation_db=int.from_bytes(data[3:5], "little") / 100.0,
                        source=source,
                        port=port,
                        baudrate=baudrate,
                        timeout=timeout,
                    )
                )
            return results

        raise ValueError("MIXER_SET DATA must be 3 or 5 bytes long.")

    def send(
        self,
        port: str | None = None,
        *,
        baudrate: int = DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Callable[[bytes], Any] | None = None,
    ) -> list[bytes]:
        '''Send owner `firm_data` through native ACP helpers or a custom writer.'''
        entries = list(self.owner.firm_data or [])
        if not entries:
            return []
        if writer is not None:
            self._validate_raw_export(entries)
        packets = [self.packet_to_bytes(entry) for entry in entries]

        if writer is not None:
            for entry, packet in zip(entries, packets):
                writer(packet + self._text_command_suffix(entry, packet, line_ending))
                if inter_packet_delay > 0:
                    sleep(inter_packet_delay)
            return packets

        resolved_port = firmware_serial_port(port)
        resolved_baudrate = firmware_baudrate(baudrate)
        resolved_retries = firmware_retries()
        owner_name = _clean_text(getattr(self.owner, "name", "")) or type(self.owner).__name__
        append_uart_history(
            "firmware_packets.begin",
            source=owner_name,
            port=resolved_port,
            baudrate=resolved_baudrate,
            timeout=float(timeout),
            retries=resolved_retries,
            packetCount=len(packets),
        )

        try:
            for index, entry in enumerate(entries, start=1):
                route_state = self._route_state_from_entry(entry)
                if route_state is not None:
                    if apply_route_bytes is None:
                        raise RuntimeError("Artemis ACP route helper is unavailable.")
                    virtual_route = self._virtual_route_from_entry(entry)
                    route_payload = entry.get("data", entry)
                    physical_order = route_payload.get("physical_order", route_payload.get("physicalOrder"))
                    result = apply_route_bytes(
                        route_state[0],
                        route_state[1],
                        route_state[2],
                        source=owner_name,
                        port=resolved_port,
                        baudrate=resolved_baudrate,
                        timeout=timeout,
                        **({"virtual_route": virtual_route} if virtual_route is not None else {}),
                        **({"physical_order": physical_order} if physical_order is not None else {}),
                    )
                    append_uart_history("firmware_packets.write", source=owner_name, index=index, operation="route_set", result=result)
                else:
                    mixer_results = self._mixer_results_from_entry(
                        entry,
                        source=owner_name,
                        port=resolved_port,
                        baudrate=resolved_baudrate,
                        timeout=timeout,
                    )
                    if mixer_results is not None:
                        append_uart_history("firmware_packets.write", source=owner_name, index=index, operation="mixer_set", result=mixer_results)
                    else:
                        text_command = self._text_command_from_entry(entry)
                        if text_command:
                            if execute_text_commands is None:
                                raise RuntimeError("Artemis ACP text helper is unavailable.")
                            result = execute_text_commands(
                                [text_command],
                                source=owner_name,
                                port=resolved_port,
                                baudrate=resolved_baudrate,
                                timeout=timeout,
                            )
                            append_uart_history("firmware_packets.write", source=owner_name, index=index, operation="text_exec", result=result)
                        else:
                            raise ValueError(f"Unsupported native firmware entry: {entry!r}")
                if inter_packet_delay > 0:
                    sleep(inter_packet_delay)
        except Exception as exc:
            append_uart_history(
                "firmware_packets.error",
                source=owner_name,
                port=resolved_port,
                baudrate=resolved_baudrate,
                error=str(exc),
            )
            raise

        append_uart_history(
            "firmware_packets.success",
            source=owner_name,
            port=resolved_port,
            baudrate=resolved_baudrate,
            packetCount=len(packets),
        )
        return packets
