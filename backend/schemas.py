from typing import List, Literal, Optional
from pydantic import BaseModel, Field

StatusType = Literal["Confirmed", "Unclear", "Missing"]
RiskType = Literal["High", "Medium", "Low"]

class ExtractedPoint(BaseModel):
    id: str
    category: str = Field(..., description="e.g., Deliverables, Pages, Features, Content, Timeline, Budget, Definition of Done")
    label: str
    status: StatusType
    brief_value: str = Field(..., description="Exact stated value if Confirmed, or 'To be confirmed' if Unclear/Missing")
    exact_quote: Optional[str] = Field(None, description="Verbatim substring from original text, or null if Missing")
    quote_verified: Optional[bool] = Field(None, description="Deterministic verification flag set by backend")
    risk_level: RiskType
    explanation: str

class ChecklistItem(BaseModel):
    id: str
    task: str
    status: Literal["Confirmed", "To be confirmed"]
    source_quote: Optional[str] = None

class ClientQuestion(BaseModel):
    priority: int
    question: str
    blocks: str
    risk_level: RiskType

class BriefAnalysisResponse(BaseModel):
    overall_clarity_score: int = Field(..., ge=0, le=100)
    ambiguity_summary: str
    original_request: str
    extracted_points: List[ExtractedPoint]
    deliverables_checklist: List[ChecklistItem]
    prioritized_questions: List[ClientQuestion]
    client_reply_consultative: str
    client_reply_direct: str
    engine_used: str

class AnalyzeRequest(BaseModel):
    project_request: str = Field(..., min_length=5, max_length=8000)