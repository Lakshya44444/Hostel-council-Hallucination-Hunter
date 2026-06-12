"""
Claim extraction module for Hallucination Hunter.

OFFLINE MODE: Uses sentence-boundary splitting and basic NLP heuristics
to extract atomic factual claims — no API key required.
"""

import logging
import re
from typing import List

logger = logging.getLogger(__name__)


def _split_into_sentences(text: str) -> List[str]:
    """
    Split text into sentences using regex-based sentence boundary detection.

    Args:
        text: Raw multi-sentence text.

    Returns:
        List of sentence strings.
    """
    # Split on period/exclamation/question followed by whitespace + capital
    # Also handle newlines as potential sentence boundaries
    pattern = r'(?<=[.!?])\s+(?=[A-Z])|(?<=\n)(?=[A-Z])'
    sentences = re.split(pattern, text.strip())
    return [s.strip() for s in sentences if s.strip() and len(s.strip()) > 15]


def _is_factual_sentence(sentence: str) -> bool:
    """
    Heuristically determine if a sentence contains a verifiable factual claim.

    Filters out purely subjective or conversational sentences.

    Args:
        sentence: A candidate sentence.

    Returns:
        True if the sentence is likely a factual claim.
    """
    s = sentence.lower()

    # Skip very short sentences
    if len(sentence) < 20:
        return False

    # Skip sentences that are pure opinions/preferences
    opinion_starters = [
        'i think', 'i believe', 'in my opinion', 'i feel',
        'perhaps', 'maybe', 'it seems', 'one might'
    ]
    for op in opinion_starters:
        if s.startswith(op):
            return False

    # Keep sentences with numbers, measurements, named entities, or key verbs
    has_number = bool(re.search(r'\d', sentence))
    has_named = bool(re.search(r'\b[A-Z][a-z]', sentence))
    has_factual_verbs = bool(re.search(
        r'\b(is|are|was|were|has|have|had|contains|recommends|requires|defines|states|specifies|classified|known|equal|mg|mmHg|dose|target|rate|level|score|percent|%)\b',
        sentence, re.IGNORECASE
    ))

    return has_number or has_named or has_factual_verbs


def extract_claims(text: str) -> List[str]:
    """
    Extract atomic factual claims from free-form text using offline NLP.

    Splits the text into sentences and filters to only those that look like
    verifiable factual claims. Each returned string is a single, self-contained
    statement that can be independently checked against source documents.

    Args:
        text: Raw LLM-generated paragraph or passage.

    Returns:
        List of claim strings.
    """
    logger.info("Extracting claims using offline sentence splitter...")

    sentences = _split_into_sentences(text)
    claims = [s for s in sentences if _is_factual_sentence(s)]

    # If filtering was too aggressive, fall back to all sentences
    if not claims:
        claims = sentences

    logger.info(f"Extracted {len(claims)} atomic claims.")
    return claims
