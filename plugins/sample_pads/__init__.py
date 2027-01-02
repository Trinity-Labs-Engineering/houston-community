"""Houston's on-demand sequencer8 sample instrument."""
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from plugins.recorder8.bridge import Recorder8Bridge

# Groovebox and Houston are sibling checkouts in both the bundle and developer tree.
sys.path.append(str(Path(__file__).resolve().parents[3]))
from groovebox.data_paths import AssetPaths, data_root, prepare_data_root
from groovebox.backend.osc import PluginBridge


DEFAULT_PAD_VOLUME = 25


def _child(root, filename):
    if not isinstance(filename, str) or not filename or Path(filename).name != filename:
        raise ValueError("Choose a file from the Groovebox library.")
    path = root / filename
    if root.is_symlink() or path.is_symlink():
        raise ValueError("Linked library files are not allowed.")
    path = path.resolve()
    if path.parent != root.resolve() or not path.is_file():
        raise ValueError(f"Missing Groovebox file: {filename}")
    return path


class SamplePads:
    def __init__(self, runtime, graph, post_outputs, *, prepare_route=None, release_route=None, read_route=None):
        self.runtime = runtime
        self.graph = graph
        self.read_route = read_route or (lambda: (graph.connection_map(), post_outputs()))
        self.prepare_route = prepare_route
        self.release_route = release_route
        self.root = data_root().expanduser().resolve()
        self.library_ready = False
        self.port = int(os.getenv("HOUSTON_SAMPLE_PADS_OSC_PORT", "17819"))
        self.osc = PluginBridge(sequencer_port=self.port)
        self.process = None
        self._binary = None
        self.pid_file = runtime / "sequencer8.pid"
        self.selected = ""
        self.lanes = []
        self.lock = threading.RLock()

    def _command(self, name, *args):
        self.osc.command("sequencer", name, args)

    def _start(self):
        if self.process and self.process.poll() is None:
            return
        self.selected = ""
        self.lanes = []
        if "sequencer8:out_1" in self.graph.list_ports():
            raise RuntimeError("Sequencer8 is already in use by another application.")
        binary = shutil.which(os.getenv("HOUSTON_SEQUENCER8_BINARY", "sequencer8"))
        if not binary:
            raise RuntimeError("Sequencer8 is missing from the device.")
        self._binary = binary
        self.runtime.mkdir(parents=True, exist_ok=True)
        with (self.runtime / "sequencer8.log").open("ab") as log:
            self.process = subprocess.Popen(
                ["xvfb-run", "-a", binary], start_new_session=True, stdout=log, stderr=log,
                env={**os.environ, "HOME": str(self.runtime), "XDG_CONFIG_HOME": str(self.runtime / ".config"),
                     "JACK_NO_START_SERVER": "1", "GROOVEBOX_SEQUENCER8_OSC_PORT": str(self.port)},
            )
        # The shell handoff can run without a live RPC owner. Record the start
        # time as well as the isolated process group so PID reuse is harmless.
        try:
            stat = Path(f"/proc/{self.process.pid}/stat").read_text()
            start_time = stat.rsplit(") ", 1)[1].split()[19]
            temporary = self.pid_file.with_suffix(".tmp")
            temporary.write_text(f"{self.process.pid} {start_time}\n")
            temporary.replace(self.pid_file)
        except OSError:
            self.shutdown_service()
            raise
        end = time.monotonic() + 8
        while time.monotonic() < end and self.process.poll() is None:
            if "sequencer8:out_2" in self.graph.list_ports():
                return
            time.sleep(0.06)
        self.shutdown_service()
        raise RuntimeError("Sequencer8 did not publish its stereo outputs.")

    def route(self):
        # Follow the actual virtual-return connections after master/preset routing.
        # The recorder gets an independent stereo tap in both Pre FX and Post FX.
        peers, outputs = self.read_route()
        for channel in range(2):
            source = f"sequencer8:out_{channel + 1}"
            if source not in peers:
                continue
            output = outputs[min(channel, len(outputs) - 1)] if outputs else None
            playback = {p for p in peers.get(output, []) if p.startswith("system:playback_")}
            if not playback:
                playback = {f"system:playback_{channel + 1}"}
            target = f"recorder8:in_{channel + 1}"
            desired = playback | ({target} if target in peers else set())
            for p in set(peers[source]) - desired:
                if p.startswith(("system:playback_", "recorder8:in_")):
                    self.graph.disconnect_if_needed(source, p)
            for p in desired - set(peers[source]):
                self.graph.connect_if_needed(source, p)

    def _kit(self, kit):
        if kit:
            path = _child(self.root / "kits", kit)
            doc = json.loads(path.read_text())
        else:
            path = None
            doc = {"type": "Kit", "name": "My Kit", "midiIndex": 0, "samples": [
                {"slot": i, "label": "Empty", "path": "", "note": 36 + i} for i in range(8)
            ]}
        if doc.get("type") != "Kit" or not isinstance(doc.get("samples"), list):
            raise ValueError("Choose a Groovebox kit.")
        rows = AssetPaths(self.root).convert(doc, portable=False)["samples"]
        slots = {row.get("slot", index): row for index, row in enumerate(rows)}
        lanes = []
        for index in range(8):
            row = slots.get(index, {})
            ref = row.get("path", "")
            sample = Path(ref) if ref else None
            if sample and (sample.parent != self.root / "samples" or sample.parent.is_symlink()
                           or sample.is_symlink() or not sample.is_file()):
                lanes.append({"label": f"Missing · {sample.name}", "sample": "",
                              "missing": sample.name, "note": int(row.get("note", 36 + index))})
                continue
            lanes.append({"label": str(row.get("label") or (sample.stem if sample else "Empty")),
                          "sample": sample.name if sample else "", "note": int(row.get("note", 36 + index))})
        return path, doc, lanes

    def _load(self, kit):
        _, _, lanes = self._kit(kit)
        for i, lane in enumerate(lanes):
            if self.selected == kit and self.lanes and self.lanes[i] == lane:
                continue
            if lane["sample"]:
                self._command("sample_load", i, str(self.root / "samples" / lane["sample"]))
            else:
                self._command("sample_clear", i)
            # Dedicated per-pad note mapping also supports kits with duplicate MIDI notes.
            self._command("sample_note", i, 36 + i)
        self.selected, self.lanes = kit, lanes

    def action(self, action, params):
        with self.lock:
            if action == "stop":
                self.shutdown_service()
                return {}
            if action == "hit":
                index = params.get("pad")
                if not self.lanes or (self.selected and (not self.process or self.process.poll() is not None)):
                    raise RuntimeError("Sample Pads are not ready.")
                if not isinstance(index, int) or not 0 <= index < 8:
                    raise ValueError("Choose a pad from 1 to 8.")
                volume = params.get("volume", DEFAULT_PAD_VOLUME)
                if type(volume) is not int or not 0 <= volume <= 100:
                    raise ValueError("Pad volume must be a percentage from 0 to 100.")
                if self.lanes[index]["sample"] and volume:
                    self._command("note_on", 36 + index, round(volume * 127 / 100))
                return {}
            if action not in ("prepare", "assign"):
                raise ValueError("Unknown Sample Pads action.")
            if not self.library_ready:
                prepare_data_root(self.root)
                self.library_ready = True
            if (self.root / "samples").is_symlink() or (self.root / "kits").is_symlink():
                raise ValueError("Linked library folders are not allowed.")
            kits = []
            for path in sorted((self.root / "kits").glob("*.json")):
                try:
                    doc = json.loads(_child(self.root / "kits", path.name).read_text())
                    if doc.get("type") == "Kit" and isinstance(doc.get("samples"), list):
                        kits.append({"value": path.name, "label": doc.get("name", path.stem)})
                except (OSError, ValueError, AttributeError):
                    continue
            # A legacy slot has no key. An explicit empty key means a new kit.
            choices = [item["value"] for item in kits]
            kit = params.get("kit", "808.json" if "808.json" in choices
                             else choices[0] if len(choices) == 1 else "")
            unresolved = "kit" not in params and bool(choices) and not kit
            if not isinstance(kit, str) or (action == "assign" and unresolved):
                raise ValueError("Choose a kit first.")
            if action == "assign":
                path, doc, _ = self._kit(kit)
                index = params.get("pad")
                if not isinstance(index, int) or not 0 <= index < 8:
                    raise ValueError("Choose a pad from 1 to 8.")
                sample = _child(self.root / "samples", params.get("sample")) if params.get("sample") else None
                rows = doc["samples"]
                row = next((item for i, item in enumerate(rows) if item.get("slot", i) == index), None)
                if row is None:
                    row = {"slot": index, "note": 36 + index}
                    rows.append(row)
                row.update(path=f"samples/{sample.name}" if sample else "", label=sample.stem if sample else "Empty")
                doc["updatedAt"] = datetime.now(timezone.utc).isoformat()
                folder = self.root / "kits"
                if folder.is_symlink():
                    raise ValueError("Linked kit folders are not allowed.")
                if path is None:
                    doc["createdAt"] = doc["updatedAt"]
                with tempfile.NamedTemporaryFile("w", dir=folder, delete=False) as out:
                    temporary = Path(out.name)
                    try:
                        json.dump(doc, out, indent=2)
                        out.write("\n")
                        out.flush()
                        if path:
                            temporary.chmod(path.stat().st_mode & 0o777)
                        os.fsync(out.fileno())
                        if path:
                            temporary.replace(path)
                        else:
                            # Never overwrite an unreadable or concurrently created user kit.
                            kit = "my-kit.json"
                            suffix = 1
                            while True:
                                try:
                                    os.link(temporary, folder / kit)
                                    break
                                except FileExistsError:
                                    suffix += 1
                                    kit = f"my-kit-{suffix}.json"
                            kits.append({"value": kit, "label": doc["name"]})
                    finally:
                        temporary.unlink(missing_ok=True)
                directory = os.open(folder, os.O_DIRECTORY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            samples = sorted(p.name for p in (self.root / "samples").iterdir()
                             if not p.is_symlink() and p.is_file()
                             and p.suffix.lower() in {".wav", ".aif", ".aiff", ".flac", ".mp3", ".ogg"})
            if not kit:
                if self.process:
                    self.shutdown_service()
                self.selected = ""
                self.lanes = self._kit("")[2]
                return {"kit": "", "kits": kits, "needsKitChoice": unresolved,
                        "samples": samples, "pads": self.lanes}
            self._start()
            try:
                self._load(kit)
                if self.prepare_route:
                    self.prepare_route()
                self.route()
            except Exception:
                self.shutdown_service()
                raise
            return {"kit": kit, "kits": kits, "samples": samples, "pads": self.lanes}

    def _request_player_exit(self):
        # The JUCE Linux message loop treats SIGINT as a quit request. Keep
        # Xvfb alive until the standalone player has unregistered from JACK.
        if not self._binary or self.process.poll() is not None:
            return
        parent = self.process.pid
        try:
            children = Path(f"/proc/{parent}/task/{parent}/children").read_text().split()
            for child in map(int, children):
                try:
                    fd = os.pidfd_open(child)
                    try:
                        if (os.getpgid(child) != parent or
                                not Path(f"/proc/{child}/exe").samefile(self._binary)):
                            continue
                        signal.pidfd_send_signal(fd, signal.SIGINT)
                    finally:
                        os.close(fd)
                except OSError:
                    continue
                self.process.wait(timeout=0.5)
                return
        except (AttributeError, OSError, subprocess.TimeoutExpired):
            # Retain the bounded group cleanup for an unresponsive player.
            pass

    def shutdown_service(self):
        with self.lock:
            if self.process:
                self._request_player_exit()
                Recorder8Bridge._terminate_process(self.process)
                self.pid_file.unlink(missing_ok=True)
            self.process = None
            self.selected = ""
            self.lanes = []
            if self.release_route:
                self.release_route()
