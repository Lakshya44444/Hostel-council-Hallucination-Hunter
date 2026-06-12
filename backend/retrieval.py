"""
RAG retrieval module for Hallucination Hunter.

Embeds each claim and performs nearest-neighbour search in the FAISS index
to find the most relevant evidence chunks.
"""

import logging
from typing import List

from ingestion import get_index_and_chunks, embed_query

logger = logging.getLogger(__name__)


def retrieve_for_claim(claim: str, top_k: int = 5) -> List[dict]:
    """
    Retrieve the top-k most relevant document chunks for a given claim.

    Uses L2 distance from FAISS; similarity_score is returned as 1 / (1 + distance)
    so higher values indicate closer matches.

    Args:
        claim: The atomic factual claim to look up.
        top_k: Number of chunks to retrieve.

    Returns:
        List of dicts with keys: chunk_text, doc_id, chunk_id, similarity_score.
        Returns an empty list if no index has been built yet.
    """
    faiss_index, stored_chunks = get_index_and_chunks()

    if faiss_index is None or faiss_index.ntotal == 0:
        logger.warning("FAISS index is empty — no documents have been ingested.")
        return []

    query_vec = embed_query(claim)
    actual_k = min(top_k, faiss_index.ntotal)

    distances, indices = faiss_index.search(query_vec, actual_k)

    results = []
    for dist, idx in zip(distances[0], indices[0]):
        if idx < 0 or idx >= len(stored_chunks):
            continue
        chunk = stored_chunks[idx]
        similarity = float(1.0 / (1.0 + dist))  # Convert L2 dist → similarity
        results.append(
            {
                "chunk_text": chunk["text"],
                "doc_id": chunk["doc_id"],
                "chunk_id": chunk["chunk_id"],
                "similarity_score": round(similarity, 4),
            }
        )

    logger.debug(f"Retrieved {len(results)} chunks for claim: '{claim[:60]}...'")
    return results


def retrieve_for_claims(claims: List[str], top_k: int = 5) -> List[List[dict]]:
    """
    Retrieve evidence chunks for a list of claims.

    Args:
        claims: List of atomic claim strings.
        top_k: Number of chunks to retrieve per claim.

    Returns:
        Parallel list of chunk lists, one per claim.
    """
    return [retrieve_for_claim(claim, top_k=top_k) for claim in claims]
