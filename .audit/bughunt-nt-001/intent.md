# Caption sidecars are read without the inside() containment check, so a

## Night conductor remediation

I read scripts/record_tape.py in full. I did not open the other scripts or the web code. I found two problems, both in the saved-scan path of record(). I did not run anything.

### Finding
```json
{
  "category": "security/path-traversal",
  "file": "scripts/record_tape.py",
  "line": 401,
  "symbol": "record / read_caption",
  "severity": "MEDIUM",
  "title": "Caption sidecars are read without the inside() containment check, so a crafted rel_path can pull files from outside --images into the tape",
  "call_path": [
    "main",
    "record",
    "read_caption"
  ],
  "missing_evidence": "inside() (line 335) is applied only to image bytes (line 382, saved mode). record() calls read_caption(images_dir, rel) at line 401 with the raw rel_path from the saved scan JSON. read_caption (lines 152-161) then reads images/rel with its suffix swapped to .txt or .xmp, up to 64 KB, with no containment check. A rel_path such as '../../x/notes.jpg' therefore reads ../../x/notes.txt into captions.json. In saved mode the later fetch fails and the tape is aborted, so this mostly matters for live mode with --images. In live mode the curator supplies rel_path and fetch goes through the curator, so \u2026"
}
```

### Agent work pack
- id: `pack-argus-cull-6470271b56` (look it up in the audit API's pack list)

Draft PR — do not auto-merge.

