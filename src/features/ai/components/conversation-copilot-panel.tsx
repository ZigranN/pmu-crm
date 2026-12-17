"use client";

import { useState } from "react";
import { Sparkles, MessageSquare, AlertCircle, Check, ShieldAlert, Bot } from "lucide-react";
import {
  generateConversationSummaryAction,
  generateReplyDraftAction,
  generateReceptionistReplyAction,
} from "../server/actions";
import type {
  ConversationSummaryOutput,
  ReplyDraftOutput,
  ReceptionistReplyOutput,
} from "../schemas/ai.schema";

interface ConversationCopilotPanelProps {
  conversationId: string;
  onApplyDraft?: (draft: string) => void;
}

export function ConversationCopilotPanel({
  conversationId,
  onApplyDraft,
}: ConversationCopilotPanelProps) {
  const [summary, setSummary] = useState<ConversationSummaryOutput | null>(null);
  const [draft, setDraft] = useState<ReplyDraftOutput | null>(null);
  const [receptionistReply, setReceptionistReply] = useState<ReceptionistReplyOutput | null>(null);
  const [languageMode, setLanguageMode] = useState<"italian" | "ru-qa">("italian");
  const [replyMode, setReplyMode] = useState<"italian" | "ru-qa">("italian");
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [loadingReceptionist, setLoadingReceptionist] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);

  const handleSummarize = async () => {
    setLoadingSummary(true);
    setError(null);
    try {
      const res = await generateConversationSummaryAction({
        conversationId,
        requestKey: `conv-sum-${conversationId}-${Date.now()}`,
      });
      setSummary(res);
    } catch (err: any) {
      setError(err?.message || "Impossibile generare il riepilogo della conversazione.");
    } finally {
      setLoadingSummary(false);
    }
  };

  const handleReceptionistReply = async () => {
    setLoadingReceptionist(true);
    setError(null);
    try {
      const res = await generateReceptionistReplyAction({
        conversationId,
        requestKey: `receptionist-${conversationId}-${Date.now()}`,
        languageMode,
      });
      setReceptionistReply(res);
      setReplyMode(languageMode);
    } catch (err: any) {
      setError(err?.message || "Impossibile generare la risposta del receptionist.");
    } finally {
      setLoadingReceptionist(false);
    }
  };

  const handleDraftReply = async (tone: "professional" | "empathetic" | "concise" = "professional") => {
    setLoadingDraft(true);
    setError(null);
    try {
      const res = await generateReplyDraftAction({
        conversationId,
        tone,
        requestKey: `conv-draft-${conversationId}-${Date.now()}`,
      });
      setDraft(res);
    } catch (err: any) {
      setError(err?.message || "Impossibile generare la bozza di risposta.");
    } finally {
      setLoadingDraft(false);
    }
  };

  const handleUseDraftText = (text: string) => {
    if (text && onApplyDraft) {
      onApplyDraft(text);
      setCopiedDraft(true);
      setTimeout(() => setCopiedDraft(false), 2000);
    }
  };

  return (
    <div className="rounded-md border border-purple-200 bg-purple-50/30 p-3 text-xs dark:border-purple-900/40 dark:bg-purple-950/20">
      <div className="flex items-center justify-between pb-2 border-b border-purple-100 dark:border-purple-900/30">
        <div className="flex items-center gap-1.5 font-medium text-purple-950 dark:text-purple-200">
          <Sparkles className="h-4 w-4 text-purple-600" />
          <span>Alty AI Receptionist</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-300 font-normal">
            Italian Knowledge Memory
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={handleSummarize}
            disabled={loadingSummary}
            className="px-2 py-0.5 rounded text-[11px] font-medium bg-white dark:bg-gray-800 border border-purple-200 dark:border-purple-800 hover:bg-purple-50 text-purple-900 dark:text-purple-200 transition-colors"
          >
            {loadingSummary ? "Riepilogo..." : "Riepilogo"}
          </button>
          <button
            onClick={handleReceptionistReply}
            disabled={loadingReceptionist}
            className="px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-600 hover:bg-emerald-700 text-white transition-colors flex items-center gap-1"
          >
            <Bot className="h-3 w-3" />
            {loadingReceptionist ? "Generazione..." : "Risposta Receptionist"}
          </button>
          <button
            onClick={() => handleDraftReply("professional")}
            disabled={loadingDraft}
            className="px-2 py-0.5 rounded text-[11px] font-medium bg-purple-600 hover:bg-purple-700 text-white transition-colors"
          >
            {loadingDraft ? "Bozza..." : "Bozza Staff"}
          </button>
        </div>
      </div>

      <label className="mt-2 flex items-center gap-2">
        <input type="checkbox" checked={languageMode === "ru-qa"} onChange={(event) => setLanguageMode(event.target.checked ? "ru-qa" : "italian")} />
        RU QA (Owner/Admin)
      </label>

      {error && (
        <div className="mt-2 p-2 rounded bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 text-[11px] flex items-center gap-1.5">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Italian Receptionist Output */}
      {receptionistReply && (
        <div className="mt-2.5 p-2 rounded bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-900/40 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-1">
              <Bot className="h-3.5 w-3.5 text-emerald-600" />
              {replyMode === "ru-qa" ? "RU QA — INTERNAL DRAFT, NOT SENT" : "Risposta Receptionist:"}
            </span>
            {onApplyDraft && replyMode !== "ru-qa" && (
              <button
                onClick={() => handleUseDraftText(receptionistReply.replyText)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-200"
              >
                {copiedDraft ? <Check className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                {copiedDraft ? "Inserito" : "Inserisci nell'editor"}
              </button>
            )}
          </div>
          <p className="text-gray-800 dark:text-gray-200 italic p-1.5 bg-emerald-50/40 dark:bg-emerald-950/20 rounded border border-emerald-100 dark:border-emerald-900/30">
            &ldquo;{receptionistReply.replyText}&rdquo;
          </p>
          <div className="flex items-center justify-between text-[10px] text-gray-500 pt-0.5">
            <span>
              Tipo: <span className="font-medium text-gray-700 dark:text-gray-300">{receptionistReply.inquiryType}</span> • Confidenza: {Math.round(receptionistReply.confidenceScore * 100)}%
            </span>
            {receptionistReply.requiresHumanFollowup && (
              <span className="text-amber-600 dark:text-amber-400 font-medium flex items-center gap-0.5">
                <ShieldAlert className="h-3 w-3" /> Richiede verifica operatore
              </span>
            )}
          </div>
          {receptionistReply.safetyFlags && receptionistReply.safetyFlags.length > 0 && (
            <div className="text-[10px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 p-1 rounded">
              Avvisi di sicurezza: {receptionistReply.safetyFlags.join(", ")}
            </div>
          )}
        </div>
      )}

      {/* Summary Output */}
      {summary && (
        <div className="mt-2.5 p-2 rounded bg-white dark:bg-gray-900 border border-purple-100 dark:border-purple-900/30 space-y-1.5">
          <p className="font-semibold text-gray-900 dark:text-gray-100">Riepilogo:</p>
          <p className="text-gray-700 dark:text-gray-300">{summary.summary}</p>
          {summary.latestClientIntent && (
            <p className="text-[11px] text-purple-700 dark:text-purple-300">
              <span className="font-medium">Intento Cliente:</span> {summary.latestClientIntent}
            </p>
          )}
          {summary.openQuestions && summary.openQuestions.length > 0 && (
            <div className="text-[11px] text-amber-800 dark:text-amber-300">
              <span className="font-medium">Domande Aperte:</span> {summary.openQuestions.join("; ")}
            </div>
          )}
        </div>
      )}

      {/* Staff Draft Output */}
      {draft && (
        <div className="mt-2.5 p-2 rounded bg-white dark:bg-gray-900 border border-purple-100 dark:border-purple-900/30 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-gray-900 dark:text-gray-100">
              Bozza Staff:
            </span>
            {onApplyDraft && (
              <button
                onClick={() => handleUseDraftText(draft.draftReply)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-purple-100 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200 hover:bg-purple-200"
              >
                {copiedDraft ? <Check className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                {copiedDraft ? "Inserito" : "Inserisci nell'editor"}
              </button>
            )}
          </div>
          <p className="text-gray-800 dark:text-gray-200 italic p-1.5 bg-gray-50 dark:bg-gray-800/50 rounded border border-gray-100 dark:border-gray-800">
            &ldquo;{draft.draftReply}&rdquo;
          </p>
          <p className="text-[10px] text-gray-500">
            Tono: {draft.tone} • Motivazione: {draft.rationale}
          </p>
        </div>
      )}
    </div>
  );
}
