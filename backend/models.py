"""
Pydantic schemas for the Hallucination Hunter API.
Defines all request/response data structures used across the pipeline.
"""

from pydantic import BaseModel, Field
from typing import Optional, List, Literal


class DocumentChunk(BaseModel):
    """A single chunk of text from an ingested document."""
    doc_id: str = Field(..., description="Identifier for the source document")
    chunk_id: int = Field(..., description="Sequential chunk index within the document")
    page_num: Optional[int] = Field(None, description="Page number (PDF only)")
    text: str = Field(..., description="Raw text content of this chunk")


class UploadResponse(BaseModel):
    """Response returned after uploading and ingesting documents."""
    status: str = Field(..., description="'ok' on success")
    num_chunks: int = Field(..., description="Total number of text chunks indexed")
    doc_ids: List[str] = Field(..., description="List of document identifiers created")


class VerifyRequest(BaseModel):
    """Request body for the /verify endpoint."""
    llm_output: str = Field(
        ...,
        description="The LLM-generated text to fact-check",
        min_length=10,
    )


class RetrievedChunk(BaseModel):
    """A retrieved chunk with its similarity score."""
    chunk_text: str
    doc_id: str
    chunk_id: int
    similarity_score: float


ClaimVerdict = Literal["SUPPORTED", "CONTRADICTED", "UNVERIFIABLE"]


class VerifiedClaim(BaseModel):
    """A single atomic claim with full verification details."""
    id: int = Field(..., description="1-indexed claim number")
    text: str = Field(..., description="The original claim sentence")
    verdict: ClaimVerdict = Field(..., description="Verification verdict")
    confidence: float = Field(..., ge=0.0, le=1.0, description="Confidence score 0-1")
    reasoning: str = Field(..., description="One-sentence explanation of the verdict")
    evidence_snippet: str = Field(..., description="Exact quote from source evidence")
    source_doc_id: Optional[str] = Field(None, description="Source document ID")
    source_chunk_id: Optional[int] = Field(None, description="Source chunk index")
    correction: Optional[str] = Field(None, description="Corrected sentence for CONTRADICTED claims")


class SummaryStats(BaseModel):
    """Aggregate counts across all verified claims."""
    supported: int = 0
    contradicted: int = 0
    unverifiable: int = 0
    total: int = 0


class VerificationResult(BaseModel):
    """Full verification result returned by the /verify endpoint."""
    trust_score: float = Field(..., ge=0, le=100, description="Overall trust score 0-100")
    summary: SummaryStats
    claims: List[VerifiedClaim]
    annotated_html: str = Field(..., description="Original text with highlighted HTML spans")
