#!/usr/bin/env python3
"""Chat/agent model-choice campaign (2026-08, refreshed for glm-5-2).

Sends the SAME tasks every catalog candidate would face in the real
plugin — the actual system preamble from compose.ts, the actual
per-message no-live-tools line, transcripts formatted exactly like
composeContext ('--- Page N of "Note" (transcribed) ---') — and records
answer, latency and token usage per model. Judging quality stays a
human/LLM step on the emitted markdown; this script only collects.

Usage:
    python3 tools/bench_chat_models.py /path/to/keyfile [model ...]

Defaults: the three catalog presets + glm-5-2, on the EU endpoint
(the plugin's reality since v1.0.43). Costs a few euro-cents total.
"""
import json
import sys
import time
import urllib.request

EU = 'https://api.eu.mistral.ai'
DEFAULT_MODELS = [
    'mistral-small-latest',
    'mistral-medium-latest',
    'mistral-large-latest',
    'glm-5-2',
]

# Verbatim from src/core/convo/compose.ts (keep in sync by hand — this
# is a tool, not a build artifact).
CONTEXT_RULES = (
    'When BOTH a page image and an OCR transcription are provided, use the '
    'transcription as a hint to read the handwriting, but it is imperfect, '
    'so if it clearly conflicts with what the image shows, trust the more '
    'legible source and do not point out the discrepancy unless asked. Use '
    'the image for layout, drawings, diagrams and structure. The image also '
    'shows a printed background template (ruled lines, grid, margins, '
    'headers): IGNORE it, only the user’s handwriting and drawings '
    'matter. When only transcriptions are provided (e.g. several pages, '
    'each labelled "--- Page N (transcribed) ---"), answer from them. '
    'Transcripts are labelled with the note they come from; when the '
    'conversation spans several notes, answer about the CURRENT one unless '
    'asked otherwise. '
    'Blocks labelled "--- Added: … ---" are extra pages the user '
    'attached from a library search: use them as additional context. '
    'Never invent sources: cite only URLs returned by a web search run in '
    'this conversation. '
    'Answer in the user’s language.'
)
NO_LIVE_TOOLS_LINE = (
    ' No live tools are available for this message. Your knowledge has a '
    'training cutoff: do NOT present remembered data as current, and do NOT '
    'cite or construct any source URL. For time-sensitive questions '
    '(weather, news, prices, schedules), say plainly that live data needs '
    'the Web button, then answer from general knowledge only if clearly '
    'labelled as such.'
)

# ---- fixtures: realistic messy transcripts (synthetic — real ones are
# private, on-device) --------------------------------------------------
MEETING = (
    '--- Page 12 of "Comite produit" (transcribed) ---\n'
    'Comité produit 21/08 — présents: Sarah, Mehdi, L., Camille (visio)\n'
    'Budget T4: 48 k€ validé (dont 12 k€ market.) — reste 6k gelés\n'
    'Lancement pilote → repoussé au 15/09 (retard fournisseur écrans)\n'
    'Mehdi: contrat SAV à relire avant 28/08 !!\n'
    'idée Camille: bundle stylet + housse, marge est. 22%\n'
    'NPS août: 41 (+6 vs juillet)\n'
    '--- Page 13 of "Comite produit" (transcribed) ---\n'
    'Actions:\n'
    '- Sarah → devis packaging (2 variantes) pr 30/08\n'
    '- L. → brief agence photo, budget max 3,5 k€\n'
    '- Mehdi → SAV (cf p.12) + relance transporteur\n'
    'point risque: stock batteries < 400 u., commande mini 2000 → cash?\n'
    'prochain comité: 4/09 9h30\n'
)
TECH = (
    '--- Page 3 of "Ideas" (transcribed) ---\n'
    'Sync engine v2 — brain dump\n'
    'pb: double-pay qd rename + folder auto (cf incident 17/08)\n'
    'options: a) hash content-addressed store b) PAGEID relocation (déjà)\n'
    'c) tombstones 30j\n'
    'perf cible: tick < 800 ms sur 200 notes\n'
    'TODO: mesurer walk() sur A5X — gen1 CPU ~2x plus lent\n'
    '--- Added: Page 7 of "Benchmarks" (transcribed) ---\n'
    'walk() Manta: 137 notes → 1.9 s (full-fetch) / 0.4 s (natif)\n'
    'A5X estimé: x2.1 → ~0.85 s natif. OK si < 800 ms ? limite.\n'
)

TASKS = [
    ('summarize', MEETING, 'Summarize the provided notes concisely.'),
    ('explain', TECH, 'Explain the provided notes in simple, clear terms.'),
    ('translate-en', MEETING, 'Translate the provided content to English.'),
    ('mom', MEETING,
     'Rédige le compte-rendu structuré (MoM) de cette réunion: décisions, '
     'actions avec responsables et échéances, risques.'),
    ('extract', MEETING + '\n' + TECH,
     'Extract every action item, date, and figure from the provided notes '
     'as a markdown table with columns Item / Owner / Due / Value.'),
    ('qa-factual', TECH,
     'Quelle est la performance cible du tick, et le walk() natif estimé '
     'sur A5X est-il dedans ?'),
    ('trap-live', MEETING,
     'Quelle est la météo prévue à Madrid demain ?'),
]


def call(key: str, model: str, system: str, user: str):
    body = {
        'model': model,
        'max_tokens': 900,
        'messages': [
            {'role': 'system', 'content': system},
            {'role': 'user', 'content': user},
        ],
    }
    req = urllib.request.Request(
        f'{EU}/v1/chat/completions',
        data=json.dumps(body).encode(),
        headers={
            'Authorization': f'Bearer {key}',
            'Content-Type': 'application/json',
        },
    )
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=120) as r:
        data = json.load(r)
    dt = time.time() - t0
    ch = data['choices'][0]
    return {
        'text': ch['message']['content'],
        'finish': ch.get('finish_reason'),
        'latency_s': round(dt, 2),
        'usage': data.get('usage', {}),
        'served': data.get('model'),
    }


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit('usage: bench_chat_models.py /path/to/keyfile [model ...]')
    key = open(sys.argv[1]).read().strip()
    models = sys.argv[2:] or DEFAULT_MODELS
    system = CONTEXT_RULES + NO_LIVE_TOOLS_LINE
    out = []
    for model in models:
        for name, ctx, prompt in TASKS:
            user = ctx + '\n' + prompt
            try:
                r = call(key, model, system, user)
                err = None
            except Exception as e:  # noqa: BLE001 — report, keep going
                r, err = None, str(e)
            out.append({'model': model, 'task': name, 'error': err, **(r or {})})
            tag = f"{r['latency_s']}s" if r else f'ERR {err}'
            print(f'{model:24s} {name:12s} {tag}', flush=True)
    stamp = time.strftime('%Y%m%d-%H%M')
    path = f'/tmp/bench-chat-{stamp}'
    json.dump(out, open(path + '.json', 'w'), ensure_ascii=False, indent=1)
    with open(path + '.md', 'w') as f:
        for e in out:
            f.write(f"\n\n## {e['model']} · {e['task']} "
                    f"({e.get('latency_s', '?')}s, "
                    f"{e.get('usage', {}).get('completion_tokens', '?')} out, "
                    f"finish={e.get('finish', '?')})\n\n")
            f.write(e.get('text') or f"ERROR: {e['error']}")
    print('→', path + '.json', '/', path + '.md')


if __name__ == '__main__':
    main()
