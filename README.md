# 🔍 Hallucination Hunter

**Automated fact-checking and attribution for LLM outputs.**

Paste any AI-generated text, point it at your source documents, and Hallucination Hunter highlights every claim as **Supported**, **Contradicted**, or **Unverifiable** — with the exact evidence, a confidence score, suggested corrections, and an overall **trust score**. Click any claim to auto-scroll the source document to the paragraph it was checked against (split-screen).

Runs **fully local — no API keys, no paid services**:

- **Retrieval (RAG):** `sentence-transformers` embeddings + FAISS nearest-neighbour search.
- **Verification (NLI):** a local cross-encoder NLI model (`cross-encoder/nli-deberta-v3-xsmall`) classifies each claim vs. its evidence as **entailment / contradiction / neutral** → **Supported / Contradicted / Unverifiable**. This catches subtle, non-numeric errors (e.g. "Type A" → "Type B").
- **Automatic fallback:** if the NLI model can't be downloaded/loaded, it falls back to an offline heuristic (number, context, and token-overlap matching) so it still runs.

> Override the NLI model with the `NLI_MODEL` env var (e.g. `cross-encoder/nli-deberta-v3-base` for higher accuracy). Still no API key.

---

## How it works

```mermaid
flowchart LR
    A[Source documents<br/>PDF / TXT] -->|chunk + embed| B[(FAISS index)]
    C[LLM output text] --> D[Claim extraction]
    D -->|each claim| E[Retrieve top-5<br/>evidence chunks]
    B --> E
    E --> F[Local NLI cross-encoder<br/>entail / contradict / neutral]
    F --> G[Corrections +<br/>Trust score]
    G --> H[Split-screen annotated UI<br/>click claim -> scroll source]
```

The `/verify` pipeline stages:

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as FastAPI
    UI->>API: POST /upload-documents (or /load-demo)
    API-->>UI: chunks indexed in FAISS
    UI->>API: POST /verify { llm_output }
    API->>API: 1. Extract atomic claims
    API->>API: 2. Retrieve evidence (FAISS)
    API->>API: 3. Verify each claim (local NLI model)
    API->>API: 4. Generate corrections
    API->>API: 5. Compute trust score
    API-->>UI: trust_score + per-claim verdicts + annotated HTML
```

---

## Quick start

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Run the server (serves API + frontend on http://localhost:9000)
python backend/main.py

# 3. Open http://localhost:9000 and click "Demo" — or upload your own PDF/TXT
```

> First run downloads two local models — `all-MiniLM-L6-v2` embeddings (~90 MB) and the NLI cross-encoder (~70 MB). After that it runs offline.

---

## API

| Method | Endpoint             | Purpose                                              |
|--------|----------------------|------------------------------------------------------|
| `GET`  | `/health`            | Liveness probe                                       |
| `GET`  | `/load-demo`         | Index the built-in demo source document              |
| `GET`  | `/source-chunks`     | Return indexed source paragraphs (powers the split-screen viewer) |
| `POST` | `/upload-documents`  | Ingest & index one or more PDF/TXT files             |
| `POST` | `/verify`            | Fact-check `{ "llm_output": "..." }`, returns verdicts + trust score |

---

## Project structure

```
backend/         FastAPI app + local verification pipeline
  main.py             API routes, annotated-HTML builder
  ingestion.py        PDF/TXT parsing, chunking, embeddings, FAISS index
  claim_extractor.py  Sentence/heuristic claim splitting
  retrieval.py        FAISS nearest-neighbour search
  verifier.py         Local NLI cross-encoder scoring (+ heuristic fallback)
  corrector.py        Correction suggestions for contradicted claims
  scorer.py           Trust-score calculation
  models.py           Pydantic request/response schemas
frontend/        Single-page UI (HTML/CSS/vanilla JS) served by FastAPI
demo/            Sample source document + planted-hallucination LLM outputs
requirements.txt
```

---

## Trust score

```
base    = (supported / total) * 100
penalty = contradicted * 10 + unverifiable * 2
score   = clamp(base - penalty, 0, 100)
```

A high score means most claims are backed by the source documents. Contradictions are penalized heavily because they represent confident-but-wrong hallucinations.
