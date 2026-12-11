import os
import re
import json
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from google import genai
from google.genai import types
from schemas import AnalyzeRequest, BriefAnalysisResponse, ExtractedPoint, ChecklistItem, ClientQuestion

load_dotenv()

app = FastAPI(title="BriefReady API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

VAGUE_TERMS = {
    "modern": ("Visual Design & UI Style", "Subjective style term — could mean minimalist, editorial, glassmorphism, or dark theme."),
    "simple": ("Feature Complexity", "Relative term — needs exact user flows and page count."),
    "clean": ("Visual Design & Layout", "Subjective aesthetic preference without brand or layout references."),
    "quickly": ("Target Launch Timeline", "Unbounded urgency — could mean 48 hours or 3 weeks."),
    "asap": ("Target Launch Timeline", "No concrete calendar deadline or launch milestone specified."),
    "soon": ("Target Launch Timeline", "Ambiguous schedule without a fixed delivery date."),
    "fast": ("Timeline / Performance", "Unclear whether this refers to delivery speed or page load performance."),
    "tight budget": ("Budget Cap", "No numeric budget range specified to scope features appropriately."),
    "affordable": ("Budget Cap", "Subjective pricing expectation without a stated ceiling."),
    "like amazon": ("Core Feature Scope", "Enterprise marketplace reference — needs MVP feature boundaries."),
    "like uber": ("Core Feature Scope", "Multi-sided marketplace reference — needs core MVP scope."),
}

def normalize_ws(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()

def verify_verbatim_quote(raw_text: str, quote: str | None) -> bool | None:
    if not quote:
        return None
    return normalize_ws(quote) in normalize_ws(raw_text)

def post_process_verification(raw_text: str, data: dict) -> dict:
    """Enforces zero silent assumptions and verifies every quote deterministically."""
    for item in data.get("extracted_points", []):
        if item.get("status") == "Missing":
            item["exact_quote"] = None
            item["quote_verified"] = None
            item["brief_value"] = "To be confirmed"
        else:
            verified = verify_verbatim_quote(raw_text, item.get("exact_quote"))
            item["quote_verified"] = verified
            if item.get("status") == "Unclear":
                item["brief_value"] = "To be confirmed"
            elif item.get("status") == "Confirmed" and not verified:
                # Downgrade unverified LLM claims so assumptions never pose as facts
                item["status"] = "Unclear"
                item["brief_value"] = "To be confirmed"
                item["explanation"] += " (Flagged: cited phrase could not be verified verbatim in source text.)"
    return data

def deterministic_fallback(raw_text: str) -> BriefAnalysisResponse:
    """Zero-dependency deterministic analyzer if LLM API key is absent or rate-limited."""
    lower = raw_text.lower()
    points: list[ExtractedPoint] = []
    idx = 1

    # 1. Detect explicit deliverable nouns
    deliverable_matches = re.findall(
        r"\b(website|landing page|web app|mobile app|portal|dashboard|e-commerce store|redesign|booking system)\b",
        raw_text,
        flags=re.IGNORECASE,
    )
    if deliverable_matches:
        phrase = deliverable_matches[0]
        points.append(ExtractedPoint(
            id=f"pt-{idx}",
            category="Deliverables",
            label="Primary Deliverable",
            status="Confirmed",
            brief_value=phrase.title(),
            exact_quote=phrase,
            quote_verified=True,
            risk_level="Low",
            explanation="Explicitly requested in the client's message."
        ))
        idx += 1
    else:
        points.append(ExtractedPoint(
            id=f"pt-{idx}",
            category="Deliverables",
            label="Primary Deliverable",
            status="Missing",
            brief_value="To be confirmed",
            exact_quote=None,
            quote_verified=None,
            risk_level="High",
            explanation="No concrete deliverable type specified."
        ))
        idx += 1

    # 2. Detect vague buzzwords
    found_timeline = False
    for term, (label, reason) in VAGUE_TERMS.items():
        match = re.search(re.escape(term), raw_text, flags=re.IGNORECASE)
        if match:
            if "Timeline" in label:
                found_timeline = True
            points.append(ExtractedPoint(
                id=f"pt-{idx}",
                category="Scope & Constraints",
                label=label,
                status="Unclear",
                brief_value="To be confirmed",
                exact_quote=match.group(0),
                quote_verified=True,
                risk_level="High",
                explanation=reason
            ))
            idx += 1

    # 3. Check mandatory missing dimensions
    mandatory_checks = [
        ("Pages & Sitemap", "Exact Page Count / Screens", r"\b(\d+\s*pages?|home|about|contact|pricing|dashboard)\b", "High", "No page list or screen count specified."),
        ("Content & Assets", "Copywriting, Images & Branding", r"\b(copy|content|images|photos|logo|brand guidelines|figma)\b", "High", "Unclear who provides text, images, and brand assets."),
        ("Definition of Done", "Acceptance Criteria & Revisions", r"\b(revisions?|testing|deploy|hosting|domain|launch|done)\b", "Medium", "No definition of done, hosting owner, or revision cap stated."),
    ]
    if not found_timeline:
        mandatory_checks.insert(0, ("Timeline", "Target Deadline", r"\b(monday|tuesday|wednesday|thursday|friday|next week|next month|\d{1,2}\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|days|weeks))\b", "High", "No deadline or target launch date mentioned."))

    for cat, label, pattern, risk, reason in mandatory_checks:
        m = re.search(pattern, raw_text, flags=re.IGNORECASE)
        if m:
            points.append(ExtractedPoint(
                id=f"pt-{idx}",
                category=cat,
                label=label,
                status="Confirmed",
                brief_value=m.group(0),
                exact_quote=m.group(0),
                quote_verified=True,
                risk_level="Low",
                explanation="Referenced directly in the client message."
            ))
        else:
            points.append(ExtractedPoint(
                id=f"pt-{idx}",
                category=cat,
                label=label,
                status="Missing",
                brief_value="To be confirmed",
                exact_quote=None,
                quote_verified=None,
                risk_level=risk,
                explanation=reason
            ))
        idx += 1

    questions = [
        ClientQuestion(priority=1, question="Which exact pages or core screens do you need in the first launch?", blocks="Scope & Estimate", risk_level="High"),
        ClientQuestion(priority=2, question="What is your target launch date, and is it tied to a fixed event?", blocks="Schedule", risk_level="High"),
        ClientQuestion(priority=3, question="Will your team provide the final text, images, and logo, or should we include content creation?", blocks="Content Handoff", risk_level="High"),
        ClientQuestion(priority=4, question="What key action should visitors take on the site (e.g., book a call, submit a form, buy online)?", blocks="Core Functionality", risk_level="Medium"),
        ClientQuestion(priority=5, question="What constitutes 'done' for launch (e.g., deployed on your domain with X rounds of revisions)?", blocks="Definition of Done", risk_level="Medium"),
    ]

    consultative = (
        "Hi! Thanks for sharing the details—excited to help get this moving.\n\n"
        "Before I lock in an accurate timeline and quote, could you clarify 5 quick points so we don't make any wrong assumptions?\n"
        + "\n".join(f"{q.priority}. {q.question}" for q in questions)
        + "\n\nOnce you share these, I'll send over a clear scope summary and milestone plan!"
    )
    direct = (
        "Hi, thanks for reaching out. To finalize scope and timeline, please confirm:\n"
        + "\n".join(f"{q.priority}. {q.question}" for q in questions)
    )

    confirmed_count = sum(1 for p in points if p.status == "Confirmed")
    clarity = max(15, min(90, int((confirmed_count / max(1, len(points))) * 100)))

    return BriefAnalysisResponse(
        overall_clarity_score=clarity,
        ambiguity_summary=f"{confirmed_count} confirmed detail(s), {len(points) - confirmed_count} unclear or missing decision(s).",
        original_request=raw_text,
        extracted_points=points,
        deliverables_checklist=[
            ChecklistItem(
                id=f"chk-{i+1}",
                task=f"{p.label}: {p.brief_value}",
                status="Confirmed" if p.status == "Confirmed" else "To be confirmed",
                source_quote=p.exact_quote,
            )
            for i, p in enumerate(points)
        ],
        prioritized_questions=questions,
        client_reply_consultative=consultative,
        client_reply_direct=direct,
        engine_used="deterministic-rule-engine",
    )

SYSTEM_PROMPT = """You are BriefReady, a strict zero-assumption project intake auditor for freelancers and small agencies.
Analyze the pasted client project request and separate confirmed facts from unclear wording and missing decisions.

CRITICAL RULES:
1. NEVER invent or assume unstated requirements. If a detail is not explicitly stated, mark status="Missing", brief_value="To be confirmed", and exact_quote=null.
2. Flag subjective or vague words ('modern', 'simple', 'clean', 'quickly', 'ASAP', 'soon', 'fast', 'tight budget', 'like Amazon') as status="Unclear" and brief_value="To be confirmed".
3. For every Confirmed or Unclear item, exact_quote MUST be an exact, character-for-character verbatim substring copied from the user's input.
4. Always evaluate these core dimensions: Deliverables, Pages/Screens, Core Features, Content/Assets Ownership, Timeline/Deadline, Budget/Constraints, and Definition of Done.
5. Prioritize up to 5 high-impact questions for the client ranked by scope/timeline/cost risk.
6. Generate two ready-to-send client messages (client_reply_consultative and client_reply_direct) asking those prioritized questions politely."""

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/api/analyze", response_model=BriefAnalysisResponse)
def analyze_request(payload: AnalyzeRequest):
    raw_text = payload.project_request.strip()
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip().strip('"').strip("'")

    if not api_key:
        return deterministic_fallback(raw_text)

    client = genai.Client(api_key=api_key)
    last_err = ""

    for model_name in ["gemini-2.5-flash", "gemini-2.5-flash-lite"]:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=f"Client Project Request:\n\"\"\"\n{raw_text}\n\"\"\"",
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    temperature=0.0,
                    response_mime_type="application/json",
                    response_schema=BriefAnalysisResponse,
                ),
            )
            parsed = json.loads(response.text)
            parsed["original_request"] = raw_text
            parsed["engine_used"] = f"{model_name} + deterministic-quote-verifier"
            verified_data = post_process_verification(raw_text, parsed)
            return BriefAnalysisResponse(**verified_data)
        except Exception as exc:
            last_err = f"{type(exc).__name__}: {exc}"
            print(f"[GEMINI_MODEL_ERROR] {model_name} -> {last_err}")

    fallback = deterministic_fallback(raw_text)
    fallback.engine_used = "deterministic-rule-engine"
    return fallback