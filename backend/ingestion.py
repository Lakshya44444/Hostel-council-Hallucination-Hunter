"""
Document ingestion module for Hallucination Hunter.

Handles PDF and plain-text file parsing, text chunking with overlap,
embedding via sentence-transformers, and FAISS index construction.
"""

import io
import logging
from typing import List, Tuple

import numpy as np

logger = logging.getLogger(__name__)

# Lazy imports so startup doesn't fail if heavy deps are slow to load
_embedding_model = None
_faiss_index = None
_stored_chunks: List[dict] = []  # In-memory chunk store


def _get_embedding_model():
    """Lazily load the sentence-transformers model (cached after first call)."""
    global _embedding_model
    if _embedding_model is None:
        from sentence_transformers import SentenceTransformer
        logger.info("Loading sentence-transformers model 'all-MiniLM-L6-v2'...")
        _embedding_model = SentenceTransformer("all-MiniLM-L6-v2")
        logger.info("Embedding model loaded.")
    return _embedding_model


def extract_text_from_pdf(file_bytes: bytes) -> List[Tuple[str, int]]:
    """
    Extract text from a PDF file.

    Args:
        file_bytes: Raw bytes of the PDF file.

    Returns:
        List of (page_text, page_number) tuples (1-indexed page numbers).
    """
    try:
        import PyPDF2
        reader = PyPDF2.PdfReader(io.BytesIO(file_bytes))
        pages = []
        for page_num, page in enumerate(reader.pages, start=1):
            text = page.extract_text() or ""
            pages.append((text, page_num))
        logger.info(f"Extracted text from {len(pages)} PDF pages.")
        return pages
    except Exception as e:
        logger.error(f"PDF extraction error: {e}")
        raise


def chunk_text(text: str, chunk_size: int = 500, overlap: int = 100) -> List[str]:
    """
    Split text into overlapping chunks.

    Args:
        text: Full document text.
        chunk_size: Maximum characters per chunk.
        overlap: Number of characters to overlap between consecutive chunks.

    Returns:
        List of text chunk strings.
    """
    chunks = []
    start = 0
    while start < len(text):
        end = min(start + chunk_size, len(text))
        chunks.append(text[start:end])
        if end == len(text):
            break
        start += chunk_size - overlap
    return chunks


def ingest_files(files: List[Tuple[str, bytes, str]]) -> List[dict]:
    """
    Ingest a list of files, embed their chunks, and build/update the FAISS index.

    Args:
        files: List of (filename, file_bytes, content_type) tuples.

    Returns:
        List of chunk metadata dicts containing doc_id, chunk_id, page_num, text.
    """
    global _faiss_index, _stored_chunks
    import faiss

    all_chunks: List[dict] = []

    for file_idx, (filename, file_bytes, content_type) in enumerate(files):
        doc_id = f"doc_{file_idx}"
        logger.info(f"Ingesting '{filename}' as {doc_id} ...")

        # --- Extract text ---
        if content_type == "application/pdf" or filename.lower().endswith(".pdf"):
            pages = extract_text_from_pdf(file_bytes)
        else:
            # Plain text
            raw_text = file_bytes.decode("utf-8", errors="replace")
            pages = [(raw_text, None)]

        # --- Chunk each page ---
        chunk_id_counter = 0
        for page_text, page_num in pages:
            if not page_text.strip():
                continue
            chunks = chunk_text(page_text, chunk_size=500, overlap=100)
            for chunk_text_str in chunks:
                if chunk_text_str.strip():
                    all_chunks.append(
                        {
                            "doc_id": doc_id,
                            "chunk_id": chunk_id_counter,
                            "page_num": page_num,
                            "text": chunk_text_str.strip(),
                        }
                    )
                    chunk_id_counter += 1

    if not all_chunks:
        logger.warning("No text chunks extracted from uploaded files.")
        return []

    logger.info(f"Total chunks to embed: {len(all_chunks)}")

    # --- Embed all chunks ---
    model = _get_embedding_model()
    texts = [c["text"] for c in all_chunks]
    embeddings = model.encode(texts, show_progress_bar=False, convert_to_numpy=True)
    embeddings = embeddings.astype(np.float32)

    # --- Build FAISS index ---
    dim = embeddings.shape[1]
    _faiss_index = faiss.IndexFlatL2(dim)
    _faiss_index.add(embeddings)
    _stored_chunks = all_chunks

    logger.info(f"FAISS index built with {_faiss_index.ntotal} vectors (dim={dim}).")
    return all_chunks


def get_index_and_chunks():
    """Return the current FAISS index and stored chunks."""
    return _faiss_index, _stored_chunks


def embed_query(text: str) -> np.ndarray:
    """
    Embed a single query string.

    Args:
        text: Query text to embed.

    Returns:
        1-D numpy float32 array.
    """
    model = _get_embedding_model()
    vec = model.encode([text], convert_to_numpy=True).astype(np.float32)
    return vec
