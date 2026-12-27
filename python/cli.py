"""CLI bridge invoked by Node.js server for MIR extraction, arrangement, and LilyPond PDF rendering."""

from __future__ import annotations
import argparse
import base64
import json
import os
import sys
import tempfile

# Ensure local python/ modules resolve cleanly regardless of cwd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from arranger import arrange_lead_sheet, list_builtin_styles
from engraver import compile_lilypond_pdf, generate_lilypond, generate_musicxml
from mir_extractor import (
    download_audio_from_url,
    extract_lead_sheet_from_audio,
    get_demo_lead_sheets,
)


def cmd_styles(_args: argparse.Namespace) -> None:
    print(json.dumps({"styles": list_builtin_styles(), "demos": get_demo_lead_sheets()}))


def cmd_extract(args: argparse.Namespace) -> None:
    payload = json.loads(sys.stdin.read())
    source_type = payload.get("sourceType", "upload")
    title = payload.get("title") or "Untitled Piece"
    artist = payload.get("artist") or "Unknown Artist"

    with tempfile.TemporaryDirectory(prefix="opus_ingest_") as td:
        if source_type in ("youtube", "spotify"):
            url = payload.get("sourceUrl", "")
            audio_path, dl_title, dl_artist = download_audio_from_url(url, source_type, td)
            if not payload.get("title"):
                title = dl_title
            if not payload.get("artist"):
                artist = dl_artist
        else:
            audio_path = payload.get("audioPath", "")
            if not audio_path or not os.path.exists(audio_path):
                raise FileNotFoundError("Uploaded audio file not found.")

        lead_sheet = extract_lead_sheet_from_audio(
            audio_path=audio_path,
            title=title,
            artist=artist,
            max_bars=int(payload.get("maxBars", 48)),
        )

    style_id = payload.get("styleId", "ghibli")
    henle_grade = int(payload.get("henleGrade", 6))
    max_hand_span = int(payload.get("maxHandSpan", 14))
    pedal_markings = payload.get("pedalMarkings", True)
    custom_style = payload.get("customStyle")

    arrangement = arrange_lead_sheet(
        lead_sheet=lead_sheet,
        style_id=style_id,
        henle_grade=henle_grade,
        max_hand_span=max_hand_span,
        pedal_markings=pedal_markings,
        custom_style=custom_style,
    )
    ly_source = generate_lilypond(arrangement)
    music_xml = generate_musicxml(arrangement)

    print(json.dumps({
        "leadSheet": lead_sheet,
        "arrangement": arrangement,
        "lilypondSource": ly_source,
        "musicXml": music_xml,
    }))


def cmd_arrange(args: argparse.Namespace) -> None:
    payload = json.loads(sys.stdin.read())
    lead_sheet = payload["leadSheet"]
    style_id = payload.get("styleId", "ghibli")
    henle_grade = int(payload.get("henleGrade", 6))
    max_hand_span = int(payload.get("maxHandSpan", 14))
    pedal_markings = payload.get("pedalMarkings", True)
    custom_style = payload.get("customStyle")

    arrangement = arrange_lead_sheet(
        lead_sheet=lead_sheet,
        style_id=style_id,
        henle_grade=henle_grade,
        max_hand_span=max_hand_span,
        pedal_markings=pedal_markings,
        custom_style=custom_style,
    )
    ly_source = generate_lilypond(arrangement)
    music_xml = generate_musicxml(arrangement)

    print(json.dumps({
        "arrangement": arrangement,
        "lilypondSource": ly_source,
        "musicXml": music_xml,
    }))


def cmd_engrave_pdf(args: argparse.Namespace) -> None:
    payload = json.loads(sys.stdin.read())
    ly_source = payload.get("lilypondSource", "")
    if not ly_source.strip():
        raise ValueError("Missing lilypondSource")
    pdf_bytes = compile_lilypond_pdf(ly_source)
    if args.out:
        with open(args.out, "wb") as f:
            f.write(pdf_bytes)
        print(json.dumps({"ok": True, "bytes": len(pdf_bytes)}))
    else:
        print(json.dumps({"ok": True, "pdfBase64": base64.b64encode(pdf_bytes).decode("ascii")}))


def main() -> None:
    parser = argparse.ArgumentParser(description="Opus Piano Studio Python MIR & Engraving CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("styles")
    sub.add_parser("extract")
    sub.add_parser("arrange")
    p_pdf = sub.add_parser("engrave-pdf")
    p_pdf.add_argument("--out", default="")

    args = parser.parse_args()
    try:
        if args.cmd == "styles":
            cmd_styles(args)
        elif args.cmd == "extract":
            cmd_extract(args)
        elif args.cmd == "arrange":
            cmd_arrange(args)
        elif args.cmd == "engrave-pdf":
            cmd_engrave_pdf(args)
    except Exception as exc:
        sys.stderr.write(f"ERROR: {exc}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
