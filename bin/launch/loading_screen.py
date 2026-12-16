#!/usr/bin/env python3
"""Small external Houston loading screen."""

from __future__ import annotations

import argparse
import json
import os
import signal
import sys
from pathlib import Path


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Houston loading screen")
    parser.add_argument("--status-file", default=os.getenv("HOUSTON_LOADING_SCREEN_STATUS_FILE", ""))
    parser.add_argument("--logo", default="")
    parser.add_argument("--title", default="Houston")
    parser.add_argument("--message", default="Starting audio")
    return parser.parse_args(argv)


def resolve_logo_path(raw_logo: str) -> Path | None:
    if raw_logo.strip():
        candidate = Path(raw_logo).expanduser().resolve()
        return candidate if candidate.exists() else None
    repo_root = Path(__file__).resolve().parents[2]
    for candidate in (
        repo_root / "ui" / "src" / "assets" / "logomark-white.png",
        repo_root / "conv" / "web_runtime" / "dist" / "logomark-white.png",
    ):
        if candidate.exists():
            return candidate.resolve()
    return None


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        import tkinter as tk
        from tkinter import ttk
    except Exception as exc:
        print(f"Loading screen unavailable: {exc}", file=sys.stderr)
        return 2

    status_file = Path(args.status_file).expanduser().resolve() if args.status_file else None
    root = tk.Tk()
    root.configure(background="#050505")
    root.title(args.title)
    root.attributes("-fullscreen", True)
    root.attributes("-topmost", True)
    root.config(cursor="none")

    def _quit(_signum: int, _frame: object | None) -> None:
        try:
            root.destroy()
        except Exception:
            pass

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _quit)
        except Exception:
            pass

    container = tk.Frame(root, background="#050505")
    container.place(relx=0.5, rely=0.47, anchor="center")

    logo_ref: tk.PhotoImage | None = None
    logo_path = resolve_logo_path(args.logo)
    if logo_path is not None:
        try:
            logo_ref = tk.PhotoImage(file=str(logo_path))
            logo_label = tk.Label(container, image=logo_ref, background="#050505")
            logo_label.pack(pady=(0, 34))
        except Exception:
            logo_ref = None

    title_var = tk.StringVar(value=args.title)
    message_var = tk.StringVar(value=args.message)
    detail_var = tk.StringVar(value="")
    progress_var = tk.DoubleVar(value=0.0)

    tk.Label(
        container,
        textvariable=title_var,
        background="#050505",
        foreground="#ffffff",
        font=("Inter", 34, "bold"),
    ).pack()
    tk.Label(
        container,
        textvariable=message_var,
        background="#050505",
        foreground="#e5e7eb",
        font=("Inter", 18),
    ).pack(pady=(16, 6))
    tk.Label(
        container,
        textvariable=detail_var,
        background="#050505",
        foreground="#9ca3af",
        font=("Inter", 12),
        wraplength=680,
        justify="center",
    ).pack()

    style = ttk.Style(root)
    try:
        style.theme_use("clam")
    except Exception:
        pass
    style.configure(
        "Houston.Horizontal.TProgressbar",
        troughcolor="#171717",
        background="#f97316",
        bordercolor="#171717",
        lightcolor="#f97316",
        darkcolor="#f97316",
    )
    progress = ttk.Progressbar(
        root,
        orient="horizontal",
        mode="determinate",
        variable=progress_var,
        maximum=1.0,
        style="Houston.Horizontal.TProgressbar",
    )
    progress.place(relx=0, rely=1.0, relwidth=1.0, height=10, anchor="sw")

    last_mtime_ns: int | None = None

    def reload_status() -> None:
        nonlocal last_mtime_ns
        if status_file is not None and status_file.exists():
            try:
                stat = status_file.stat()
                if stat.st_mtime_ns != last_mtime_ns:
                    payload = json.loads(status_file.read_text(encoding="utf-8"))
                    last_mtime_ns = stat.st_mtime_ns
                    if isinstance(payload, dict):
                        title_var.set(str(payload.get("title") or args.title))
                        message_var.set(str(payload.get("message") or args.message))
                        detail_var.set(str(payload.get("detail") or ""))
                        try:
                            progress_var.set(max(0.0, min(1.0, float(payload.get("progress", 0.0)))))
                        except (TypeError, ValueError):
                            pass
            except Exception:
                pass
        try:
            root.after(150, reload_status)
        except Exception:
            pass

    reload_status()
    root.mainloop()
    _ = logo_ref
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

