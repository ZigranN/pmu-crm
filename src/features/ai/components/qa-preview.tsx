"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getQaPreview, resetQaPreview, sendQaMessage, setQaTakeover } from "@/features/ai/server/qa-actions";

type Preview = {
  messages: { id: string; role: "user" | "assistant"; text: string }[];
  humanTakeover: boolean;
};

export function QaPreview() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await getQaPreview());
    } catch {
      setPreview(null);
      setError("Не удалось загрузить тестовый диалог. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getQaPreview().then((result: Preview) => {
      if (active) setPreview(result);
    }).catch(() => {
      if (active) setError("Не удалось загрузить тестовый диалог. Попробуйте ещё раз.");
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<void>, failure: string, onSuccess?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onSuccess?.();
    } catch {
      setError(failure);
      setBusy(false);
      return;
    }

    try {
      setPreview(await getQaPreview());
    } catch {
      setPreview(null);
      setError("Действие выполнено, но обновить диалог не удалось. Загрузите его снова.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy || !preview) return;
    void run(() => sendQaMessage(message), "Не удалось получить ответ. Проверьте настройку и доступность OpenAI, а также условия безопасности теста.", () => setText(""));
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Тестирование AI-ассистента</h1>
        <p className="mt-2 font-bold text-amber-700 dark:text-amber-300">RU QA PREVIEW — NOT SENT TO CUSTOMER</p>
        <p className="mt-1 text-sm text-muted-foreground">Проверьте сценарий диалога и передачу оператору.</p>
      </div>

      <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
        Используйте только синтетические данные. Не вводите персональные данные или информацию реальных клиентов.
        Сообщения отправляются в OpenAI для генерации тестового ответа, но не отправляются клиентам.
      </div>

      {error && <div role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{error}</div>}

      {!preview ? (
        <div className="space-y-3" aria-live="polite">
          {busy ? <p>Загрузка диалога…</p> : <Button onClick={() => void load()}>Повторить загрузку</Button>}
        </div>
      ) : (
        <section className="space-y-4 rounded-lg border p-4" aria-label="Тестовый диалог">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium" role="status">
              Режим: {preview.humanTakeover ? "оператор подключён" : "отвечает AI-ассистент"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => void run(
                () => setQaTakeover(!preview.humanTakeover),
                "Не удалось изменить режим оператора. Попробуйте ещё раз.",
              )}>
                {preview.humanTakeover ? "Вернуть ассистенту" : "Подключить оператора"}
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => void run(
                resetQaPreview,
                "Не удалось сбросить диалог. Попробуйте ещё раз.",
                () => setText(""),
              )}>
                Сбросить диалог
              </Button>
            </div>
          </div>

          <div className="max-h-96 min-h-40 space-y-3 overflow-y-auto rounded-md bg-muted/50 p-4" aria-live="polite" aria-busy={busy}>
            {preview.messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">Диалог пуст. Отправьте тестовое сообщение.</p>
            ) : preview.messages.map((message) => (
              <div key={message.id} className={message.role === "user" ? "ml-auto max-w-[85%] rounded-lg bg-primary p-3 text-primary-foreground" : "mr-auto max-w-[85%] rounded-lg border bg-background p-3"}>
                <p className="mb-1 text-xs font-semibold">{message.role === "user" ? "Вы" : "Ассистент"}</p>
                <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>
              </div>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-2">
            <label htmlFor="qa-message" className="text-sm font-medium">Тестовое сообщение</label>
            <Textarea id="qa-message" value={text} onChange={(event) => setText(event.target.value)} disabled={busy} placeholder="Введите сообщение…" />
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={busy || !text.trim()}>Отправить</Button>
              {busy && <span role="status" className="text-sm text-muted-foreground">Выполняется…</span>}
            </div>
          </form>
        </section>
      )}
    </div>
  );
}