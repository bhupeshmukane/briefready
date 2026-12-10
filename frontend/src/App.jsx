import React, { useState, useEffect } from "react";
import { SAMPLE_REQUESTS } from "./samples";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

export default function App() {
  const [inputText, setInputText] = useState(SAMPLE_REQUESTS[1].text);
  const [analysis, setAnalysis] = useState(null);
  const [activeQuote, setActiveQuote] = useState(null);
  const [replyTone, setReplyTone] = useState("consultative");
  const [loading, setLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [checkedTasks, setCheckedTasks] = useState({});

  // Restore saved draft from localStorage on load
  useEffect(() => {
    const saved = localStorage.getItem("briefready_draft_v1");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setAnalysis(parsed);
        setInputText(parsed.original_request || "");
      } catch (_) {}
    }
  }, []);

  // Persist edits automatically
  useEffect(() => {
    if (analysis) {
      localStorage.setItem("briefready_draft_v1", JSON.stringify(analysis));
    }
  }, [analysis]);

  const handleAnalyze = async (textToAnalyze = inputText) => {
    if (!textToAnalyze.trim()) return;
    setLoading(true);
    setActiveQuote(null);
    try {
      const res = await fetch(`${API_URL}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_request: textToAnalyze })
      });
      const data = await res.json();
      setAnalysis(data);
      setCheckedTasks({});
    } catch (err) {
      alert("Could not reach backend API. Ensure FastAPI is running on port 8000.");
    } finally {
      setLoading(false);
    }
  };

  const updatePointValue = (id, newValue) => {
    setAnalysis((prev) => ({
      ...prev,
      extracted_points: prev.extracted_points.map((pt) =>
        pt.id === id
          ? {
              ...pt,
              brief_value: newValue,
              status: newValue.trim().toLowerCase() === "to be confirmed" || !newValue.trim() ? pt.status : "Confirmed"
            }
          : pt
      )
    }));
  };

  const copyText = (key, text) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 2000);
  };

  const formatFullBriefMarkdown = () => {
    if (!analysis) return "";
    const lines = [
      `# Project Brief (Clarity Score: ${analysis.overall_clarity_score}/100)`,
      `\n## Original Request\n> "${analysis.original_request}"`,
      `\n## Scope & Requirements Breakdown`,
      ...analysis.extracted_points.map(
        (p) => `- **${p.label}** [${p.status}]: ${p.brief_value}${p.exact_quote ? ` (Source: "${p.exact_quote}")` : ""}`
      ),
      `\n## Deliverables Checklist`,
      ...analysis.deliverables_checklist.map(
        (c) => `- [${checkedTasks[c.id] ? "x" : " "}] ${c.task} (${c.status})`
      ),
      `\n## Prioritized Client Questions`,
      ...analysis.prioritized_questions.map((q) => `${q.priority}. ${q.question} _(Blocks: ${q.blocks})_`)
    ];
    return lines.join("\n");
  };

  // Highlight verified quotes inside original message pane
  const renderHighlightedSource = () => {
    if (!analysis) return null;
    const text = analysis.original_request;
    const verifiedQuotes = analysis.extracted_points
      .filter((p) => p.exact_quote && p.quote_verified)
      .map((p) => ({
        quote: p.exact_quote,
        status: p.status,
        label: p.label
      }));

    if (verifiedQuotes.length === 0) return <p className="whitespace-pre-wrap text-slate-800">{text}</p>;

    // Find non-overlapping matches
    let segments = [{ text, highlight: null }];
    verifiedQuotes.forEach(({ quote, status, label }) => {
      const nextSegments = [];
      segments.forEach((seg) => {
        if (seg.highlight) {
          nextSegments.push(seg);
          return;
        }
        const idx = seg.text.toLowerCase().indexOf(quote.toLowerCase());
        if (idx === -1) {
          nextSegments.push(seg);
          return;
        }
        if (idx > 0) nextSegments.push({ text: seg.text.slice(0, idx), highlight: null });
        nextSegments.push({
          text: seg.text.slice(idx, idx + quote.length),
          highlight: { status, label, quote }
        });
        if (idx + quote.length < seg.text.length) {
          nextSegments.push({ text: seg.text.slice(idx + quote.length), highlight: null });
        }
      });
      segments = nextSegments;
    });

    return (
      <p className="whitespace-pre-wrap leading-relaxed text-slate-800 text-sm">
        {segments.map((seg, i) => {
          if (!seg.highlight) return <span key={i}>{seg.text}</span>;
          const isSelected = activeQuote && activeQuote.toLowerCase() === seg.highlight.quote.toLowerCase();
          const baseColor =
            seg.highlight.status === "Confirmed"
              ? "bg-emerald-100 text-emerald-900 border-b-2 border-emerald-500"
              : "bg-amber-100 text-amber-900 border-b-2 border-amber-500";
          return (
            <mark
              key={i}
              title={`${seg.highlight.status}: ${seg.highlight.label}`}
              className={`px-1 rounded cursor-pointer transition ${baseColor} ${
                isSelected ? "ring-2 ring-indigo-600 font-semibold" : ""
              }`}
            >
              {seg.text}
            </mark>
          );
        })}
      </p>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Navbar */}
      <header className="bg-slate-900 text-white px-6 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="bg-emerald-500 text-slate-950 font-bold px-2 py-0.5 rounded text-xs uppercase tracking-wider">
              Zero-Assumption Scope Firewall
            </span>
            <h1 className="text-xl font-bold tracking-tight">BriefReady</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Separates verified facts from vague buzzwords and missing decisions — without inventing scope.
          </p>
        </div>

        {analysis && (
          <div className="flex items-center gap-2">
            <span className="text-xs bg-slate-800 px-3 py-1.5 rounded-full text-slate-300">
              Engine: <strong className="text-emerald-400">{analysis.engine_used}</strong>
            </span>
            <button
              onClick={() => copyText("brief", formatFullBriefMarkdown())}
              className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium px-3.5 py-2 rounded-lg transition"
            >
              {copiedKey === "brief" ? "Copied Brief!" : "Copy Full Brief (MD)"}
            </button>
          </div>
        )}
      </header>

      {/* Main 3-Pane Split Workspace */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 max-w-[1600px] w-full mx-auto">
        {/* LEFT PANE: Input & Verbatim Source Evidence (4 cols) */}
        <section className="lg:col-span-4 flex flex-col gap-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                1. Paste Raw Client Request
              </label>
              <span className="text-[11px] text-slate-400">Stateless • Zero-Retention</span>
            </div>

            {/* Sample Presets */}
            <div className="flex flex-wrap gap-1.5 mb-3">
              {SAMPLE_REQUESTS.map((s, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    setInputText(s.text);
                    handleAnalyze(s.text);
                  }}
                  className="text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1 rounded-md transition"
                >
                  {s.title}
                </button>
              ))}
            </div>

            <textarea
              rows={5}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Paste WhatsApp message, email, or inquiry here..."
              className="w-full rounded-lg border border-slate-300 p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:outline-none"
            />

            <button
              onClick={() => handleAnalyze()}
              disabled={loading || !inputText.trim()}
              className="mt-3 w-full bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-medium text-sm py-2.5 rounded-lg transition"
            >
              {loading ? "Auditing Scope & Verifying Quotes..." : "Audit Project Request"}
            </button>
          </div>

          {/* Original Request with Live Quote Highlighting */}
          {analysis && (
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex-1">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Original Wording (Source Evidence)
                </h2>
                <div className="flex gap-2 text-[11px]">
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">Confirmed</span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Unclear</span>
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                {renderHighlightedSource()}
              </div>
              <p className="text-[11px] text-slate-500 mt-2">
                Tip: Click any Confirmed or Unclear card in the middle panel to locate its exact phrase above.
              </p>
            </div>
          )}
        </section>

        {/* CENTER PANE: Editable Brief & Deliverables Checklist (5 cols) */}
        <section className="lg:col-span-5 flex flex-col gap-4">
          {!analysis ? (
            <div className="bg-white p-8 rounded-xl border border-dashed border-slate-300 text-center text-slate-500 my-auto">
              <p className="font-medium text-slate-700">No project brief generated yet</p>
              <p className="text-xs mt-1">Select a sample above or paste any client inquiry and click Audit Project Request.</p>
            </div>
          ) : (
            <>
              {/* Clarity Score Banner */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    2. Editable Draft Brief
                  </span>
                  <p className="text-sm font-medium text-slate-800 mt-0.5">{analysis.ambiguity_summary}</p>
                </div>
                <div className="text-right">
                  <span className="text-2xl font-bold text-indigo-600">{analysis.overall_clarity_score}%</span>
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400">Clarity Score</span>
                </div>
              </div>

              {/* Extracted Scope Cards */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3 max-h-[430px] overflow-y-auto">
                {analysis.extracted_points.map((pt) => {
                  const badgeStyle =
                    pt.status === "Confirmed"
                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                      : pt.status === "Unclear"
                      ? "bg-amber-100 text-amber-800 border-amber-300"
                      : "bg-rose-100 text-rose-800 border-rose-300";

                  return (
                    <div
                      key={pt.id}
                      onClick={() => setActiveQuote(pt.exact_quote)}
                      className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 transition cursor-pointer bg-slate-50/50"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs font-bold text-slate-800">
                          {pt.category} — {pt.label}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {pt.quote_verified && (
                            <span className="text-[10px] bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">
                              ✓ Verbatim Verified
                            </span>
                          )}
                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${badgeStyle}`}>
                            {pt.status}
                          </span>
                        </div>
                      </div>

                      {/* Inline Editable Brief Field */}
                      <input
                        type="text"
                        value={pt.brief_value}
                        onChange={(e) => updatePointValue(pt.id, e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        className={`w-full text-sm px-2.5 py-1.5 rounded border bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                          pt.brief_value === "To be confirmed" ? "text-amber-700 font-medium border-amber-300" : "text-slate-900 border-slate-300"
                        }`}
                      />

                      {pt.exact_quote && (
                        <p className="text-[11px] text-slate-600 mt-1.5 italic">
                          Cited phrase: "{pt.exact_quote}"
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500 mt-1">{pt.explanation}</p>
                    </div>
                  );
                })}
              </div>

              {/* Deliverables Checklist */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Deliverables Checklist
                  </h3>
                  <button
                    onClick={() =>
                      copyText(
                        "checklist",
                        analysis.deliverables_checklist
                          .map((c) => `- [${checkedTasks[c.id] ? "x" : " "}] ${c.task} (${c.status})`)
                          .join("\n")
                      )
                    }
                    className="text-xs text-indigo-600 hover:underline font-medium"
                  >
                    {copiedKey === "checklist" ? "Copied!" : "Copy Checklist"}
                  </button>
                </div>
                <ul className="space-y-2">
                  {analysis.deliverables_checklist.map((item) => (
                    <li key={item.id} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={!!checkedTasks[item.id]}
                        onChange={() =>
                          setCheckedTasks((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        className="mt-1 rounded border-slate-300"
                      />
                      <span className={checkedTasks[item.id] ? "line-through text-slate-400" : "text-slate-800"}>
                        {item.task}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </section>

        {/* RIGHT PANE: Prioritized Client Questions & Smart Reply (3 cols) */}
        <section className="lg:col-span-3 flex flex-col gap-4">
          {analysis && (
            <>
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between mb-2.5">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    3. Top Dealbreaker Questions
                  </h2>
                  <button
                    onClick={() =>
                      copyText(
                        "questions",
                        analysis.prioritized_questions.map((q) => `${q.priority}. ${q.question}`).join("\n")
                      )
                    }
                    className="text-xs text-indigo-600 hover:underline font-medium"
                  >
                    {copiedKey === "questions" ? "Copied!" : "Copy List"}
                  </button>
                </div>

                <ol className="space-y-2.5">
                  {analysis.prioritized_questions.map((q) => (
                    <li key={q.priority} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-bold text-indigo-600">Priority #{q.priority}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-medium">
                          Blocks: {q.blocks}
                        </span>
                      </div>
                      <p className="text-slate-800 leading-snug">{q.question}</p>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Client-Ready Reply Composer */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex-1 flex flex-col">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Client Clarification Message
                  </h3>
                  <div className="flex gap-1 bg-slate-100 p-0.5 rounded-md text-[11px]">
                    <button
                      onClick={() => setReplyTone("consultative")}
                      className={`px-2 py-0.5 rounded ${
                        replyTone === "consultative" ? "bg-white shadow font-medium" : "text-slate-600"
                      }`}
                    >
                      Consultative
                    </button>
                    <button
                      onClick={() => setReplyTone("direct")}
                      className={`px-2 py-0.5 rounded ${
                        replyTone === "direct" ? "bg-white shadow font-medium" : "text-slate-600"
                      }`}
                    >
                      Direct
                    </button>
                  </div>
                </div>

                <textarea
                  rows={8}
                  readOnly
                  value={
                    replyTone === "consultative"
                      ? analysis.client_reply_consultative
                      : analysis.client_reply_direct
                  }
                  className="w-full flex-1 text-xs p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 focus:outline-none"
                />

                <button
                  onClick={() =>
                    copyText(
                      "reply",
                      replyTone === "consultative"
                        ? analysis.client_reply_consultative
                        : analysis.client_reply_direct
                    )
                  }
                  className="mt-2.5 w-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold py-2 rounded-lg transition"
                >
                  {copiedKey === "reply" ? "Copied Client Message!" : "Copy Message for WhatsApp / Email"}
                </button>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}