"""
Correction engine for Hallucination Hunter.

OFFLINE MODE: For CONTRADICTED claims, generates a smart correction by:
1. Finding medically relevant numbers in the best evidence chunk (filtering
   out years, document IDs, and out-of-range values).
2. Replacing the wrong number in the claim with the closest plausible match.
3. Falling back to quoting the relevant evidence sentence directly.
"""

import logging
import re
from typing import Optional, List, Dict, Any

logger = logging.getLogger(__name__)


def _extract_numbers_with_positions(text: str):
    """Return list of (number_str, float_value, start_pos) from text."""
    results = []
    for m in re.finditer(r'\b(\d+(?:\.\d+)?)\b', text):
        val = float(m.group(1))
        results.append((m.group(1), val, m.start()))
    return results


def _is_medical_number(val: float) -> bool:
    """
    Heuristically decide if a number is a plausible medical value
    (dose in mg, blood pressure in mmHg, age, percentage, etc.)
    rather than a year, document ID, or page number.
    """
    # Filter out years
    if 1900 <= val <= 2100:
        return False
    # Filter out very large numbers unlikely to be medical
    if val > 5000:
        return False
    return True


def _find_best_evidence_sentence(chunk_text: str, claim_keywords: List[str]) -> str:
    """
    Find the sentence in the chunk that best overlaps with claim keywords.
    Returns the single most relevant sentence.
    """
    sentences = re.split(r'(?<=[.!?\n])\s+', chunk_text.strip())
    if not sentences:
        return chunk_text[:200]

    best_sentence = sentences[0]
    best_score = 0

    kw_set = {k.lower() for k in claim_keywords if len(k) > 3}

    for sent in sentences:
        sent_lower = sent.lower()
        score = sum(1 for kw in kw_set if kw in sent_lower)
        if score > best_score:
            best_score = score
            best_sentence = sent

    return best_sentence.strip()


def _extract_claim_keywords(claim: str) -> List[str]:
    """Extract meaningful keywords from a claim for context matching."""
    # Remove stopwords, keep content words
    stopwords = {
        'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been',
        'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from',
        'and', 'or', 'but', 'not', 'this', 'that', 'which', 'as',
        'it', 'its', 'than', 'has', 'have', 'had', 'per', 'also'
    }
    tokens = re.findall(r'\b[a-zA-Z]{3,}\b', claim)
    return [t for t in tokens if t.lower() not in stopwords]


def generate_correction(claim: str, best_chunk_text: str) -> str:
    """
    Generate a corrected version of a CONTRADICTED claim.

    Strategy:
      1. Extract numbers from the claim.
      2. Find medically valid numbers from the evidence chunk.
      3. Replace wrong claim numbers with plausible chunk numbers
         (only if they are in a similar order of magnitude).
      4. If no good numeric match is found, quote the most relevant
         sentence from the evidence directly.

    Args:
        claim: The original, potentially incorrect claim.
        best_chunk_text: Best-matching evidence chunk.

    Returns:
        A corrected sentence string.
    """
    claim_nums = _extract_numbers_with_positions(claim)
    chunk_nums_raw = _extract_numbers_with_positions(best_chunk_text)

    # Filter chunk numbers to only medically plausible values
    chunk_nums = [(s, v, p) for s, v, p in chunk_nums_raw if _is_medical_number(v)]

    corrected = claim
    made_correction = False

    if claim_nums and chunk_nums:
        # Build set of claim number values for quick lookup
        claim_values = {v for _, v, _ in claim_nums}

        # For each claim number NOT found in the chunk, try to replace it
        chunk_values = {v for _, v, _ in chunk_nums}

        for c_str, c_val, _ in claim_nums:
            if c_val in chunk_values:
                continue  # Already correct
            if not _is_medical_number(c_val):
                continue  # Skip years / IDs in claim too

            # Find closest medical number in chunk within 50x range
            candidates = [
                (abs(c_val - e_val), e_str, e_val)
                for e_str, e_val, _ in chunk_nums
                if e_val not in claim_values and e_val != c_val
            ]

            if not candidates:
                continue

            candidates.sort()
            _, best_e_str, best_e_val = candidates[0]

            # Only replace if within a reasonable range (not swapping 50mg for 2.5mg dose)
            ratio = max(c_val, best_e_val) / max(min(c_val, best_e_val), 0.01)
            if ratio <= 20:  # Allow up to 20x difference
                corrected = corrected.replace(c_str, best_e_str, 1)
                made_correction = True
                logger.debug(f"Corrected number: {c_str} → {best_e_str}")

    if made_correction and corrected != claim:
        return corrected

    # Fallback: quote the most relevant sentence from evidence
    keywords = _extract_claim_keywords(claim)
    best_sentence = _find_best_evidence_sentence(best_chunk_text, keywords)
    if best_sentence and len(best_sentence) > 20:
        return f'According to the source: "{best_sentence}"'

    return f"[See source document for correct value]"


def correct_claim(claim: str, best_chunk_text: str) -> Optional[str]:
    """
    Generate a corrected version of a CONTRADICTED claim.

    Args:
        claim: The original, incorrect claim.
        best_chunk_text: The best-matching evidence chunk.

    Returns:
        The corrected claim string, or None on failure.
    """
    logger.info(f"Generating correction for: '{claim[:60]}...'")
    try:
        return generate_correction(claim, best_chunk_text)
    except Exception as e:
        logger.error(f"Correction error: {e}")
        return None


def correct_contradicted_claims(
    claims: List[str],
    verdicts: List[Dict[str, Any]],
    retrieved_chunks_list: List[List[Dict[str, Any]]],
) -> List[Dict[str, Any]]:
    """
    Add corrections to all CONTRADICTED claims.

    Args:
        claims: List of claim strings.
        verdicts: Parallel list of verdict dicts.
        retrieved_chunks_list: Parallel list of retrieved chunk lists.

    Returns:
        Updated verdicts list with 'correction' key populated for CONTRADICTED claims.
    """
    for i, (claim, verdict, chunks) in enumerate(zip(claims, verdicts, retrieved_chunks_list)):
        if verdict["verdict"] == "CONTRADICTED" and chunks:
            # Quote the retrieved chunk most lexically related to the claim, so a
            # claim about "amlodipine" is corrected from the amlodipine section
            # rather than a merely-similar neighbour.
            kw = {k.lower() for k in _extract_claim_keywords(claim)}
            evidence_chunk = max(
                chunks,
                key=lambda c: len(kw & set(_extract_claim_keywords(c["chunk_text"].lower()))),
            )["chunk_text"]
            verdicts[i]["correction"] = correct_claim(claim, evidence_chunk)
        else:
            verdicts[i].setdefault("correction", None)
    return verdicts
