"""Shared colour normalisation for persisted Houston objects."""

from __future__ import annotations

from re import IGNORECASE, search
from typing import Any


# Legacy UI documents stored Tailwind gradient tokens instead of colours.  The
# first stop was the effective identity colour throughout Houston, so schema
# migrations collapse a gradient to that stop.
TAILWIND_COLOR_HEX: dict[str, str] = {
    "black": "#000000",
    "white": "#FFFFFF",
    "gray-500": "#6B7280",
    "gray-600": "#4B5563",
    "gray-700": "#374151",
    "gray-800": "#1F2937",
    "gray-900": "#111827",
    "slate-500": "#64748B",
    "slate-600": "#475569",
    "slate-700": "#334155",
    "slate-800": "#1E293B",
    "zinc-500": "#71717A",
    "zinc-600": "#52525B",
    "zinc-700": "#3F3F46",
    "zinc-800": "#27272A",
    "zinc-900": "#18181B",
    "zinc-950": "#09090B",
    "neutral-500": "#737373",
    "neutral-700": "#404040",
    "neutral-950": "#0A0A0A",
    "stone-500": "#78716C",
    "stone-700": "#44403C",
    "red-500": "#EF4444",
    "red-600": "#DC2626",
    "red-700": "#B91C1C",
    "red-800": "#991B1B",
    "rose-500": "#F43F5E",
    "rose-600": "#E11D48",
    "rose-700": "#BE123C",
    "rose-800": "#9F1239",
    "orange-500": "#F97316",
    "orange-600": "#EA580C",
    "orange-700": "#C2410C",
    "amber-500": "#F59E0B",
    "amber-600": "#D97706",
    "amber-700": "#B45309",
    "yellow-500": "#EAB308",
    "yellow-600": "#CA8A04",
    "yellow-700": "#A16207",
    "lime-600": "#65A30D",
    "lime-700": "#4D7C0F",
    "green-500": "#22C55E",
    "green-600": "#16A34A",
    "green-700": "#15803D",
    "green-800": "#166534",
    "emerald-500": "#10B981",
    "emerald-600": "#059669",
    "emerald-700": "#047857",
    "teal-500": "#14B8A6",
    "teal-600": "#0D9488",
    "teal-700": "#0F766E",
    "cyan-400": "#22D3EE",
    "cyan-500": "#06B6D4",
    "cyan-600": "#0891B2",
    "cyan-700": "#0E7490",
    "sky-500": "#0EA5E9",
    "sky-600": "#0284C7",
    "sky-700": "#0369A1",
    "blue-500": "#3B82F6",
    "blue-600": "#2563EB",
    "blue-700": "#1D4ED8",
    "blue-800": "#1E40AF",
    "indigo-500": "#6366F1",
    "indigo-600": "#4F46E5",
    "indigo-700": "#4338CA",
    "indigo-800": "#3730A3",
    "violet-500": "#8B5CF6",
    "violet-600": "#7C3AED",
    "violet-700": "#6D28D9",
    "purple-500": "#A855F7",
    "purple-600": "#9333EA",
    "purple-700": "#7E22CE",
    "purple-800": "#6B21A8",
    "fuchsia-500": "#D946EF",
    "fuchsia-600": "#C026D3",
    "fuchsia-700": "#A21CAF",
    "pink-500": "#EC4899",
    "pink-600": "#DB2777",
    "pink-700": "#BE185D",
}

HEX_PATTERN = r"#[0-9a-f]{6}"
SHORT_HEX_PATTERN = r"#[0-9a-f]{3}"
TAILWIND_FROM_PATTERN = r"(?:^|\s)from-([a-z]+-\d{3}|black|white)(?:\s|$)"
TAILWIND_BRACKET_PATTERN = rf"(?:^|\s)from-\[({HEX_PATTERN})\](?:\s|$)"


def normalise_hex_color(value: Any, fallback: str = "#52525B") -> str:
    """Return one canonical upper-case ``#RRGGBB`` colour.

    Current hex values pass through. Legacy Tailwind gradients are migrated to
    their first colour stop. Unknown values fall back deterministically.
    """

    text = str(value or "").strip()
    direct = search(rf"^{HEX_PATTERN}$", text, IGNORECASE)
    if direct:
        return direct.group(0).upper()

    short = search(rf"^{SHORT_HEX_PATTERN}$", text, IGNORECASE)
    if short:
        digits = short.group(0)[1:]
        return f"#{''.join(character * 2 for character in digits)}".upper()

    bracket = search(TAILWIND_BRACKET_PATTERN, text, IGNORECASE)
    if bracket:
        return bracket.group(1).upper()

    legacy = search(TAILWIND_FROM_PATTERN, text, IGNORECASE)
    if legacy:
        resolved = TAILWIND_COLOR_HEX.get(legacy.group(1).lower())
        if resolved:
            return resolved

    fallback_text = str(fallback or "").strip()
    if fallback_text != text:
        return normalise_hex_color(fallback_text, "#52525B")
    return "#52525B"


def normalise_preset_color(value: Any, fallback: str = "#52525B") -> str:
    """Upgrade the retired preset default on load, including older imports."""
    color = normalise_hex_color(value, fallback)
    return "#FF00FF" if color == "#826AED" else color
