"""
FastAPI main application for Hallucination Hunter.

Exposes three endpoints:
  POST /upload-documents  — ingest source documents into the FAISS index
  POST /verify            — run the full fact-checking pipeline
  GET  /health            — liveness check

Serves the frontend static files from the ../frontend directory.
"""

import logging
import os
import sys
from typing import List

# Project root (one level above backend/) — used to locate demo files.
_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger(__name__)

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

# Local imports
from claim_extractor import extract_claims
from corrector import correct_contradicted_claims
from ingestion import ingest_files, get_index_and_chunks
from models import SummaryStats, UploadResponse, VerificationResult, VerifiedClaim, VerifyRequest
from retrieval import retrieve_for_claims
from scorer import calculate_trust_score
from verifier import verify_claims


app = FastAPI(
    title="Hallucination Hunter API",
    description="Automated fact-checking and attribution for LLM outputs",
    version="1.0.0",
)

# ---------------------------------------------------------------------------
# CORS — allow all origins during development
# ---------------------------------------------------------------------------
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Helper: build annotated HTML
# ---------------------------------------------------------------------------

VERDICT_CLASS = {
    "SUPPORTED": "supported",
    "CONTRADICTED": "contradicted",
    "UNVERIFIABLE": "unverifiable",
}


def build_annotated_html(llm_output: str, verified_claims: List[VerifiedClaim]) -> str:
    """
    Reconstruct the original LLM output with each matched sentence wrapped
    in a <span> coloured by its verdict.

    Strategy: for each verified claim, find its text in the original output and
    replace it with a highlighted span. Falls back to wrapping the full output
    if the claim text is not found verbatim.

    Args:
        llm_output: The original LLM-generated paragraph.
        verified_claims: List of verified claim objects.

    Returns:
        HTML string with colour-coded <span> elements.
    """
    import html as html_module

    annotated = html_module.escape(llm_output)

    for claim in verified_claims:
        css_class = VERDICT_CLASS.get(claim.verdict, "unverifiable")
        escaped_claim = html_module.escape(claim.text)
        span = (
            f'<span class="{css_class}" '
            f'data-claim-id="{claim.id}" '
            f'data-verdict="{claim.verdict}" '
            f'data-confidence="{claim.confidence}" '
            f'data-reasoning="{html_module.escape(claim.reasoning)}" '
            f'data-evidence="{html_module.escape(claim.evidence_snippet)}">'
            f"{escaped_claim}</span>"
        )
        annotated = annotated.replace(escaped_claim, span, 1)

    return annotated


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------



@app.get("/health")
def health_check():
    """Liveness probe — returns ok if the server is running."""
    return {"status": "ok"}


@app.get("/source-chunks")
def source_chunks():
    """
    Return every indexed source chunk so the frontend can render the full
    source document and scroll/highlight the exact paragraph that a claim
    was checked against (powers the split-screen evidence viewer).
    """
    _, chunks = get_index_and_chunks()
    return {
        "chunks": [
            {
                "doc_id": c["doc_id"],
                "chunk_id": c["chunk_id"],
                "page_num": c.get("page_num"),
                "text": c["text"],
            }
            for c in chunks
        ]
    }


@app.get("/load-demo", response_model=UploadResponse)
def load_demo():
    """
    Load the built-in demo source document (demo/demo_source.txt) directly
    from disk and index it into FAISS.

    No file upload required — call this endpoint to instantly prepare
    the demo experience without any manual file selection.

    Returns:
        UploadResponse with chunk count and document IDs.
    """
    demo_path = os.path.join(_root, "demo", "demo_source.txt")
    if not os.path.isfile(demo_path):
        raise HTTPException(
            status_code=404,
            detail="Demo file not found. Make sure demo/demo_source.txt exists.",
        )
    try:
        with open(demo_path, "rb") as f:
            content = f.read()
        chunks = ingest_files([("demo_source.txt", content, "text/plain")])
        doc_ids = list({c["doc_id"] for c in chunks})
        logger.info(f"Demo loaded: {len(chunks)} chunks.")
        return UploadResponse(status="ok", num_chunks=len(chunks), doc_ids=sorted(doc_ids))
    except Exception as e:
        logger.error(f"Demo load error: {e}")
        raise HTTPException(status_code=500, detail=f"Demo load failed: {e}")


@app.post("/upload-documents", response_model=UploadResponse)
async def upload_documents(files: List[UploadFile] = File(...)):
    """
    Ingest one or more PDF or plain-text files.

    Builds a FAISS vector index from their content and stores it in memory.
    Each subsequent call replaces the previous index.

    Args:
        files: One or more uploaded files (multipart/form-data).

    Returns:
        UploadResponse with chunk count and document IDs.
    """
    if not files:
        raise HTTPException(status_code=422, detail="No files provided.")

    logger.info(f"Received {len(files)} file(s) for ingestion.")
    file_tuples = []
    for uf in files:
        content = await uf.read()
        file_tuples.append((uf.filename or "unknown", content, uf.content_type or ""))

    try:
        chunks = ingest_files(file_tuples)
    except Exception as e:
        logger.error(f"Ingestion error: {e}")
        raise HTTPException(status_code=422, detail=f"Ingestion failed: {e}")

    doc_ids = list({c["doc_id"] for c in chunks})
    logger.info(f"Ingestion complete: {len(chunks)} chunks from {len(doc_ids)} document(s).")

    return UploadResponse(
        status="ok",
        num_chunks=len(chunks),
        doc_ids=sorted(doc_ids),
    )


@app.post("/verify", response_model=VerificationResult)
async def verify(request: VerifyRequest):
    """
    Run the full hallucination-detection pipeline on LLM-generated text.

    Pipeline stages:
      1. Extract atomic claims (offline sentence/heuristic splitter)
      2. Retrieve top-5 evidence chunks per claim from FAISS
      3. Verify each claim (local NLI cross-encoder, heuristic fallback)
      4. Generate corrections for CONTRADICTED claims
      5. Compute overall trust score
      6. Build annotated HTML

    Args:
        request: VerifyRequest with llm_output field.

    Returns:
        VerificationResult with trust score, per-claim verdicts, and annotated HTML.
    """
    llm_output = request.llm_output.strip()
    if not llm_output:
        raise HTTPException(status_code=422, detail="llm_output cannot be empty.")

    logger.info("=== Starting verification pipeline ===")

    # Stage 1: Claim extraction
    try:
        logger.info("Stage 1: Extracting claims...")
        claims = extract_claims(llm_output)
        if not claims:
            raise HTTPException(status_code=422, detail="No claims could be extracted.")
        logger.info(f"Extracted {len(claims)} claims.")
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Claim extraction failed: {e}")

    # Stage 2: RAG retrieval
    logger.info("Stage 2: Retrieving evidence chunks...")
    try:
        retrieved_chunks_list = retrieve_for_claims(claims, top_k=5)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Retrieval failed: {e}")

    # Stage 3: NLI verification
    logger.info("Stage 3: Verifying claims...")
    try:
        verdicts = verify_claims(claims, retrieved_chunks_list)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Verification failed: {e}")

    # Stage 4: Corrections
    logger.info("Stage 4: Generating corrections for contradicted claims...")
    try:
        verdicts = correct_contradicted_claims(claims, verdicts, retrieved_chunks_list)
    except Exception as e:
        logger.warning(f"Correction stage failed (non-fatal): {e}")

    # Stage 5: Trust score
    logger.info("Stage 5: Computing trust score...")
    score_data = calculate_trust_score(verdicts)

    # Stage 6: Build response objects
    logger.info("Stage 6: Assembling result...")
    verified_claims: List[VerifiedClaim] = []
    for idx, (claim_text, verdict_data) in enumerate(zip(claims, verdicts), start=1):
        verified_claims.append(
            VerifiedClaim(
                id=idx,
                text=claim_text,
                verdict=verdict_data["verdict"],
                confidence=verdict_data["confidence"],
                reasoning=verdict_data.get("reasoning", ""),
                evidence_snippet=verdict_data.get("evidence_snippet", ""),
                source_doc_id=verdict_data.get("source_doc_id"),
                source_chunk_id=verdict_data.get("source_chunk_id"),
                correction=verdict_data.get("correction"),
            )
        )

    annotated_html = build_annotated_html(llm_output, verified_claims)

    result = VerificationResult(
        trust_score=score_data["score"],
        summary=SummaryStats(
            supported=score_data["supported"],
            contradicted=score_data["contradicted"],
            unverifiable=score_data["unverifiable"],
            total=score_data["total"],
        ),
        claims=verified_claims,
        annotated_html=annotated_html,
    )

    logger.info(f"=== Verification complete. Trust score: {result.trust_score} ===")
    return result


# ---------------------------------------------------------------------------
# Static files — serve the frontend and demo files
# ---------------------------------------------------------------------------

_frontend_dir = os.path.join(os.path.dirname(__file__), "..", "frontend")
_demo_dir = os.path.join(os.path.dirname(__file__), "..", "demo")

if os.path.isdir(_frontend_dir):
    app.mount("/static", StaticFiles(directory=_frontend_dir), name="static")

    @app.get("/")
    def serve_index():
        """Serve the frontend index.html."""
        return FileResponse(os.path.join(_frontend_dir, "index.html"))

if os.path.isdir(_demo_dir):
    app.mount("/demo", StaticFiles(directory=_demo_dir), name="demo")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "9000"))
    uvicorn.run(app, host="0.0.0.0", port=port)


