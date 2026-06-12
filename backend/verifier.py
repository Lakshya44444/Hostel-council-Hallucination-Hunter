"""
NLI (Natural Language Inference) verification module for Hallucination Hunter.

PRIMARY ENGINE — a local cross-encoder NLI model (free, no API key):
  For each (evidence_chunk, claim) pair the model predicts
  entailment / contradiction / neutral, which maps directly to
  SUPPORTED / CONTRADICTED / UNVERIFIABLE. This catches subtle,
  non-numeric contradictions (e.g. "Type A" -> "Type B") that pure
  string heuristics miss.

FALLBACK ENGINE — if the NLI model cannot be loaded (e.g. no internet to
  download weights on first run), the module automatically falls back to an
  offline heuristic that compares numbers, their context, and token overlap.

The NLI model can be overridden with the NLI_MODEL environment variable.
Default is a small, fast model so a page verifies in a few seconds on CPU.
"""

import logging
import os
import re
from typing import List, Dict, Any

import numpy as np

logger = logging.getLogger(__name__)

# ── NLI model (lazy, cached) ──────────────────────────────────────────────────
# cross-encoder/nli-deberta-v3-* label order is [contradiction, entailment, neutral].
NLI_MODEL_NAME = os.getenv("NLI_MODEL", "cross-encoder/nli-deberta-v3-xsmall")
# Only verify the claim against the most-similar chunks (keeps latency low).
NLI_TOP_K = int(os.getenv("NLI_TOP_K", "3"))
# A contradiction this confident overrides an entailment (false negatives are costly).
CONTRA_THRESHOLD = 0.45
ENTAIL_THRESHOLD = 0.50

_nli_model = None
_nli_load_failed = False


def _get_nli_model():
    """Lazily load the cross-encoder NLI model. Returns None if unavailable."""
    global _nli_model, _nli_load_failed
    if _nli_model is None and not _nli_load_failed:
        try:
            from sentence_transformers import CrossEncoder
            logger.info(f"Loading NLI model '{NLI_MODEL_NAME}' ...")
            _nli_model = CrossEncoder(NLI_MODEL_NAME)
            logger.info("NLI model loaded.")
        except Exception as e:  # pragma: no cover - depends on environment
            logger.warning(
                f"NLI model unavailable ({e}). Falling back to offline heuristic."
            )
            _nli_load_failed = True
    return _nli_model


def _softmax(x: np.ndarray) -> np.ndarray:
    e = np.exp(x - np.max(x))
    return e / e.sum()


def _snippet(text: str, limit: int = 280) -> str:
    return text if len(text) <= limit else text[:limit] + "…"


def _nli_verify_claim(model, claim: str, retrieved_chunks: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Verify one claim with the NLI model against its top retrieved chunks.

    premise = evidence chunk, hypothesis = claim. We pick the chunk with the
    strongest contradiction signal first (to avoid missing hallucinations),
    otherwise the strongest entailment.
    """
    chunks = retrieved_chunks[:NLI_TOP_K]
    pairs = [(c["chunk_text"], claim) for c in chunks]
    logits = model.predict(pairs)  # shape (n, 3): [contradiction, entailment, neutral]

    best_contra = {"p": -1.0, "chunk": None}
    best_entail = {"p": -1.0, "chunk": None}
    for row, chunk in zip(np.atleast_2d(logits), chunks):
        probs = _softmax(np.asarray(row, dtype=np.float64))
        p_contra, p_entail = float(probs[0]), float(probs[1])
        if p_contra > best_contra["p"]:
            best_contra = {"p": p_contra, "chunk": chunk}
        if p_entail > best_entail["p"]:
            best_entail = {"p": p_entail, "chunk": chunk}

    # ── Decide verdict ────────────────────────────────────────────────────────
    if best_contra["p"] >= CONTRA_THRESHOLD and best_contra["p"] >= best_entail["p"]:
        chunk = best_contra["chunk"]
        return dict(
            verdict="CONTRADICTED",
            confidence=round(best_contra["p"], 3),
            reasoning=(
                "The source passage conflicts with this claim: "
                f"\"{_snippet(chunk['chunk_text'], 160)}\""
            ),
            evidence_snippet=_snippet(chunk["chunk_text"]),
            source_doc_id=chunk["doc_id"],
            source_chunk_id=chunk["chunk_id"],
        )

    if best_entail["p"] >= ENTAIL_THRESHOLD:
        chunk = best_entail["chunk"]
        return dict(
            verdict="SUPPORTED",
            confidence=round(best_entail["p"], 3),
            reasoning=(
                "The source passage supports this claim: "
                f"\"{_snippet(chunk['chunk_text'], 160)}\""
            ),
            evidence_snippet=_snippet(chunk["chunk_text"]),
            source_doc_id=chunk["doc_id"],
            source_chunk_id=chunk["chunk_id"],
        )

    # Neither entailed nor contradicted with confidence.
    chunk = best_entail["chunk"] or chunks[0]
    return dict(
        verdict="UNVERIFIABLE",
        confidence=round(max(0.05, 1.0 - best_entail["p"]), 3),
        reasoning="No source passage clearly supports or refutes this claim.",
        evidence_snippet=_snippet(chunk["chunk_text"]),
        source_doc_id=chunk["doc_id"],
        source_chunk_id=chunk["chunk_id"],
    )


# ── Offline heuristic fallback ────────────────────────────────────────────────
# Context keyword groups: detect when a number is used in a different sense
# (e.g. citing a maximum dose as a starting dose).
START_WORDS = {"start", "starting", "initial", "initiate", "begin", "low", "minimum", "min"}
MAX_WORDS = {"maximum", "max", "highest", "upper", "ceiling", "limit", "not exceed"}
TARGET_WORDS = {"target", "goal", "aim", "achieve", "maintain"}


def _extract_numbers(text: str) -> set:
    """Extract all numeric values from a string."""
    return set(re.findall(r'\b\d+(?:\.\d+)?\b', text))


def _token_overlap(a: str, b: str) -> float:
    """Jaccard overlap of 4+-char tokens between two strings."""
    ta = set(re.findall(r'\b\w{4,}\b', a.lower()))
    tb = set(re.findall(r'\b\w{4,}\b', b.lower()))
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def _is_version_number(text: str, pos: int) -> bool:
    """True if the number at `pos` is a version/document number (e.g. 'version 4.2')."""
    before = text[max(0, pos - 12):pos].lower()
    return "version" in before or "v." in before


def _context_type(text: str, number: str) -> str:
    """
    Classify a number's role as start / max / target / other by the *nearest*
    context keyword (character distance), so 'Starting dose: 5' and
    'Maximum dose: 10' on adjacent lines are told apart correctly.
    """
    low = text.lower()
    pos = low.find(number)
    if pos == -1:
        return "other"

    best_type, best_dist = "other", 10 ** 9
    for ctype, words in (("start", START_WORDS), ("max", MAX_WORDS), ("target", TARGET_WORDS)):
        for w in words:
            idx = 0
            while True:
                idx = low.find(w, idx)
                if idx == -1:
                    break
                d = abs(idx - pos)
                if d < best_dist and d <= 50:
                    best_dist, best_type = d, ctype
                idx += 1
    return best_type


def _medical_numbers(text: str) -> set:
    """Numbers that plausibly carry medical meaning (excludes years, IDs, versions)."""
    out = set()
    for m in re.finditer(r'\b\d+(?:\.\d+)?\b', text):
        n = m.group(0)
        v = float(n)
        if 1900 <= v <= 2100 or v > 5000:
            continue  # years / large IDs
        if _is_version_number(text, m.start()):
            continue  # e.g. 'version 4.2'
        out.add(n)
    return out


def _score_chunk(claim: str, chunk_text: str, similarity: float) -> Dict[str, Any]:
    """
    Score one (claim, chunk) pair heuristically.

    Returns a verdict dict plus a `kind` used to rank chunks:
      context_contradiction > number_support > missing_contradiction > text_support > unverifiable
    A value matching in one passage is stronger evidence than a value merely
    being absent from another, so number_support outranks missing_contradiction.
    """
    HIGH_SIM = 0.32
    overlap = _token_overlap(claim, chunk_text)
    claim_nums_medical = _medical_numbers(claim)
    chunk_nums_medical = _medical_numbers(chunk_text)

    if similarity < HIGH_SIM and overlap < 0.10:
        return dict(verdict="UNVERIFIABLE", confidence=round(max(0.05, similarity), 3),
                    reasoning="The source documents do not contain enough relevant information.",
                    evidence_snippet=_snippet(chunk_text, 200), sim=similarity, kind="unverifiable")

    if claim_nums_medical and chunk_nums_medical:
        matching = claim_nums_medical & chunk_nums_medical
        missing = claim_nums_medical - chunk_nums_medical

        # A matching value used in a conflicting role (start vs max) is a real contradiction.
        context_conflict = any(
            {_context_type(claim, num), _context_type(chunk_text, num)} == {"start", "max"}
            for num in matching
        )
        if context_conflict:
            return dict(verdict="CONTRADICTED", confidence=round(min(0.88, similarity + 0.30), 3),
                        reasoning=("The claim uses a value in a different context than the source "
                                   "(e.g. citing a maximum dose as a starting dose, or vice versa)."),
                        evidence_snippet=_snippet(chunk_text), sim=similarity,
                        kind="context_contradiction")

        if matching and not missing:
            return dict(verdict="SUPPORTED", confidence=round(min(0.95, similarity + 0.35), 3),
                        reasoning=(f"The evidence contains matching values "
                                   f"({', '.join(sorted(matching))}) that confirm the claim."),
                        evidence_snippet=_snippet(chunk_text), sim=similarity, kind="number_support")

        if missing:
            return dict(verdict="CONTRADICTED", confidence=round(min(0.80, similarity + 0.20), 3),
                        reasoning=(f"The claim mentions {', '.join(sorted(missing))} but the source "
                                   f"document shows {', '.join(sorted(chunk_nums_medical - claim_nums_medical)[:4])}."),
                        evidence_snippet=_snippet(chunk_text), sim=similarity,
                        kind="missing_contradiction")

    if overlap >= 0.18 or similarity >= 0.45:
        return dict(verdict="SUPPORTED", confidence=round(min(0.82, overlap * 1.5 + similarity), 3),
                    reasoning="The evidence vocabulary closely matches the claim.",
                    evidence_snippet=_snippet(chunk_text, 200), sim=similarity, kind="text_support")

    return dict(verdict="UNVERIFIABLE", confidence=round(min(0.60, overlap + similarity), 3),
                reasoning="Insufficient textual overlap between the claim and evidence.",
                evidence_snippet=_snippet(chunk_text, 200), sim=similarity, kind="unverifiable")


# Higher = stronger evidence. A confirmed value or a context conflict beats a
# mere absence of a value in some chunk.
_KIND_RANK = {
    "context_contradiction": 5,
    "number_support": 4,
    "missing_contradiction": 3,
    "text_support": 2,
    "unverifiable": 1,
}


def _heuristic_verify_claim(claim: str, retrieved_chunks: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Verify a claim against all retrieved chunks, choosing the strongest signal."""
    best_result, best_chunk = None, retrieved_chunks[0]

    for chunk in retrieved_chunks:
        result = _score_chunk(claim, chunk["chunk_text"], chunk["similarity_score"])
        if best_result is None:
            best_result, best_chunk = result, chunk
            continue
        rank, best_rank = _KIND_RANK[result["kind"]], _KIND_RANK[best_result["kind"]]
        if rank > best_rank or (rank == best_rank and result["confidence"] > best_result["confidence"]):
            best_result, best_chunk = result, chunk

    return dict(
        verdict=best_result["verdict"],
        confidence=best_result["confidence"],
        reasoning=best_result["reasoning"],
        evidence_snippet=best_result["evidence_snippet"],
        source_doc_id=best_chunk["doc_id"],
        source_chunk_id=best_chunk["chunk_id"],
    )


def _combine(h: Dict[str, Any], n: Dict[str, Any]) -> Dict[str, Any]:
    """
    Ensemble the heuristic (h) and NLI (n) verdicts.

    Priorities (false negatives — missing a hallucination — are the worst error):
      1. A confident numeric contradiction from the heuristic is high-precision.
      2. A confident semantic contradiction from NLI.
      3. A confident support signal from either engine.
      4. A weaker contradiction signal from either engine still gets flagged.
      5. Otherwise UNVERIFIABLE (keep the verdict backed by stronger evidence).
    """
    if h["verdict"] == "CONTRADICTED" and h["confidence"] >= 0.60:
        return h
    if n["verdict"] == "CONTRADICTED" and n["confidence"] >= 0.60:
        return n
    if n["verdict"] == "SUPPORTED" and n["confidence"] >= 0.50:
        return n
    if h["verdict"] == "SUPPORTED" and h["confidence"] >= 0.60:
        return h
    if h["verdict"] == "CONTRADICTED":
        return h
    if n["verdict"] == "CONTRADICTED":
        return n
    return n if n["confidence"] >= h["confidence"] else h


def verify_claim(claim: str, retrieved_chunks: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Verify a single claim against retrieved evidence chunks.

    Ensembles the local NLI model (semantic contradictions) with the offline
    heuristic (precise numeric/dosing mismatches). Falls back to heuristic-only
    if the NLI model is unavailable.

    Returns a dict with: verdict, confidence, reasoning, evidence_snippet,
    source_doc_id, source_chunk_id.
    """
    if not retrieved_chunks:
        return dict(verdict="UNVERIFIABLE", confidence=0.1,
                    reasoning="No source documents were indexed.",
                    evidence_snippet="", source_doc_id=None, source_chunk_id=None)

    heuristic_result = _heuristic_verify_claim(claim, retrieved_chunks)

    model = _get_nli_model()
    if model is None:
        return heuristic_result

    try:
        nli_result = _nli_verify_claim(model, claim, retrieved_chunks)
    except Exception as e:  # pragma: no cover
        logger.warning(f"NLI inference failed ({e}); using heuristic for this claim.")
        return heuristic_result

    return _combine(heuristic_result, nli_result)


def verify_claims(claims: List[str], retrieved_chunks_list: List[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Verify a batch of claims, one verdict dict per claim."""
    results = []
    for i, (claim, chunks) in enumerate(zip(claims, retrieved_chunks_list)):
        logger.info(f"Verifying claim {i + 1}/{len(claims)}: '{claim[:60]}…'")
        results.append(verify_claim(claim, chunks))
    return results
