"""
Trust score calculator for Hallucination Hunter.

Computes an overall trust score (0-100) from the verification results,
applying penalties for contradicted and unverifiable claims.
"""

import logging
from typing import List, Dict, Any

logger = logging.getLogger(__name__)


def calculate_trust_score(verdicts: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Compute a trust score from a list of claim verdicts.

    Scoring formula:
        base_score = (supported / total) * 100
        penalty    = (contradicted * 10) + (unverifiable * 2)
        final      = clamp(base_score - penalty, 0, 100)

    Args:
        verdicts: List of verdict dicts, each containing a 'verdict' key
                  with value 'SUPPORTED', 'CONTRADICTED', or 'UNVERIFIABLE'.

    Returns:
        Dict with keys: score, supported, contradicted, unverifiable, total.
    """
    total = len(verdicts)
    if total == 0:
        logger.warning("No verdicts to score — returning 0.")
        return {"score": 0, "supported": 0, "contradicted": 0, "unverifiable": 0, "total": 0}

    supported = sum(1 for v in verdicts if v["verdict"] == "SUPPORTED")
    contradicted = sum(1 for v in verdicts if v["verdict"] == "CONTRADICTED")
    unverifiable = sum(1 for v in verdicts if v["verdict"] == "UNVERIFIABLE")

    base_score = (supported / total) * 100
    penalty = (contradicted * 10) + (unverifiable * 2)
    final_score = max(0.0, min(100.0, base_score - penalty))

    logger.info(
        f"Trust score: {final_score:.1f} "
        f"(supported={supported}, contradicted={contradicted}, unverifiable={unverifiable}, total={total})"
    )

    return {
        "score": round(final_score, 1),
        "supported": supported,
        "contradicted": contradicted,
        "unverifiable": unverifiable,
        "total": total,
    }
